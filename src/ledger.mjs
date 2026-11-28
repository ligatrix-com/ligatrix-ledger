// The ledger: a chart of accounts and an append-only journal of balanced
// entries. Entries are never edited or deleted: a mistake is corrected by a
// reversing entry, a period is closed by a closing entry, and a closed period
// takes no new postings. Each entry carries a SHA-256 of itself and of the
// entry before it, so an edited or removed entry is found when the books load.

import { createHash } from "node:crypto";
import { defineAccount, LedgerError, normalBalance, RETAINED_EARNINGS } from "./accounts.mjs";
import { addMinor, toMinor } from "./money.mjs";
import { dayAfter, isRealDate } from "./dates.mjs";

export const FORMAT = "ligatrix-ledger/1";
export const GENESIS = "0".repeat(64);
const EXTERNAL_ID = /^[a-z][a-z0-9-]{1,31}:[A-Za-z0-9._-]{1,128}$/;

/** The SHA-256 that chains an entry to the one before it. */
export function entryHash(previous, entry) {
  const canonical = JSON.stringify([
    previous,
    entry.id,
    entry.date,
    entry.memo,
    entry.ref ?? null,
    entry.externalId ?? null,
    entry.reverses ?? null,
    entry.kind ?? "standard",
    entry.lines.map((line) => [line.account, line.debit, line.credit, line.memo ?? null]),
  ]);
  return createHash("sha256").update(canonical).digest("hex");
}

const labelOf = (entry) => (entry.externalId ? `entry ${entry.externalId}` : entry.ref ? `entry ${entry.ref}` : "entry");

const sameLines = (a, b) => {
  const key = (lines) => lines.map((l) => `${l.account}|${l.debit}|${l.credit}`).sort().join("\n");
  return key(a) === key(b);
};

export class Ledger {
  #accounts = new Map();
  #entries = [];
  #byExternalId = new Map();
  #reversed = new Set();
  #lockedThrough = null;
  #lastClose = null;

  /**
   * @param {{ currency?: string, name?: string|null, accounts?: object[], entries?: object[], lockedThrough?: string|null }} [options]
   */
  constructor({ currency = "USD", name = null, accounts = [], entries = [], lockedThrough = null } = {}) {
    if (!/^[A-Z]{3}$/.test(currency)) throw new LedgerError(`currency "${currency}" must be a three-letter ISO 4217 code`);
    this.currency = currency;
    this.name = name;
    for (const account of accounts) this.addAccount(account);
    for (const entry of entries) this.post(entry);
    if (lockedThrough !== null) this.lockThrough(lockedThrough);
  }

  /** Add an account to the chart. Codes are unique; a parent must already exist and share the type. */
  addAccount(definition) {
    const account = defineAccount(definition);
    if (this.#accounts.has(account.code)) throw new LedgerError(`account ${account.code} already exists`);
    if (account.parent !== null && !this.#accounts.has(account.parent)) {
      throw new LedgerError(`account ${account.code}: parent ${account.parent} does not exist`);
    }
    if (account.parent !== null && this.#accounts.get(account.parent).type !== account.type) {
      throw new LedgerError(`account ${account.code}: a ${account.type} account cannot sit under a ${this.#accounts.get(account.parent).type} account`);
    }
    this.#accounts.set(account.code, account);
    return account;
  }

  account(code) {
    const account = this.#accounts.get(code);
    if (!account) throw new LedgerError(`unknown account ${code}`);
    return account;
  }

  get accounts() {
    return [...this.#accounts.values()].sort((a, b) => a.code.localeCompare(b.code, "en", { numeric: true }));
  }

  get entries() {
    return this.#entries.slice();
  }

  get lockedThrough() {
    return this.#lockedThrough;
  }

  get lastClose() {
    return this.#lastClose;
  }

  /** The hash of the last entry: write it down at a close, and any later rewrite of the history shows. */
  get head() {
    return this.#entries.length ? this.#entries[this.#entries.length - 1].hash : GENESIS;
  }

  /**
   * The entry whose hash is `hash`, given whole or as its first 12 or more hex characters, or null
   * when no entry in the chain has it. A head written down at a close is found here for as long as
   * nothing up to that entry has changed; a rewrite from an earlier entry on gives every later
   * entry a new hash, so the head kept elsewhere is no longer in the chain.
   */
  entryByHash(hash) {
    const wanted = typeof hash === "string" ? hash.toLowerCase() : "";
    if (!/^[0-9a-f]{12,64}$/.test(wanted)) throw new LedgerError(`"${hash}" is not a head: give 12 to 64 hex characters`);
    return this.#entries.find((entry) => entry.hash.startsWith(wanted)) ?? null;
  }

  entry(id) {
    const found = this.#entries[id - 1];
    if (!found) throw new LedgerError(`no entry with id ${id}`);
    return found;
  }

  byExternalId(externalId) {
    return this.#byExternalId.get(externalId) ?? null;
  }

  /** Check an entry without posting it. Returns the list of problems (empty when it would post). */
  validate(entry) {
    if (!entry || typeof entry !== "object") return ["an entry must be an object"];
    const problems = [];
    const label = labelOf(entry);
    if (!isRealDate(entry.date)) problems.push(`${label}: date "${entry.date}" must be a real date as YYYY-MM-DD`);
    else if (this.#lockedThrough !== null && entry.date <= this.#lockedThrough) {
      problems.push(`${label}: ${entry.date} falls in a closed period (books locked through ${this.#lockedThrough})`);
    }
    if (typeof entry.memo !== "string" || entry.memo.trim() === "") problems.push(`${label}: a memo is required`);
    else if (entry.memo.trim().length > 500) problems.push(`${label}: the memo is longer than 500 characters`);
    if (entry.ref !== undefined && entry.ref !== null && (typeof entry.ref !== "string" || entry.ref.length === 0 || entry.ref.length > 64)) {
      problems.push(`${label}: ref must be 1 to 64 characters`);
    }
    if (entry.externalId !== undefined && entry.externalId !== null) {
      if (typeof entry.externalId !== "string" || !EXTERNAL_ID.test(entry.externalId)) {
        problems.push(`${label}: externalId must look like <source>:<id>`);
      } else if (this.#byExternalId.has(entry.externalId)) {
        problems.push(`${label}: externalId ${entry.externalId} is already posted as entry ${this.#byExternalId.get(entry.externalId).id}`);
      }
    }
    if (!Array.isArray(entry.lines) || entry.lines.length < 2) {
      problems.push(`${label}: needs at least two lines`);
      return problems;
    }
    let debits = 0;
    let credits = 0;
    const lines = [];
    entry.lines.forEach((line, index) => {
      const where = `${label}, line ${index + 1}`;
      if (!line || typeof line !== "object") {
        problems.push(`${where}: a line must be an object`);
        return;
      }
      if (!this.#accounts.has(line.account)) problems.push(`${where}: unknown account ${line.account}`);
      const hasDebit = line.debit !== undefined;
      const hasCredit = line.credit !== undefined;
      if (hasDebit === hasCredit) {
        problems.push(`${where}: give either a debit or a credit`);
        return;
      }
      let amount;
      try {
        amount = toMinor(hasDebit ? line.debit : line.credit, this.currency);
      } catch (error) {
        problems.push(`${where}: ${error.message}`);
        return;
      }
      if (amount <= 0) {
        problems.push(`${where}: amounts must be greater than zero`);
        return;
      }
      try {
        if (hasDebit) debits = addMinor(debits, amount);
        else credits = addMinor(credits, amount);
      } catch (error) {
        problems.push(`${where}: ${error.message}`);
        return;
      }
      lines.push({ account: line.account, debit: hasDebit ? amount : 0, credit: hasCredit ? amount : 0 });
    });
    if (problems.length === 0 && debits !== credits) {
      problems.push(`${label}: debits ${debits} and credits ${credits} (minor units) do not balance`);
    }
    if (problems.length === 0 && entry.reverses !== undefined && entry.reverses !== null) {
      const original = this.#entries[entry.reverses - 1];
      if (!original) problems.push(`${label}: reverses entry ${entry.reverses}, which does not exist`);
      else if (original.kind === "closing") problems.push(`${label}: a closing entry cannot be reversed`);
      else if (this.#reversed.has(original.id)) problems.push(`${label}: entry ${original.id} is already reversed`);
      else if (!sameLines(lines, original.lines.map((l) => ({ account: l.account, debit: l.credit, credit: l.debit })))) {
        problems.push(`${label}: a reversal must mirror every line of entry ${original.id}`);
      }
    }
    return problems;
  }

  /** Post a balanced entry. Returns the stored, frozen entry with its id and hash. */
  post(entry) {
    if (entry && entry.kind !== undefined && entry.kind !== "standard") {
      throw new LedgerError(`entries of kind "${entry.kind}" are made by the ledger itself (see close)`);
    }
    return this.#append(entry, "standard");
  }

  #append(entry, kind, storedHash = undefined) {
    if (storedHash !== undefined) this.#checkHash(entry, kind, storedHash);
    const problems = this.validate(entry);
    if (problems.length) throw new LedgerError(problems.join("; "), problems);
    const id = this.#entries.length + 1;
    const stored = {
      id,
      date: entry.date,
      memo: entry.memo.trim(),
      ref: entry.ref ?? null,
      externalId: entry.externalId ?? null,
      reverses: entry.reverses ?? null,
      kind,
      lines: Object.freeze(entry.lines.map((line) => Object.freeze({
        account: line.account,
        debit: line.debit !== undefined ? toMinor(line.debit, this.currency) : 0,
        credit: line.credit !== undefined ? toMinor(line.credit, this.currency) : 0,
        ...(line.memo ? { memo: String(line.memo) } : {}),
      }))),
    };
    stored.hash = entryHash(this.head, stored);
    Object.freeze(stored);
    this.#entries.push(stored);
    if (stored.externalId) this.#byExternalId.set(stored.externalId, stored);
    if (stored.reverses !== null) this.#reversed.add(stored.reverses);
    if (kind === "closing") {
      this.#lockedThrough = stored.date;
      this.#lastClose = stored.date;
    }
    return stored;
  }

  /** On load, compare an entry with its recorded hash before anything else, so the message names it. */
  #checkHash(entry, kind, storedHash) {
    const id = this.#entries.length + 1;
    let hash = null;
    try {
      hash = entryHash(this.head, {
        id,
        date: entry.date,
        memo: typeof entry.memo === "string" ? entry.memo.trim() : entry.memo,
        ref: entry.ref ?? null,
        externalId: entry.externalId ?? null,
        reverses: entry.reverses ?? null,
        kind,
        lines: entry.lines.map((line) => ({
          account: line.account,
          debit: line.debit !== undefined ? toMinor(line.debit, this.currency) : 0,
          credit: line.credit !== undefined ? toMinor(line.credit, this.currency) : 0,
          memo: line.memo ? String(line.memo) : null,
        })),
      });
    } catch {
      // malformed lines: reported as a hash mismatch below
    }
    if (hash !== storedHash) {
      throw new LedgerError(`entry ${id} does not match its hash: it was changed after it was posted, or an entry before it was removed`);
    }
  }

  /** Correct an entry by posting its mirror image on `date`. The original stays in the journal. */
  reverse(id, date, memo, { externalId } = {}) {
    const original = this.entry(id);
    return this.post({
      date,
      memo: memo ?? `Reversal of entry ${id}: ${original.memo}`.slice(0, 500),
      reverses: id,
      ...(externalId ? { externalId } : {}),
      lines: original.lines.map((line) => (line.debit ? { account: line.account, credit: line.debit } : { account: line.account, debit: line.credit })),
    });
  }

  /** Lock the books through `date`: nothing may be posted on or before it afterwards. */
  lockThrough(date) {
    if (!isRealDate(date)) throw new LedgerError(`lock date "${date}" must be a real date as YYYY-MM-DD`);
    if (this.#lockedThrough !== null && date < this.#lockedThrough) {
      throw new LedgerError(`books are already locked through ${this.#lockedThrough}; a lock date never moves back`);
    }
    this.#lockedThrough = date;
  }

  /**
   * Close the period that ends on `through`: post one closing entry that brings every revenue and
   * expense account to zero and carries the difference, the period's net income, into retained
   * earnings. Then lock the books through that date.
   */
  close(through, { retainedEarnings = RETAINED_EARNINGS, memo } = {}) {
    if (!isRealDate(through)) throw new LedgerError(`close date "${through}" must be a real date as YYYY-MM-DD`);
    if (this.#lockedThrough !== null && through <= this.#lockedThrough) {
      throw new LedgerError(`books are already locked through ${this.#lockedThrough}; close a later date`);
    }
    const target = this.account(retainedEarnings);
    if (target.type !== "equity") throw new LedgerError(`account ${retainedEarnings} is ${target.type}; earnings close into an equity account`);
    const from = this.#lastClose ? dayAfter(this.#lastClose) : null;
    const lines = [];
    let net = 0; // credits less debits across revenue and expenses: the period's net income
    for (const row of this.balances({ to: through })) {
      if (row.type !== "revenue" && row.type !== "expense") continue;
      const left = row.debits - row.credits;
      if (left > 0) lines.push({ account: row.code, credit: left });
      else if (left < 0) lines.push({ account: row.code, debit: -left });
      net -= left;
    }
    if (net > 0) lines.push({ account: retainedEarnings, credit: net });
    else if (net < 0) lines.push({ account: retainedEarnings, debit: -net });
    let entry = null;
    if (lines.length >= 2) {
      const span = from ? `${from} to ${through}` : `through ${through}`;
      entry = this.#append({ date: through, memo: memo ?? `Close the period ${span} into retained earnings`, externalId: `ledger:close-${through}`, lines }, "closing");
    } else {
      this.#lastClose = through;
    }
    this.lockThrough(through);
    return { from, through, netIncome: net, entry, head: this.head };
  }

  /** Debits, credits and the normal-side balance of each account, from entries dated in [from, to]. */
  balances({ from = null, to = null, excludeClosing = false } = {}) {
    const totals = new Map(this.accounts.map((account) => [account.code, { debits: 0, credits: 0 }]));
    for (const entry of this.#entries) {
      if (from !== null && entry.date < from) continue;
      if (to !== null && entry.date > to) continue;
      if (excludeClosing && entry.kind === "closing") continue;
      for (const line of entry.lines) {
        const total = totals.get(line.account);
        total.debits = addMinor(total.debits, line.debit);
        total.credits = addMinor(total.credits, line.credit);
      }
    }
    return this.accounts.map((account) => {
      const { debits, credits } = totals.get(account.code);
      return { ...account, debits, credits, balance: normalBalance(account, debits, credits) };
    });
  }

  /** Every line posted to one account, in date order, with a running balance. */
  accountHistory(code) {
    const account = this.account(code);
    let running = 0;
    return this.#entries
      .flatMap((entry) => entry.lines.filter((line) => line.account === code).map((line) => ({ entry, line })))
      .sort((a, b) => a.entry.date.localeCompare(b.entry.date) || a.entry.id - b.entry.id)
      .map(({ entry, line }) => {
        running += normalBalance(account, line.debit, line.credit);
        return { id: entry.id, date: entry.date, memo: entry.memo, debit: line.debit, credit: line.credit, balance: running };
      });
  }

  /**
   * Post a batch in the journal import format (schemas/journal-entry.schema.json), all or nothing.
   * An entry whose externalId is already posted with the same content is skipped; the same
   * externalId with different content is refused.
   */
  importEntries(entries, { validateShape = null } = {}) {
    if (!Array.isArray(entries)) throw new LedgerError("an import is a list of entries");
    const problems = [];
    const seen = new Set();
    entries.forEach((entry, index) => {
      const where = `entry ${index + 1}${entry?.externalId ? ` (${entry.externalId})` : ""}`;
      for (const error of validateShape ? validateShape(entry) : []) problems.push(`${where}: ${error.path || "/"} ${error.message}`);
      if (entry?.externalId) {
        if (seen.has(entry.externalId)) problems.push(`${where}: externalId appears twice in this import`);
        seen.add(entry.externalId);
      }
      if (entry?.currency !== undefined && entry.currency !== this.currency) {
        problems.push(`${where}: currency ${entry.currency} is not the books' currency ${this.currency}`);
      }
    });
    if (problems.length) throw new LedgerError(problems.length === 1 ? `import refused: ${problems[0]}` : `import refused: ${problems.length} problems`, problems);

    const mark = this.#entries.length;
    const lockBefore = this.#lockedThrough;
    const posted = [];
    const skipped = [];
    try {
      entries.forEach((entry, index) => {
        const where = `entry ${index + 1}${entry.externalId ? ` (${entry.externalId})` : ""}`;
        const existing = entry.externalId ? this.#byExternalId.get(entry.externalId) : undefined;
        const reverses = entry.reverses ? this.#byExternalId.get(entry.reverses)?.id : undefined;
        if (entry.reverses && reverses === undefined) throw new LedgerError(`import refused: ${where}: reverses ${entry.reverses}, which is not posted`);
        const candidate = {
          date: entry.date,
          memo: entry.memo,
          ...(entry.externalId !== undefined ? { externalId: entry.externalId } : {}),
          ...(entry.ref !== undefined ? { ref: entry.ref } : {}),
          ...(reverses !== undefined ? { reverses } : {}),
          lines: entry.lines.map(({ account, debit, credit, memo }) => ({ account, ...(debit !== undefined ? { debit } : { credit }), ...(memo ? { memo } : {}) })),
        };
        if (existing) {
          if (!this.#sameAsPosted(existing, candidate)) {
            throw new LedgerError(`import refused: ${where}: already posted as entry ${existing.id} with different content; post a reversal and a new entry instead of changing it`);
          }
          skipped.push(existing);
          return;
        }
        try {
          posted.push(this.post(candidate));
        } catch (error) {
          // Name the entry once, by its place in the file and its externalId.
          const label = labelOf(candidate);
          const inner = (error.problems ?? [error.message]).map((p) => `${where}: ${p.startsWith(`${label}: `) || p.startsWith(`${label}, `) ? p.slice(label.length + 2) : p}`);
          throw new LedgerError(inner.length === 1 ? `import refused: ${inner[0]}` : `import refused: ${inner.length} problems`, inner);
        }
      });
    } catch (error) {
      this.#rollback(mark, lockBefore);
      throw error;
    }
    return { posted, skipped };
  }

  #sameAsPosted(existing, candidate) {
    let lines;
    try {
      lines = candidate.lines.map((l) => ({ account: l.account, debit: l.debit !== undefined ? toMinor(l.debit, this.currency) : 0, credit: l.credit !== undefined ? toMinor(l.credit, this.currency) : 0 }));
    } catch {
      return false;
    }
    return existing.date === candidate.date
      && existing.memo === candidate.memo.trim()
      && existing.ref === (candidate.ref ?? null)
      && existing.reverses === (candidate.reverses ?? null)
      && existing.lines.length === lines.length
      && existing.lines.every((line, i) => line.account === lines[i].account && line.debit === lines[i].debit && line.credit === lines[i].credit);
  }

  #rollback(mark, lockBefore) {
    for (const entry of this.#entries.splice(mark)) {
      if (entry.externalId) this.#byExternalId.delete(entry.externalId);
      if (entry.reverses !== null) this.#reversed.delete(entry.reverses);
    }
    this.#lockedThrough = lockBefore;
  }

  toJSON() {
    return {
      format: FORMAT,
      ...(this.name ? { name: this.name } : {}),
      currency: this.currency,
      lockedThrough: this.#lockedThrough,
      accounts: this.accounts.map(({ code, name, type, parent, contra }) => ({ code, name, type, ...(parent ? { parent } : {}), ...(contra ? { contra } : {}) })),
      entries: this.#entries.map((entry) => ({
        id: entry.id,
        date: entry.date,
        memo: entry.memo,
        ...(entry.ref ? { ref: entry.ref } : {}),
        ...(entry.externalId ? { externalId: entry.externalId } : {}),
        ...(entry.reverses ? { reverses: entry.reverses } : {}),
        ...(entry.kind !== "standard" ? { kind: entry.kind } : {}),
        lines: entry.lines.map((line) => ({ account: line.account, ...(line.debit ? { debit: line.debit } : { credit: line.credit }), ...(line.memo ? { memo: line.memo } : {}) })),
        hash: entry.hash,
      })),
    };
  }

  /**
   * Rebuild the books from the shape `toJSON` writes. Every entry is posted again in order and its
   * hash recomputed, so a changed amount, a removed entry or a back-dated posting is refused.
   */
  static fromJSON(data) {
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new LedgerError("a books file must hold a JSON object");
    if (data.format !== undefined && data.format !== FORMAT) throw new LedgerError(`books format "${data.format}" is not ${FORMAT}`);
    const ledger = new Ledger({ currency: data.currency ?? "USD", name: data.name ?? null, accounts: data.accounts ?? [] });
    (data.entries ?? []).forEach((entry, index) => {
      if (entry?.id !== index + 1) throw new LedgerError(`entry ids must run 1, 2, 3 in order: found ${entry?.id} at position ${index + 1}`);
      if (typeof entry.hash !== "string") throw new LedgerError(`entry ${entry.id} has no hash`);
      const kind = entry.kind ?? "standard";
      if (kind !== "standard" && kind !== "closing") throw new LedgerError(`entry ${entry.id}: unknown kind "${kind}"`);
      const { id, hash, kind: _kind, ...rest } = entry;
      ledger.#append(rest, kind, hash);
    });
    if (data.lockedThrough !== undefined && data.lockedThrough !== null) {
      if (ledger.#lockedThrough !== null && data.lockedThrough < ledger.#lockedThrough) {
        throw new LedgerError(`the file says the books are locked through ${data.lockedThrough}, but they were closed through ${ledger.#lockedThrough}`);
      }
      ledger.lockThrough(data.lockedThrough);
    }
    return ledger;
  }
}

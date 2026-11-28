// Generators for random but valid books, used by the property tests.

import { Ledger, STARTER_CHART } from "../src/index.mjs";

const POSTABLE = STARTER_CHART.map((account) => account.code);

/** A random balanced entry dated between `from` and `to`. */
export function randomEntry(r, { from = "2025-01-01", to = "2025-12-31", externalId } = {}) {
  const count = r.int(2, 6);
  const debitLines = r.int(1, count - 1);
  const creditLines = count - debitLines;
  const debits = Array.from({ length: debitLines }, () => r.int(creditLines, r.bool(0.2) ? 900_000_000 : 2_000_000));
  const total = debits.reduce((sum, amount) => sum + amount, 0);
  const credits = r.split(total, creditLines);
  return {
    date: r.date(from, to),
    memo: `Demo entry ${r.int(1, 99999)}`,
    ...(externalId ? { externalId } : {}),
    lines: [
      ...debits.map((debit) => ({ account: r.pick(POSTABLE), debit })),
      ...credits.map((credit) => ({ account: r.pick(POSTABLE), credit })),
    ],
  };
}

/**
 * Books with random entries, random reversals and, sometimes, a close part way through
 * the year followed by more entries after it.
 */
export function randomBooks(r, { entries = r.int(1, 30) } = {}) {
  const ledger = new Ledger({ accounts: STARTER_CHART, name: "Random demo books" });
  const closeAt = r.bool(0.5) ? r.date("2025-03-01", "2025-10-31") : null;
  for (let i = 0; i < entries; i += 1) {
    const open = ledger.lockedThrough ? nextDay(ledger.lockedThrough) : "2025-01-01";
    ledger.post(randomEntry(r, { from: open, to: "2025-12-31", externalId: `demo:E${i + 1}` }));
    if (r.bool(0.15)) {
      const candidates = ledger.entries.filter((e) => e.kind === "standard" && e.reverses === null && !ledger.entries.some((x) => x.reverses === e.id));
      if (candidates.length) ledger.reverse(r.pick(candidates).id, r.date(open, "2025-12-31"));
    }
    if (closeAt && !ledger.lockedThrough && i === Math.floor(entries / 2)) ledger.close(closeAt);
  }
  return ledger;
}

export function nextDay(date) {
  const day = new Date(`${date}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + 1);
  return day.toISOString().slice(0, 10);
}

/** The entries of a ledger in the journal import format, as another system would send them. */
export function asImport(ledger) {
  return ledger.entries.filter((entry) => entry.kind === "standard").map((entry) => ({
    externalId: entry.externalId ?? `demo:R${entry.id}`,
    date: entry.date,
    currency: ledger.currency,
    memo: entry.memo,
    ...(entry.ref ? { ref: entry.ref } : {}),
    ...(entry.reverses ? { reverses: ledger.entry(entry.reverses).externalId ?? `demo:R${entry.reverses}` } : {}),
    lines: entry.lines.map((line) => (line.debit ? { account: line.account, debit: line.debit } : { account: line.account, credit: line.credit })),
  }));
}

// A reader's attack on the chain: edit an entry, recompute every later hash with
// the package's own entryHash, and write the books back. The chain alone accepts
// that; the head kept outside the books (--expect) and the keyed hash refuse it.

import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Ledger, entryHash, GENESIS, booksSignature, signatureMatches } from "../src/index.mjs";
import { run } from "../src/cli.mjs";

const EXAMPLE = fileURLToPath(new URL("../examples/corvane-2025", import.meta.url));
const KEY = "a-key-only-the-owner-holds-0001";

function capture(argv, cwd, env = {}) {
  let out = "";
  let err = "";
  const code = run(argv, { cwd, env, stdout: { write: (s) => { out += s; } }, stderr: { write: (s) => { err += s; } } });
  return { code, out, err };
}

/** Corvane's 2025 books, imported and closed through the command; returns the folder and the head printed at the close. */
function closedBooks(env = {}) {
  const dir = mkdtempSync(join(tmpdir(), "ledger-tamper-"));
  cpSync(EXAMPLE, join(dir, "corvane-2025"), { recursive: true });
  assert.equal(capture(["init", "books.json", "--name", "Corvane Supply Co. (demo data)"], dir, env).code, 0);
  for (const source of ["opening", "purchasing", "invoicing", "payroll", "adjustments"]) {
    assert.equal(capture(["import", "books.json", `corvane-2025/${source}.jsonl`], dir, env).code, 0);
  }
  const closed = capture(["close", "books.json", "--through", "2025-12-31", "--json"], dir, env);
  assert.equal(closed.code, 0, closed.err);
  return { dir, head: JSON.parse(closed.out).head };
}

const read = (dir, file = "books.json") => JSON.parse(readFileSync(join(dir, file), "utf8"));
const write = (dir, file, books) => writeFileSync(join(dir, file), `${JSON.stringify(books, null, 2)}\n`);

/** Recompute the hash of every entry from position `from` on, exactly as the ledger does. */
function rechain(books, from) {
  let previous = from === 1 ? GENESIS : books.entries[from - 2].hash;
  for (const entry of books.entries.slice(from - 1)) {
    entry.hash = entryHash(previous, {
      id: entry.id,
      date: entry.date,
      memo: entry.memo,
      ref: entry.ref ?? null,
      externalId: entry.externalId ?? null,
      reverses: entry.reverses ?? null,
      kind: entry.kind ?? "standard",
      lines: entry.lines.map((line) => ({ account: line.account, debit: line.debit ?? 0, credit: line.credit ?? 0, memo: line.memo ?? null })),
    });
    previous = entry.hash;
  }
  return books;
}

/** The forge from the review: 100.00 more on both sides of entry 29, a new memo, every later hash recomputed. */
function forge(books) {
  const entry = books.entries[28];
  const debit = entry.lines.find((line) => line.debit);
  const credit = entry.lines.find((line) => line.credit);
  debit.debit += 10000;
  credit.credit += 10000;
  entry.memo = `${entry.memo} (amended)`;
  return rechain(books, 29);
}

test("the forge is real: a rewrite with every hash recomputed passes the chain alone", () => {
  const { dir, head } = closedBooks();
  const forged = forge(read(dir));
  write(dir, "forged.json", forged);
  const plain = capture(["check", "forged.json"], dir);
  assert.equal(plain.code, 0, plain.err);
  assert.match(plain.out, /every hash matches, balanced/);
  assert.notEqual(Ledger.fromJSON(forged).head, head);
  assert.equal(Ledger.fromJSON(forged).entry(29).memo.endsWith("(amended)"), true);
});

test("check --expect refuses the rewrite, given the whole head or the 12 characters printed at the close", () => {
  const { dir, head } = closedBooks();
  write(dir, "forged.json", forge(read(dir)));
  for (const expect of [head, head.slice(0, 12), head.toUpperCase()]) {
    const result = capture(["check", "forged.json", "--expect", expect], dir);
    assert.equal(result.code, 1, expect);
    assert.match(result.err, /the head kept outside the books \([0-9a-f]{12}\) is not in the chain: the books were rewritten/);
  }
  const genuine = capture(["check", "books.json", "--expect", head], dir);
  assert.equal(genuine.code, 0, genuine.err);
  assert.match(genuine.out, /the head kept outside the books is the head now \(entry 187\)/);
});

test("check --expect still passes after entries are posted later, and refuses a cut back past the kept head", () => {
  const { dir, head } = closedBooks();
  writeFileSync(join(dir, "january.jsonl"), `${JSON.stringify({ externalId: "purchasing:RENT-2026-01", date: "2026-01-05", currency: "USD", memo: "Rent for January 2026", lines: [{ account: "6100", debit: 300000 }, { account: "1000", credit: 300000 }] })}\n`);
  assert.equal(capture(["import", "books.json", "january.jsonl"], dir).code, 0);
  const later = capture(["check", "books.json", "--expect", head], dir);
  assert.equal(later.code, 0, later.err);
  assert.match(later.out, /entry 187, with 1 entry posted after it/);

  const cut = read(dir);
  cut.entries = cut.entries.slice(0, 180);
  cut.lockedThrough = null;
  write(dir, "cut.json", cut);
  assert.equal(capture(["check", "cut.json"], dir).code, 0);
  assert.equal(capture(["check", "cut.json", "--expect", head], dir).code, 1);
});

test("a head that is not hex, or too short to compare, is wrong usage", () => {
  const { dir } = closedBooks();
  assert.equal(capture(["check", "books.json", "--expect", "0de0046d"], dir).code, 2);
  assert.equal(capture(["check", "books.json", "--expect", "not-a-head-at-all"], dir).code, 2);
  assert.equal(capture(["trial-balance", "books.json", "--expect", "0".repeat(64)], dir).code, 2);
  assert.throws(() => new Ledger().entryByHash("abc"), /not a head/);
});

test("with LEDGER_KEY, the same rewrite is refused without the head", () => {
  const env = { LEDGER_KEY: KEY };
  const { dir } = closedBooks(env);
  const books = read(dir);
  assert.match(books.signature, /^[0-9a-f]{64}$/);
  assert.equal(signatureMatches(Ledger.fromJSON(books).toJSON(), books.signature, KEY), true);
  const genuine = capture(["check", "books.json"], dir, env);
  assert.equal(genuine.code, 0, genuine.err);
  assert.match(genuine.out, /the keyed hash matches/);

  write(dir, "forged.json", forge(read(dir)));
  const forged = capture(["check", "forged.json"], dir, env);
  assert.equal(forged.code, 1);
  assert.match(forged.err, /the keyed hash does not match/);

  const unsigned = forge(read(dir));
  delete unsigned.signature;
  write(dir, "unsigned.json", unsigned);
  const dropped = capture(["check", "unsigned.json"], dir, env);
  assert.equal(dropped.code, 1);
  assert.match(dropped.err, /has no keyed hash, but LEDGER_KEY is set/);

  const wrongKey = capture(["check", "books.json"], dir, { LEDGER_KEY: "another-key-entirely-0002" });
  assert.equal(wrongKey.code, 1);
});

test("the keyed hash covers what the chain does not: the chart of accounts and a lock without a close", () => {
  const env = { LEDGER_KEY: KEY };
  const { dir } = closedBooks(env);
  const renamed = read(dir);
  renamed.accounts.find((account) => account.code === "6100").type = "asset";
  write(dir, "renamed.json", renamed);
  assert.equal(capture(["check", "renamed.json"], dir, env).code, 1);
  assert.equal(capture(["check", "renamed.json"], dir).code, 0);

  const unlocked = read(dir);
  unlocked.lockedThrough = "2026-06-30";
  write(dir, "locked.json", unlocked);
  assert.equal(capture(["check", "locked.json"], dir, env).code, 1);
});

test("signed books are not written without the key, and sign adds the keyed hash to older books", () => {
  const env = { LEDGER_KEY: KEY };
  const { dir: signedDir } = closedBooks(env);
  const blocked = capture(["lock", "books.json", "--through", "2026-01-31"], signedDir);
  assert.equal(blocked.code, 1);
  assert.match(blocked.err, /carries a keyed hash: set LEDGER_KEY/);
  const readOnly = capture(["check", "books.json"], signedDir);
  assert.equal(readOnly.code, 0);
  assert.match(readOnly.out, /keyed hash not checked \(LEDGER_KEY is not set\)/);

  const { dir, head } = closedBooks();
  assert.equal(capture(["check", "books.json"], dir, env).code, 1);
  assert.equal(capture(["sign", "books.json"], dir).code, 2);
  write(dir, "forged.json", forge(read(dir)));
  assert.equal(capture(["sign", "forged.json", "--expect", head], dir, env).code, 1);
  const signed = capture(["sign", "books.json", "--expect", head], dir, env);
  assert.equal(signed.code, 0, signed.err);
  assert.equal(capture(["check", "books.json"], dir, env).code, 0);
  assert.equal(booksSignature(read(dir), KEY), read(dir).signature);
  assert.equal(capture(["check", "books.json"], dir, { LEDGER_KEY: "short" }).code, 2);
});

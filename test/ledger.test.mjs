import { test } from "node:test";
import assert from "node:assert/strict";
import { Ledger, LedgerError, STARTER_CHART, GENESIS, entryHash, validateJournalEntry } from "../src/index.mjs";

const fresh = () => new Ledger({ accounts: STARTER_CHART });
const pair = (date, amount, memo = "x") => ({ date, memo, lines: [{ account: "1000", debit: amount }, { account: "3000", credit: amount }] });

test("posts a balanced entry and keeps it frozen", () => {
  const ledger = fresh();
  const entry = ledger.post({ date: "2025-03-01", memo: "Owner invests", lines: [{ account: "1000", debit: "5000.00" }, { account: "3000", credit: "5000.00" }] });
  assert.equal(entry.id, 1);
  assert.equal(entry.kind, "standard");
  assert.equal(entry.lines[0].debit, 500000);
  assert.throws(() => { entry.lines[0].debit = 1; }, TypeError);
  assert.throws(() => { entry.memo = "changed"; }, TypeError);
  assert.equal(ledger.entries.length, 1);
});

test("refuses entries that do not balance or are malformed", () => {
  const ledger = fresh();
  const bad = [
    [{ date: "2025-03-01", memo: "x", lines: [{ account: "1000", debit: "10" }, { account: "3000", credit: "9" }] }, /do not balance/],
    [{ date: "2025-03-01", memo: "x", lines: [{ account: "1000", debit: "10" }] }, /at least two lines/],
    [{ date: "2025-02-29", memo: "x", lines: [{ account: "1000", debit: "10" }, { account: "3000", credit: "10" }] }, /real date/],
    [{ date: "2025-03-01", memo: " ", lines: [{ account: "1000", debit: "10" }, { account: "3000", credit: "10" }] }, /memo is required/],
    [{ date: "2025-03-01", memo: "x".repeat(501), lines: [{ account: "1000", debit: "10" }, { account: "3000", credit: "10" }] }, /longer than 500/],
    [{ date: "2025-03-01", memo: "x", lines: [{ account: "9999", debit: "10" }, { account: "3000", credit: "10" }] }, /unknown account 9999/],
    [{ date: "2025-03-01", memo: "x", lines: [{ account: "1000", debit: "10", credit: "10" }, { account: "3000", credit: "10" }] }, /either a debit or a credit/],
    [{ date: "2025-03-01", memo: "x", lines: [{ account: "1000", debit: "-10" }, { account: "3000", credit: "-10" }] }, /greater than zero/],
    [{ date: "2025-03-01", memo: "x", lines: [{ account: "1000", debit: Number.MAX_SAFE_INTEGER }, { account: "1000", debit: 1 }, { account: "3000", credit: 1 }] }, /exact integer range/],
    [{ date: "2025-03-01", memo: "x", externalId: "no-colon", lines: [{ account: "1000", debit: 1 }, { account: "3000", credit: 1 }] }, /<source>:<id>/],
    [{ ...pair("2025-03-01", 1), kind: "closing" }, /made by the ledger itself/],
  ];
  for (const [entry, message] of bad) assert.throws(() => ledger.post(entry), message);
  assert.equal(ledger.entries.length, 0);
  assert.equal(ledger.head, GENESIS);
});

test("validate reports every problem without posting", () => {
  const ledger = fresh();
  const problems = ledger.validate({ date: "nope", memo: "", lines: [{ account: "1000", debit: "1" }, { account: "x", credit: "1" }] });
  assert.equal(problems.length, 3);
  assert.equal(ledger.entries.length, 0);
});

test("a reversal mirrors the entry, nets the accounts to zero and happens once", () => {
  const ledger = fresh();
  const wrong = ledger.post({ date: "2025-03-02", memo: "Rent posted twice", lines: [{ account: "6100", debit: "2400" }, { account: "1000", credit: "2400" }] });
  const fix = ledger.reverse(wrong.id, "2025-03-03");
  assert.equal(fix.reverses, wrong.id);
  assert.match(fix.memo, /Reversal of entry 1/);
  assert.equal(ledger.balances().find((row) => row.code === "6100").balance, 0);
  assert.throws(() => ledger.reverse(wrong.id, "2025-03-04"), /already reversed/);
  assert.throws(() => ledger.reverse(99, "2025-03-04"), /no entry with id 99/);
  const other = ledger.post(pair("2025-03-05", 700));
  assert.throws(() => ledger.post({ date: "2025-03-06", memo: "not a mirror", reverses: other.id, lines: [{ account: "3000", debit: 600 }, { account: "1000", credit: 600 }] }), /must mirror/);
});

test("a locked period refuses postings and the lock never moves back", () => {
  const ledger = fresh();
  ledger.lockThrough("2025-03-31");
  assert.throws(() => ledger.post(pair("2025-03-31", 1, "late")), /closed period/);
  ledger.post(pair("2025-04-01", 1, "on time"));
  assert.throws(() => ledger.lockThrough("2025-02-28"), /never moves back/);
  assert.throws(() => ledger.lockThrough("2025-04-31"), /real date/);
});

test("close carries net income into retained earnings and locks the period", () => {
  const ledger = fresh();
  ledger.post(pair("2025-01-02", 1_000_000));
  ledger.post({ date: "2025-02-10", memo: "Sale", lines: [{ account: "1000", debit: 250_000 }, { account: "4000", credit: 250_000 }] });
  ledger.post({ date: "2025-02-11", memo: "Cost of the sale", lines: [{ account: "5000", debit: 150_000 }, { account: "1200", credit: 150_000 }] });
  ledger.post({ date: "2025-03-01", memo: "Return", lines: [{ account: "4900", debit: 20_000 }, { account: "1000", credit: 20_000 }] });
  const result = ledger.close("2025-12-31");
  assert.equal(result.netIncome, 80_000);
  assert.equal(result.entry.kind, "closing");
  assert.equal(result.entry.externalId, "ledger:close-2025-12-31");
  assert.deepEqual(result.entry.lines.map((l) => [l.account, l.debit, l.credit]), [["4000", 250_000, 0], ["4900", 0, 20_000], ["5000", 0, 150_000], ["3900", 0, 80_000]]);
  assert.equal(ledger.lockedThrough, "2025-12-31");
  assert.equal(ledger.lastClose, "2025-12-31");
  assert.throws(() => ledger.close("2025-12-31"), /already locked/);
  assert.throws(() => ledger.reverse(result.entry.id, "2026-01-02"), /closing entry cannot be reversed/);
  assert.throws(() => ledger.close("2026-12-31", { retainedEarnings: "2000" }), /close into an equity account/);
});

test("a second close starts where the first ended, and a close with nothing to carry posts nothing", () => {
  const ledger = fresh();
  ledger.post({ date: "2025-06-01", memo: "Sale", lines: [{ account: "1000", debit: 500 }, { account: "4000", credit: 500 }] });
  ledger.close("2025-06-30");
  ledger.post({ date: "2025-07-01", memo: "Rent", lines: [{ account: "6100", debit: 200 }, { account: "1000", credit: 200 }] });
  const second = ledger.close("2025-12-31");
  assert.equal(second.from, "2025-07-01");
  assert.equal(second.netIncome, -200);
  assert.match(second.entry.memo, /2025-07-01 to 2025-12-31/);
  const empty = fresh();
  empty.post(pair("2025-01-02", 100));
  const nothing = empty.close("2025-12-31");
  assert.equal(nothing.entry, null);
  assert.equal(empty.lockedThrough, "2025-12-31");
});

test("the chart refuses duplicates, bad types and mismatched parents", () => {
  const ledger = fresh();
  assert.throws(() => ledger.addAccount({ code: "1000", name: "Cash again", type: "asset" }), /already exists/);
  assert.throws(() => ledger.addAccount({ code: "1201", name: "Odd", type: "assets" }), LedgerError);
  assert.throws(() => ledger.addAccount({ code: "1300", name: "Orphan", type: "asset", parent: "1999" }), /does not exist/);
  assert.throws(() => ledger.addAccount({ code: "1300", name: "Under revenue", type: "asset", parent: "4000" }), /cannot sit under/);
  assert.equal(ledger.addAccount({ code: "1010", name: "Petty cash", type: "asset", parent: "1000" }).parent, "1000");
  assert.equal(ledger.account("1510").normal, "credit");
  assert.equal(ledger.account("3100").normal, "debit");
  assert.equal(ledger.account("4900").normal, "debit");
});

test("account history keeps a running balance in date order", () => {
  const ledger = fresh();
  ledger.post({ date: "2025-03-05", memo: "b", lines: [{ account: "1000", credit: "100" }, { account: "6100", debit: "100" }] });
  ledger.post(pair("2025-03-01", "500", "a"));
  assert.deepEqual(ledger.accountHistory("1000").map((row) => [row.date, row.balance]), [["2025-03-01", 50000], ["2025-03-05", 40000]]);
});

test("every entry is chained to the one before it", () => {
  const ledger = fresh();
  const first = ledger.post(pair("2025-01-10", 10));
  const second = ledger.post(pair("2025-01-11", 20));
  assert.match(first.hash, /^[0-9a-f]{64}$/);
  assert.notEqual(first.hash, second.hash);
  assert.equal(ledger.head, second.hash);
  const again = Ledger.fromJSON(JSON.parse(JSON.stringify(ledger.toJSON())));
  assert.equal(again.head, ledger.head);
});

test("a books file that was edited by hand is refused, naming the entry", () => {
  const ledger = fresh();
  ledger.post(pair("2025-01-10", 1000));
  ledger.post({ date: "2025-01-11", memo: "Sale", lines: [{ account: "1100", debit: 500 }, { account: "4000", credit: 500 }] });
  ledger.post(pair("2025-01-12", 30));
  ledger.close("2025-01-31");
  const data = () => JSON.parse(JSON.stringify(ledger.toJSON()));

  const amount = data();
  amount.entries[1].lines[0].debit = 50;
  amount.entries[1].lines[1].credit = 50;
  assert.throws(() => Ledger.fromJSON(amount), /entry 2 does not match its hash/);

  const gone = data();
  gone.entries.splice(1, 1);
  gone.entries[1].id = 2;
  assert.throws(() => Ledger.fromJSON(gone), /entry 2 does not match its hash/);

  const swapped = data();
  [swapped.entries[0], swapped.entries[1]] = [{ ...swapped.entries[1], id: 1 }, { ...swapped.entries[0], id: 2 }];
  assert.throws(() => Ledger.fromJSON(swapped), /entry 1 does not match its hash/);

  const inserted = data();
  const extra = { ...inserted.entries[0], id: 2, memo: "Inserted later" };
  // A forger can give the inserted entry a correct hash of its own; the entry after it still breaks.
  extra.hash = entryHash(inserted.entries[0].hash, { ...extra, lines: extra.lines.map((line) => ({ account: line.account, debit: line.debit ?? 0, credit: line.credit ?? 0 })) });
  inserted.entries.splice(1, 0, extra);
  inserted.entries.forEach((entry, i) => { entry.id = i + 1; });
  assert.throws(() => Ledger.fromJSON(inserted), /entry 3 does not match its hash/);

  const gap = data();
  gap.entries.splice(1, 1);
  assert.throws(() => Ledger.fromJSON(gap), /must run 1, 2, 3 in order/);

  const unlocked = data();
  unlocked.lockedThrough = "2025-01-15";
  assert.throws(() => Ledger.fromJSON(unlocked), /closed through 2025-01-31/);

  const noHash = data();
  delete noHash.entries[0].hash;
  assert.throws(() => Ledger.fromJSON(noHash), /has no hash/);

  assert.throws(() => Ledger.fromJSON({ ...data(), format: "other/2" }), /is not ligatrix-ledger\/1/);
  assert.throws(() => Ledger.fromJSON([]), /JSON object/);
});

test("a back-dated entry appended after a close is refused on load, even with a correct hash", () => {
  const ledger = fresh();
  ledger.post({ date: "2025-05-01", memo: "Sale", lines: [{ account: "1000", debit: 900 }, { account: "4000", credit: 900 }] });
  ledger.close("2025-12-31");
  const data = JSON.parse(JSON.stringify(ledger.toJSON()));
  const forged = { id: 3, date: "2025-06-15", memo: "Back-dated sale", ref: null, externalId: null, reverses: null, kind: "standard",
    lines: [{ account: "1000", debit: 50, credit: 0 }, { account: "4000", debit: 0, credit: 50 }] };
  data.entries.push({ id: 3, date: forged.date, memo: forged.memo, lines: [{ account: "1000", debit: 50 }, { account: "4000", credit: 50 }], hash: entryHash(ledger.head, forged) });
  assert.throws(() => Ledger.fromJSON(data), /2025-06-15 falls in a closed period/);
});

test("an import posts all or nothing, skips what it has seen and refuses a changed entry", () => {
  const ledger = fresh();
  const invoice = { externalId: "invoicing:INV-2025-0001", date: "2025-03-03", currency: "USD", memo: "Invoice INV-2025-0001", ref: "INV-2025-0001", lines: [{ account: "1100", debit: 108250 }, { account: "4000", credit: 100000 }, { account: "2100", credit: 8250 }] };
  const payment = { externalId: "invoicing:PAY-2025-0001", date: "2025-03-20", currency: "USD", memo: "Payment for INV-2025-0001", lines: [{ account: "1000", debit: 108250 }, { account: "1100", credit: 108250 }] };
  const options = { validateShape: validateJournalEntry };

  const first = ledger.importEntries([invoice, payment], options);
  assert.equal(first.posted.length, 2);
  assert.equal(ledger.byExternalId(invoice.externalId).ref, "INV-2025-0001");
  const again = ledger.importEntries([invoice, payment], options);
  assert.deepEqual([again.posted.length, again.skipped.length], [0, 2]);

  assert.throws(() => ledger.importEntries([{ ...invoice, memo: "Invoice INV-2025-0001, corrected" }], options), /different content/);
  assert.throws(() => ledger.importEntries([payment, payment], options), /twice in this import/);
  assert.throws(() => ledger.importEntries([{ ...payment, externalId: "invoicing:PAY-2", currency: "EUR" }], options), /not the books' currency/);

  const good = { ...payment, externalId: "invoicing:PAY-3", date: "2025-04-01" };
  const unbalanced = { ...payment, externalId: "invoicing:PAY-4", lines: [{ account: "1000", debit: 2 }, { account: "1100", credit: 1 }] };
  assert.throws(() => ledger.importEntries([good, unbalanced], options), /do not balance/);
  assert.equal(ledger.byExternalId("invoicing:PAY-3"), null, "the good entry was rolled back with the bad one");
  assert.equal(ledger.entries.length, 2);
});

test("an import can void an earlier entry by its externalId", () => {
  const ledger = fresh();
  const invoice = { externalId: "invoicing:INV-7", date: "2025-03-03", currency: "USD", memo: "Invoice INV-7", lines: [{ account: "1100", debit: 500 }, { account: "4000", credit: 500 }] };
  const voided = { externalId: "invoicing:VOID-7", date: "2025-03-04", currency: "USD", memo: "Void INV-7", reverses: "invoicing:INV-7", lines: [{ account: "4000", debit: 500 }, { account: "1100", credit: 500 }] };
  const { posted } = ledger.importEntries([invoice, voided], { validateShape: validateJournalEntry });
  assert.equal(posted[1].reverses, posted[0].id);
  assert.throws(() => ledger.importEntries([{ ...voided, externalId: "invoicing:VOID-8", reverses: "invoicing:INV-9" }]), /which is not posted/);
});

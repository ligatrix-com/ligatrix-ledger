// Property tests: the ledger's guarantees, checked on random books. Each run
// uses a new seed; a failure prints it, and LEDGER_SEED=<seed> npm test
// replays the same cases.

import { test } from "node:test";
import assert from "node:assert/strict";
import { Ledger, STARTER_CHART, trialBalance, incomeStatement, balanceSheet, tieOut, fromMinor, toMinor, validateJournalEntry } from "../src/index.mjs";
import { forAll, SEED } from "../test-support/random.mjs";
import { randomBooks, randomEntry, asImport, nextDay } from "../test-support/books.mjs";

const sum = (list, pick) => list.reduce((total, item) => total + pick(item), 0);
const balancesByCode = (ledger, options) => Object.fromEntries(ledger.balances(options).map((row) => [row.code, [row.debits - row.credits]]));

test(`property tests run with LEDGER_SEED=${SEED}`, () => {
  assert.ok(Number.isInteger(SEED));
});

test("every posted set balances: each entry, the journal and the trial balance", () => {
  forAll("every posted set balances", (r) => {
    const ledger = randomBooks(r);
    for (const entry of ledger.entries) assert.equal(sum(entry.lines, (l) => l.debit), sum(entry.lines, (l) => l.credit), `entry ${entry.id}`);
    const lines = ledger.entries.flatMap((entry) => entry.lines);
    assert.equal(sum(lines, (l) => l.debit), sum(lines, (l) => l.credit));
    for (const beforeClosing of [false, true]) {
      const report = trialBalance(ledger, { asOf: r.date("2025-01-01", "2025-12-31"), beforeClosing });
      assert.equal(report.totalDebits, report.totalCredits);
      assert.equal(report.balanced, true);
    }
  });
});

test("an entry that is off by any amount is refused and leaves the journal unchanged", () => {
  forAll("unbalanced entries are refused", (r) => {
    const ledger = randomBooks(r, { entries: r.int(0, 5) });
    const before = ledger.head;
    const entry = randomEntry(r, { from: ledger.lockedThrough ? nextDay(ledger.lockedThrough) : "2025-01-01" });
    const line = r.pick(entry.lines);
    const side = line.debit !== undefined ? "debit" : "credit";
    line[side] += r.bool() ? r.int(1, 1000) : -Math.min(line[side] - 1, r.int(1, 1000)) || 1;
    assert.throws(() => ledger.post(entry), /do not balance/);
    assert.equal(ledger.head, before);
  });
});

test("the reports tie on every date and over every period", () => {
  forAll("the reports tie", (r) => {
    const ledger = randomBooks(r);
    for (let i = 0; i < 3; i += 1) {
      const a = r.date("2025-01-01", "2025-12-31");
      const b = r.date("2025-01-01", "2025-12-31");
      const [from, to] = a <= b ? [a, b] : [b, a];
      const sheet = balanceSheet(ledger, { asOf: to, periodStart: from });
      assert.equal(sheet.totalAssets, sheet.totalLiabilities + sheet.totalEquity);
      const report = tieOut(ledger, { from, to });
      for (const check of report.checks) assert.equal(check.left, check.right, `${check.name} from ${from} to ${to}`);
      assert.equal(report.ok, true);
    }
  });
});

test("a close keeps the period's P&L, zeroes revenue and expenses and moves net income to retained earnings", () => {
  forAll("a close ties", (r) => {
    const ledger = new Ledger({ accounts: STARTER_CHART });
    for (let i = 0; i < r.int(1, 25); i += 1) ledger.post(randomEntry(r));
    const through = r.date("2025-06-30", "2025-12-31");
    const pnl = incomeStatement(ledger, { from: "2025-01-01", to: through });
    const retained = (l) => l.balances({ to: through }).find((row) => row.code === "3900").balance;
    const retainedBefore = retained(ledger);
    const equityBefore = balanceSheet(ledger, { asOf: through }).totalEquity;
    const result = ledger.close(through);
    assert.equal(balanceSheet(ledger, { asOf: through }).totalEquity, equityBefore, "a close moves earnings inside equity");
    assert.equal(result.netIncome, pnl.netIncome);
    assert.deepEqual(incomeStatement(ledger, { from: "2025-01-01", to: through }), pnl);
    assert.equal(retained(ledger) - retainedBefore, pnl.netIncome);
    const income = trialBalance(ledger, { asOf: through }).rows.filter((row) => row.type === "revenue" || row.type === "expense");
    assert.deepEqual(income, []);
    assert.equal(tieOut(ledger, { from: "2025-01-01", to: through }).ok, true);
    assert.equal(ledger.lockedThrough, through);
  });
});

test("a reversal leaves every balance as it was", () => {
  forAll("reversals net to zero", (r) => {
    const ledger = randomBooks(r, { entries: r.int(0, 10) });
    const open = ledger.lockedThrough ? nextDay(ledger.lockedThrough) : "2025-01-01";
    const before = balancesByCode(ledger);
    const mistake = ledger.post(randomEntry(r, { from: open }));
    ledger.reverse(mistake.id, r.date(open, "2025-12-31"));
    assert.deepEqual(balancesByCode(ledger), before);
    assert.throws(() => ledger.reverse(mistake.id, "2025-12-31"), /already reversed/);
  });
});

test("nothing posts on or before the lock date, and the day after is open", () => {
  forAll("locked periods stay closed", (r) => {
    const ledger = randomBooks(r, { entries: r.int(0, 8) });
    const lock = r.date(ledger.lockedThrough ? nextDay(ledger.lockedThrough) : "2025-01-01", "2025-12-30");
    if (r.bool()) ledger.lockThrough(lock);
    else ledger.close(lock);
    const head = ledger.head;
    assert.throws(() => ledger.post(randomEntry(r, { from: "2025-01-01", to: lock })), /closed period/);
    assert.equal(ledger.head, head);
    ledger.post(randomEntry(r, { from: nextDay(lock), to: nextDay(lock) }));
    assert.throws(() => ledger.lockThrough("2024-12-31"), /never moves back/);
  });
});

test("an import in the journal format is valid, rebuilds the same balances and can run twice", () => {
  forAll("imports are idempotent", (r) => {
    const original = randomBooks(r);
    const entries = asImport(original);
    for (const entry of entries) assert.deepEqual(validateJournalEntry(entry), []);
    const copy = new Ledger({ accounts: STARTER_CHART });
    const first = copy.importEntries(entries, { validateShape: validateJournalEntry });
    assert.equal(first.posted.length, entries.length);
    const head = copy.head;
    const second = copy.importEntries(entries, { validateShape: validateJournalEntry });
    assert.equal(second.posted.length, 0);
    assert.equal(second.skipped.length, entries.length);
    assert.equal(copy.head, head);
    assert.deepEqual(balancesByCode(copy, { excludeClosing: true }), balancesByCode(original, { excludeClosing: true }));
  }, { runs: 40 });
});

test("the books survive a JSON round trip, and the chain catches any single change", () => {
  forAll("the chain catches changes", (r) => {
    const ledger = randomBooks(r, { entries: r.int(2, 20) });
    const data = JSON.parse(JSON.stringify(ledger.toJSON()));
    const again = Ledger.fromJSON(data);
    assert.equal(again.head, ledger.head);
    assert.deepEqual(again.toJSON(), ledger.toJSON());

    const changed = structuredClone(data);
    const victim = r.pick(changed.entries);
    const kind = r.int(0, 2);
    if (kind === 0) victim.memo += " (edited)";
    else if (kind === 1) victim.date = victim.date === "2025-12-31" ? "2025-12-30" : nextDay(victim.date);
    else {
      // change an amount on both sides so the entry still balances: only the chain can see it
      const debit = victim.lines.find((line) => line.debit);
      const credit = victim.lines.find((line) => line.credit);
      debit.debit += 1;
      credit.credit += 1;
    }
    assert.throws(() => Ledger.fromJSON(changed), /does not match its hash/);

    // Any entry but the last: dropping the last one moves the head back, which only a
    // head written down elsewhere (ledger close prints it) can show.
    const removed = structuredClone(data);
    removed.entries.splice(r.int(0, removed.entries.length - 2), 1);
    removed.entries.forEach((entry, i) => { entry.id = i + 1; });
    assert.throws(() => Ledger.fromJSON(removed), /does not match its hash/);
  });
});

test("amounts round-trip exactly through decimal text", () => {
  forAll("amounts round-trip", (r) => {
    const minor = r.int(-Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER);
    assert.equal(toMinor(fromMinor(minor)), minor);
    assert.equal(toMinor(fromMinor(minor, "JPY"), "JPY"), minor);
  }, { runs: 500 });
});

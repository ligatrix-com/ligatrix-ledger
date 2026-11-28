import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Ledger, STARTER_CHART, parseEntries, validateJournalEntry, incomeStatement, balanceSheet, tieOut } from "../src/index.mjs";

const SOURCES = ["opening", "purchasing", "invoicing", "payroll", "adjustments"];
const read = (source) => parseEntries(readFileSync(new URL(`../examples/corvane-2025/${source}.jsonl`, import.meta.url), "utf8"));

function corvane() {
  const ledger = new Ledger({ accounts: STARTER_CHART, name: "Corvane Supply Co. (demo data)" });
  for (const source of SOURCES) ledger.importEntries(read(source), { validateShape: validateJournalEntry });
  ledger.reverse(ledger.byExternalId("purchasing:PO-2025-0003-2").id, "2025-03-06", "Supplier bill PO-2025-0003 keyed twice");
  return ledger;
}

test("every example entry matches the published schema and names its source", () => {
  let count = 0;
  for (const source of SOURCES) {
    for (const entry of read(source)) {
      assert.deepEqual(validateJournalEntry(entry), [], entry.externalId);
      assert.ok(entry.externalId.startsWith(`${source}:`), entry.externalId);
      count += 1;
    }
  }
  assert.equal(count, 186);
});

test("Corvane's 2025 closes with the figures the README shows", () => {
  const ledger = corvane();
  const year = { from: "2025-01-01", to: "2025-12-31" };
  const pnl = incomeStatement(ledger, year);
  assert.equal(pnl.totalRevenue, 101_148_000);
  assert.equal(pnl.totalExpenses, 90_980_536);
  assert.equal(pnl.netIncome, 10_167_464);

  const result = ledger.close("2025-12-31");
  assert.equal(result.netIncome, 10_167_464);
  assert.equal(ledger.entries.length, 188);
  const sheet = balanceSheet(ledger, { asOf: "2025-12-31" });
  assert.equal(sheet.balanced, true);
  assert.equal(sheet.totalAssets, 36_941_415);
  assert.equal(sheet.equity.find((row) => row.code === "3900").amount, 10_167_464);
  assert.equal(tieOut(ledger, year).ok, true);
  assert.deepEqual(incomeStatement(ledger, year), pnl, "closing does not change the year's income statement");
});

test("the receivable left at year end is December's invoices", () => {
  const december = read("invoicing").filter((entry) => /^invoicing:INV-2025-002[34]$/.test(entry.externalId));
  const owed = december.reduce((sum, entry) => sum + entry.lines.find((line) => line.account === "1100").debit, 0);
  assert.equal(balanceSheet(corvane(), { asOf: "2025-12-31" }).assets.find((row) => row.code === "1100").amount, owed);
});

test("npm run example does every step it should", () => {
  const script = fileURLToPath(new URL("../scripts/example.mjs", import.meta.url));
  const out = execFileSync(process.execPath, [script], { encoding: "utf8" });
  assert.match(out, /All 5 checks tie\./);
  assert.match(out, /\nEvery step did what it should\.\n$/);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { Ledger, STARTER_CHART, trialBalance, incomeStatement, balanceSheet, tieOut, formatTrialBalance, formatIncomeStatement, formatBalanceSheet, formatTieOut } from "../src/index.mjs";

// A small distributor's quarter, demo data: the figures are chosen so each total can be checked by hand.
function quarter() {
  const ledger = new Ledger({ accounts: STARTER_CHART, name: "Corvane Supply Co. (demo data)" });
  const post = (date, memo, lines) => ledger.post({ date, memo, lines });
  post("2025-01-02", "Owner invests", [{ account: "1000", debit: 5_000_000 }, { account: "3000", credit: 5_000_000 }]);
  post("2025-01-05", "Stock bought on account", [{ account: "1200", debit: 2_000_000 }, { account: "2000", credit: 2_000_000 }]);
  post("2025-01-10", "Delivery van", [{ account: "1500", debit: 1_200_000 }, { account: "1000", credit: 1_200_000 }]);
  post("2025-02-03", "Invoice 1001", [{ account: "1100", debit: 1_623_750 }, { account: "4000", credit: 1_500_000 }, { account: "2100", credit: 123_750 }]);
  post("2025-02-03", "Cost of invoice 1001", [{ account: "5000", debit: 900_000 }, { account: "1200", credit: 900_000 }]);
  post("2025-02-20", "Credit note on invoice 1001", [{ account: "4900", debit: 50_000 }, { account: "2100", debit: 4_125 }, { account: "1100", credit: 54_125 }]);
  post("2025-02-28", "Payment of invoice 1001", [{ account: "1000", debit: 1_569_625 }, { account: "1100", credit: 1_569_625 }]);
  post("2025-03-01", "Rent", [{ account: "6100", debit: 300_000 }, { account: "1000", credit: 300_000 }]);
  post("2025-03-31", "Depreciation", [{ account: "6300", debit: 20_000 }, { account: "1510", credit: 20_000 }]);
  post("2025-03-31", "Owner's draw", [{ account: "3100", debit: 100_000 }, { account: "1000", credit: 100_000 }]);
  return ledger;
}

test("the income statement nets contra revenue and leaves closing entries out", () => {
  const ledger = quarter();
  const before = incomeStatement(ledger, { from: "2025-01-01", to: "2025-03-31" });
  assert.equal(before.totalRevenue, 1_450_000);
  assert.equal(before.totalExpenses, 1_220_000);
  assert.equal(before.netIncome, 230_000);
  assert.deepEqual(before.revenue.map((r) => [r.code, r.amount]), [["4000", 1_500_000], ["4900", -50_000]]);
  ledger.close("2025-03-31");
  assert.deepEqual(incomeStatement(ledger, { from: "2025-01-01", to: "2025-03-31" }), before);
});

test("the balance sheet shows contra accounts, owner movements and earnings once", () => {
  const ledger = quarter();
  const open = balanceSheet(ledger, { asOf: "2025-03-31" });
  assert.equal(open.balanced, true);
  assert.equal(open.totalAssets, 7_249_625);
  assert.equal(open.assets.find((r) => r.code === "1510").amount, -20_000);
  assert.equal(open.equity.find((r) => r.code === "3100").amount, -100_000);
  assert.equal(open.equity.find((r) => r.name === "Net income since 2025-01-01").amount, 230_000);
  ledger.close("2025-03-31");
  const closed = balanceSheet(ledger, { asOf: "2025-03-31" });
  assert.equal(closed.balanced, true);
  assert.equal(closed.totalEquity, open.totalEquity, "closing moves earnings inside equity, it does not add them");
  assert.equal(closed.equity.find((r) => r.code === "3900").amount, 230_000);
  assert.equal(closed.equity.some((r) => r.code === null), false);
});

test("earnings before the period start show as earlier earnings until they are closed", () => {
  const report = balanceSheet(quarter(), { asOf: "2025-03-31", periodStart: "2025-03-01" });
  assert.equal(report.balanced, true);
  assert.equal(report.equity.find((r) => r.name.startsWith("Earnings of earlier periods")).amount, 550_000);
  assert.equal(report.equity.find((r) => r.name === "Net income since 2025-03-01").amount, -320_000);
});

test("the trial balance before and after closing", () => {
  const ledger = quarter();
  ledger.close("2025-03-31");
  const after = trialBalance(ledger, { asOf: "2025-03-31" });
  const before = trialBalance(ledger, { asOf: "2025-03-31", beforeClosing: true });
  assert.equal(after.balanced && before.balanced, true);
  assert.equal(after.rows.some((r) => r.type === "revenue" || r.type === "expense"), false);
  assert.equal(before.rows.find((r) => r.code === "4000").credit, 1_500_000);
  assert.equal(trialBalance(ledger, { asOf: "2025-01-31" }).rows.find((r) => r.code === "1200").debit, 2_000_000);
});

test("the tie-out passes on real books and names a check that fails", () => {
  const ledger = quarter();
  ledger.close("2025-03-31");
  const good = tieOut(ledger, { from: "2025-01-01", to: "2025-03-31" });
  assert.equal(good.ok, true);
  assert.equal(good.checks.length, 5);
  assert.equal(good.netIncome, 230_000);

  // Books whose figures disagree, as a broken report would see them: one income line with no other side.
  const broken = {
    name: "Broken demo",
    currency: "USD",
    entries: [{ id: 1, date: "2025-01-15", kind: "standard", lines: [{ account: "4000", debit: 0, credit: 500 }] }],
    account: (code) => STARTER_CHART.find((a) => a.code === code),
    balances: ({ from = null, to = null } = {}) => STARTER_CHART.map((a) => {
      const hit = a.code === "4000" && (!from || from <= "2025-01-15") && (!to || to >= "2025-01-15");
      return { ...a, normal: a.type === "revenue" ? "credit" : "debit", debits: 0, credits: hit ? 500 : 0, balance: hit ? 500 : 0 };
    }),
  };
  const bad = tieOut(broken, { from: "2025-01-01", to: "2025-03-31" });
  assert.equal(bad.ok, false);
  assert.deepEqual(bad.checks.filter((c) => !c.ok).map((c) => c.name), ["Journal: all 1 entries balance", "Trial balance: debits = credits", "Balance sheet: assets = liabilities + equity"]);
  assert.match(formatTieOut(bad), /✗ Trial balance: debits = credits\s+0\.00\s+≠\s+5\.00/);
  assert.match(formatTieOut(bad), /3 of 5 checks FAILED\.\n$/);
});

test("text renderings carry the name, the totals and the verdict", () => {
  const ledger = quarter();
  assert.match(formatTrialBalance(trialBalance(ledger)), /^Corvane Supply Co\. \(demo data\)\nTrial balance \(USD\)/);
  assert.match(formatTrialBalance(trialBalance(ledger)), /Balanced\.\n$/);
  assert.match(formatIncomeStatement(incomeStatement(ledger)), /4900 Sales returns and discounts\s+\(500\.00\)/);
  assert.match(formatIncomeStatement(incomeStatement(ledger)), /Net income\s+2,300\.00/);
  assert.match(formatBalanceSheet(balanceSheet(ledger, { asOf: "2025-03-31" })), /Total assets\s+72,496\.25/);
  assert.match(formatTieOut(tieOut(ledger, { from: "2025-01-01", to: "2025-03-31" })), /All 5 checks tie\.\n$/);
  assert.throws(() => balanceSheet(ledger, {}), /needs an asOf date/);
  assert.throws(() => tieOut(ledger, { to: "2025-03-31" }), /needs from and to/);
});

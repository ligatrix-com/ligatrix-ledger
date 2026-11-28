// Plain-text rendering of the reports, for a terminal or an email.

import { formatAmount } from "./money.mjs";

function table(rows, widths) {
  return rows.map((cells) => cells.map((cell, i) => (i === 0 ? String(cell).padEnd(widths[i]) : String(cell).padStart(widths[i]))).join("  ").trimEnd()).join("\n");
}

function fit(rows) {
  return rows[0].map((_, i) => Math.max(...rows.map((row) => String(row[i]).length)));
}

const titled = (report, title) => `${report.name ? `${report.name}\n` : ""}${title} (${report.currency})`;

export function formatTrialBalance(report) {
  const money = (minor) => (minor ? formatAmount(minor, report.currency) : "");
  const rows = [["Account", "Debit", "Credit"], ...report.rows.map((row) => [`${row.code} ${row.name}`, money(row.debit), money(row.credit)]),
    ["Total", formatAmount(report.totalDebits, report.currency), formatAmount(report.totalCredits, report.currency)]];
  const title = `Trial balance${report.beforeClosing ? " before closing" : ""}${report.asOf ? ` as of ${report.asOf}` : ""}`;
  return `${titled(report, title)}\n${table(rows, fit(rows))}\n${report.balanced ? "Balanced." : "NOT BALANCED."}\n`;
}

export function formatIncomeStatement(report) {
  const money = (minor) => formatAmount(minor, report.currency, { accounting: true });
  const rows = [["Revenue", ""], ...report.revenue.map((r) => [`  ${r.code} ${r.name}`, money(r.amount)]), ["Total revenue", money(report.totalRevenue)],
    ["Expenses", ""], ...report.expenses.map((r) => [`  ${r.code} ${r.name}`, money(r.amount)]), ["Total expenses", money(report.totalExpenses)],
    ["Net income", money(report.netIncome)]];
  const span = [report.from ? `from ${report.from}` : "", report.to ? `to ${report.to}` : ""].filter(Boolean).join(" ");
  return `${titled(report, `Income statement${span ? ` ${span}` : ""}`)}\n${table(rows, fit(rows))}\n`;
}

export function formatBalanceSheet(report) {
  const money = (minor) => formatAmount(minor, report.currency, { accounting: true });
  const lines = (list) => list.map((r) => [`  ${r.code ? `${r.code} ` : ""}${r.name}`, money(r.amount)]);
  const rows = [["Assets", ""], ...lines(report.assets), ["Total assets", money(report.totalAssets)],
    ["Liabilities", ""], ...lines(report.liabilities), ["Total liabilities", money(report.totalLiabilities)],
    ["Equity", ""], ...lines(report.equity), ["Total equity", money(report.totalEquity)],
    ["Liabilities and equity", money(report.totalLiabilities + report.totalEquity)]];
  return `${titled(report, `Balance sheet as of ${report.asOf}`)}\n${table(rows, fit(rows))}\n${report.balanced ? "Balanced." : "NOT BALANCED."}\n`;
}

export function formatTieOut(report) {
  const money = (minor) => formatAmount(minor, report.currency, { accounting: true });
  const rows = report.checks.map((c) => [`${c.ok ? "✓" : "✗"} ${c.name}`, money(c.left), c.ok ? "=" : "≠", money(c.right)]);
  const widths = fit(rows);
  const body = rows.map((cells) => [cells[0].padEnd(widths[0]), cells[1].padStart(widths[1]), cells[2], cells[3].padStart(widths[3])].join("  ")).join("\n");
  const failed = report.checks.filter((c) => !c.ok).length;
  const verdict = failed ? `${failed} of ${report.checks.length} checks FAILED.` : `All ${report.checks.length} checks tie.`;
  return `${titled(report, `Tie-out from ${report.from} to ${report.to}`)}\n${body}\n${verdict}\n`;
}

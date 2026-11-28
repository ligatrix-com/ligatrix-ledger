// The reports a bookkeeper reads first, and the checks that they tie to each
// other. Nothing here is stored: each report is drawn again from the journal.

import { addMinor } from "./money.mjs";
import { dayBefore } from "./dates.mjs";

const sum = (list, pick) => list.reduce((total, item) => addMinor(total, pick(item)), 0);
const moved = (row) => row.debits !== 0 || row.credits !== 0;

/** Revenue less expenses from entries dated in [from, to]: credits less debits on every income account. */
function earnings(ledger, { from = null, to = null, excludeClosing = false } = {}) {
  return sum(ledger.balances({ from, to, excludeClosing }).filter((row) => row.type === "revenue" || row.type === "expense"), (row) => row.credits - row.debits);
}

/**
 * Debit and credit columns per account through `asOf`; the two totals always agree.
 * After a close the revenue and expense accounts read zero; `beforeClosing` leaves the
 * closing entries out, which is the trial balance an accountant prepares the statements from.
 */
export function trialBalance(ledger, { asOf = null, beforeClosing = false } = {}) {
  const rows = ledger
    .balances({ to: asOf, excludeClosing: beforeClosing })
    .filter((row) => row.debits !== row.credits)
    .map((row) => {
      const net = row.debits - row.credits;
      return { code: row.code, name: row.name, type: row.type, debit: net > 0 ? net : 0, credit: net < 0 ? -net : 0 };
    });
  const totalDebits = sum(rows, (row) => row.debit);
  const totalCredits = sum(rows, (row) => row.credit);
  return { name: ledger.name, asOf, beforeClosing, currency: ledger.currency, rows, totalDebits, totalCredits, balanced: totalDebits === totalCredits };
}

/** Revenue less expenses for entries dated from `from` to `to`, both included. Closing entries never count. */
export function incomeStatement(ledger, { from = null, to = null } = {}) {
  const rows = ledger.balances({ from, to, excludeClosing: true });
  const section = (type) => rows
    .filter((row) => row.type === type && moved(row))
    .map((row) => ({ code: row.code, name: row.name, amount: type === "revenue" ? row.credits - row.debits : row.debits - row.credits }));
  const revenue = section("revenue");
  const expenses = section("expense");
  const totalRevenue = sum(revenue, (row) => row.amount);
  const totalExpenses = sum(expenses, (row) => row.amount);
  return { name: ledger.name, from, to, currency: ledger.currency, revenue, expenses, totalRevenue, totalExpenses, netIncome: totalRevenue - totalExpenses };
}

/**
 * Assets, liabilities and equity at `asOf`. Earnings a close has carried into retained
 * earnings sit in that account; earnings not yet closed are shown inside equity, before
 * `periodStart` as earlier earnings and from it as net income. Assets always equal
 * liabilities plus equity.
 */
export function balanceSheet(ledger, { asOf, periodStart = null } = {}) {
  if (!asOf) throw new TypeError("balanceSheet needs an asOf date");
  const start = periodStart ?? `${asOf.slice(0, 4)}-01-01`;
  const rows = ledger.balances({ to: asOf });
  const pick = (type, sign) => rows
    .filter((row) => row.type === type && moved(row))
    .map((row) => ({ code: row.code, name: row.name, amount: sign * (row.debits - row.credits) }));
  const assets = pick("asset", 1);
  const liabilities = pick("liability", -1);
  const equity = pick("equity", -1);
  const prior = earnings(ledger, { to: dayBefore(start) });
  const current = earnings(ledger, { from: start, to: asOf });
  if (prior !== 0) equity.push({ code: null, name: "Earnings of earlier periods, not yet closed", amount: prior });
  if (current !== 0) equity.push({ code: null, name: `Net income since ${start}`, amount: current });
  const totalAssets = sum(assets, (row) => row.amount);
  const totalLiabilities = sum(liabilities, (row) => row.amount);
  const totalEquity = sum(equity, (row) => row.amount);
  return {
    name: ledger.name,
    asOf,
    periodStart: start,
    currency: ledger.currency,
    assets,
    liabilities,
    equity,
    totalAssets,
    totalLiabilities,
    totalEquity,
    balanced: totalAssets === totalLiabilities + totalEquity,
  };
}

/**
 * The checks an auditor runs before trusting the statements for the period [from, to]:
 * the journal balances, the trial balance and the balance sheet balance, the P&L's net
 * income is exactly what reached equity, and equity rolls forward from the opening
 * balance sheet to the closing one.
 */
export function tieOut(ledger, { from, to }) {
  if (!from || !to) throw new TypeError("tieOut needs from and to dates");
  const inPeriod = ledger.entries.filter((entry) => entry.date >= from && entry.date <= to);
  const throughEnd = ledger.entries.filter((entry) => entry.date <= to);
  const lines = throughEnd.flatMap((entry) => entry.lines);
  const trial = trialBalance(ledger, { asOf: to });
  const sheet = balanceSheet(ledger, { asOf: to, periodStart: from });
  const opening = balanceSheet(ledger, { asOf: dayBefore(from), periodStart: from });
  const pnl = incomeStatement(ledger, { from, to });
  const closed = sum(
    inPeriod.filter((entry) => entry.kind === "closing").flatMap((entry) => entry.lines).filter((line) => ledger.account(line.account).type === "equity"),
    (line) => line.credit - line.debit,
  );
  const unclosed = earnings(ledger, { from, to });
  const ownerMovements = sum(
    ledger.balances({ from, to, excludeClosing: true }).filter((row) => row.type === "equity"),
    (row) => row.credits - row.debits,
  );
  const unbalanced = throughEnd.filter((entry) => sum(entry.lines, (l) => l.debit) !== sum(entry.lines, (l) => l.credit)).length;
  const check = (name, left, right, extra = {}) => ({ name, left, right, ok: left === right, ...extra });
  const checks = [
    check(`Journal: all ${throughEnd.length} entries balance`, sum(lines, (l) => l.debit), sum(lines, (l) => l.credit), { ok: unbalanced === 0 && sum(lines, (l) => l.debit) === sum(lines, (l) => l.credit) }),
    check("Trial balance: debits = credits", trial.totalDebits, trial.totalCredits),
    check("Balance sheet: assets = liabilities + equity", sheet.totalAssets, sheet.totalLiabilities + sheet.totalEquity),
    check("P&L: net income = earnings carried to equity", pnl.netIncome, closed + unclosed),
    check("Equity: opening + net income + owner = closing", opening.totalEquity + pnl.netIncome + ownerMovements, sheet.totalEquity),
  ];
  return { name: ledger.name, from, to, currency: ledger.currency, netIncome: pnl.netIncome, checks, ok: checks.every((c) => c.ok) };
}

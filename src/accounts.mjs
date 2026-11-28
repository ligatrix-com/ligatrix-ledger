// The chart of accounts: every account has a code, a name and a type. The type
// decides its normal balance and which statement it appears on.

export const ACCOUNT_TYPES = Object.freeze({
  asset: { normal: "debit", statement: "balance-sheet" },
  liability: { normal: "credit", statement: "balance-sheet" },
  equity: { normal: "credit", statement: "balance-sheet" },
  revenue: { normal: "credit", statement: "income-statement" },
  expense: { normal: "debit", statement: "income-statement" },
});

export const ACCOUNT_CODE = /^[0-9A-Za-z][0-9A-Za-z.-]{0,31}$/;

export class LedgerError extends Error {
  constructor(message, problems = [message]) {
    super(message);
    this.name = "LedgerError";
    this.problems = problems;
  }
}

/** Validate and normalise an account definition. Returns a frozen copy. */
export function defineAccount({ code, name, type, parent = null, contra = false }) {
  const errors = [];
  if (typeof code !== "string" || !ACCOUNT_CODE.test(code)) errors.push(`code "${code}" must be 1 to 32 letters, digits, dots or dashes`);
  if (typeof name !== "string" || name.trim() === "") errors.push(`account ${code}: name is required`);
  if (!Object.hasOwn(ACCOUNT_TYPES, type)) errors.push(`account ${code}: type must be one of ${Object.keys(ACCOUNT_TYPES).join(", ")}`);
  if (parent !== null && typeof parent !== "string") errors.push(`account ${code}: parent must be an account code`);
  if (errors.length) throw new LedgerError(errors.join("; "), errors);
  const base = ACCOUNT_TYPES[type].normal;
  const normal = contra ? (base === "debit" ? "credit" : "debit") : base;
  return Object.freeze({ code, name: name.trim(), type, parent, contra: Boolean(contra), normal });
}

/** Signed balance in the account's own direction: positive means a normal balance. */
export function normalBalance(account, debits, credits) {
  return account.normal === "debit" ? debits - credits : credits - debits;
}

/**
 * The default chart for a small trading company, in the common 1000-6000 numbering.
 * Other systems post to these codes (docs/journal-format.md lists which posts where),
 * so a code here is never renumbered.
 */
export const STARTER_CHART = Object.freeze([
  { code: "1000", name: "Cash", type: "asset" },
  { code: "1100", name: "Accounts receivable", type: "asset" },
  { code: "1200", name: "Inventory", type: "asset" },
  { code: "1500", name: "Equipment", type: "asset" },
  { code: "1510", name: "Accumulated depreciation", type: "asset", contra: true },
  { code: "2000", name: "Accounts payable", type: "liability" },
  { code: "2100", name: "Sales tax payable", type: "liability" },
  { code: "2200", name: "Payroll liabilities", type: "liability" },
  { code: "2500", name: "Bank loan", type: "liability" },
  { code: "3000", name: "Owner's capital", type: "equity" },
  { code: "3100", name: "Owner's draws", type: "equity", contra: true },
  { code: "3900", name: "Retained earnings", type: "equity" },
  { code: "4000", name: "Sales", type: "revenue" },
  { code: "4100", name: "Late fees", type: "revenue" },
  { code: "4900", name: "Sales returns and discounts", type: "revenue", contra: true },
  { code: "5000", name: "Cost of goods sold", type: "expense" },
  { code: "6000", name: "Salaries and wages", type: "expense" },
  { code: "6100", name: "Rent", type: "expense" },
  { code: "6200", name: "Software subscriptions", type: "expense" },
  { code: "6300", name: "Depreciation", type: "expense" },
  { code: "6400", name: "Freight and delivery", type: "expense" },
  { code: "6500", name: "Bad debts", type: "expense" },
  { code: "6600", name: "Bank and payment fees", type: "expense" },
  { code: "6700", name: "Interest", type: "expense" },
]);

/** The account a period close carries earnings into, unless told otherwise. */
export const RETAINED_EARNINGS = "3900";

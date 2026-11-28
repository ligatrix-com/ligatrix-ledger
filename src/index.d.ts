export type AccountType = "asset" | "liability" | "equity" | "revenue" | "expense";
export type EntryKind = "standard" | "closing";

export interface AccountDefinition {
  code: string;
  name: string;
  type: AccountType;
  parent?: string | null;
  contra?: boolean;
}

export interface Account extends Required<AccountDefinition> {
  normal: "debit" | "credit";
}

export interface LineInput {
  account: string;
  /** Integer minor units, or a decimal string such as "1,234.50". */
  debit?: number | string;
  credit?: number | string;
  memo?: string;
}

export interface EntryInput {
  date: string;
  memo: string;
  ref?: string;
  externalId?: string;
  /** The id of the entry this one reverses; its lines must mirror that entry's. */
  reverses?: number;
  lines: LineInput[];
}

/** One entry in the journal import format: schemas/journal-entry.schema.json. */
export interface JournalEntry {
  externalId: string;
  date: string;
  currency: string;
  memo: string;
  ref?: string;
  /** The externalId of the entry this one reverses. */
  reverses?: string;
  lines: ({ account: string; debit: number; memo?: string } | { account: string; credit: number; memo?: string })[];
}

export interface Line {
  readonly account: string;
  readonly debit: number;
  readonly credit: number;
  readonly memo?: string;
}

export interface Entry {
  readonly id: number;
  readonly date: string;
  readonly memo: string;
  readonly ref: string | null;
  readonly externalId: string | null;
  readonly reverses: number | null;
  readonly kind: EntryKind;
  readonly lines: readonly Line[];
  readonly hash: string;
}

export interface Balance extends Account {
  debits: number;
  credits: number;
  balance: number;
}

export interface CloseResult {
  from: string | null;
  through: string;
  netIncome: number;
  entry: Entry | null;
  head: string;
}

export interface BooksFile {
  format: "ligatrix-ledger/1";
  name?: string;
  currency: string;
  lockedThrough: string | null;
  accounts: AccountDefinition[];
  entries: (Omit<EntryInput, "lines"> & { id: number; kind?: "closing"; hash: string; lines: { account: string; debit?: number; credit?: number; memo?: string }[] })[];
  /** HMAC-SHA256 of the rest of the file, written by the command when LEDGER_KEY is set. */
  signature?: string;
}

export interface SchemaError {
  path: string;
  message: string;
}

export class LedgerError extends Error {
  problems: string[];
}

export class Ledger {
  constructor(options?: { currency?: string; name?: string | null; accounts?: AccountDefinition[]; entries?: EntryInput[]; lockedThrough?: string | null });
  readonly currency: string;
  name: string | null;
  readonly accounts: Account[];
  readonly entries: Entry[];
  readonly lockedThrough: string | null;
  readonly lastClose: string | null;
  /** SHA-256 of the last entry, or 64 zeros for empty books. */
  readonly head: string;
  addAccount(definition: AccountDefinition): Account;
  account(code: string): Account;
  entry(id: number): Entry;
  byExternalId(externalId: string): Entry | null;
  /** The entry whose hash is `hash`, given whole or as its first 12 or more hex characters, or null. */
  entryByHash(hash: string): Entry | null;
  validate(entry: EntryInput): string[];
  post(entry: EntryInput): Entry;
  reverse(id: number, date: string, memo?: string, options?: { externalId?: string }): Entry;
  lockThrough(date: string): void;
  close(through: string, options?: { retainedEarnings?: string; memo?: string }): CloseResult;
  balances(range?: { from?: string | null; to?: string | null; excludeClosing?: boolean }): Balance[];
  accountHistory(code: string): { id: number; date: string; memo: string; debit: number; credit: number; balance: number }[];
  importEntries(entries: (JournalEntry | EntryInput)[], options?: { validateShape?: ((entry: unknown) => SchemaError[]) | null }): { posted: Entry[]; skipped: Entry[] };
  toJSON(): BooksFile;
  static fromJSON(data: unknown): Ledger;
}

export interface ReportRow { code: string | null; name: string; amount: number }

export interface TrialBalance {
  name: string | null; asOf: string | null; beforeClosing: boolean; currency: string; balanced: boolean;
  totalDebits: number; totalCredits: number;
  rows: { code: string; name: string; type: AccountType; debit: number; credit: number }[];
}
export interface IncomeStatement {
  name: string | null; from: string | null; to: string | null; currency: string; revenue: ReportRow[]; expenses: ReportRow[];
  totalRevenue: number; totalExpenses: number; netIncome: number;
}
export interface BalanceSheet {
  name: string | null; asOf: string; periodStart: string; currency: string; assets: ReportRow[]; liabilities: ReportRow[]; equity: ReportRow[];
  totalAssets: number; totalLiabilities: number; totalEquity: number; balanced: boolean;
}
export interface TieOut {
  name: string | null; from: string; to: string; currency: string; netIncome: number; ok: boolean;
  checks: { name: string; left: number; right: number; ok: boolean }[];
}

export function trialBalance(ledger: Ledger, options?: { asOf?: string | null; beforeClosing?: boolean }): TrialBalance;
export function incomeStatement(ledger: Ledger, options?: { from?: string | null; to?: string | null }): IncomeStatement;
export function balanceSheet(ledger: Ledger, options: { asOf: string; periodStart?: string | null }): BalanceSheet;
export function tieOut(ledger: Ledger, options: { from: string; to: string }): TieOut;

export const FORMAT: "ligatrix-ledger/1";
export const GENESIS: string;
export function entryHash(previous: string, entry: Omit<Entry, "hash">): string;
export const ACCOUNT_TYPES: Readonly<Record<AccountType, { normal: "debit" | "credit"; statement: "balance-sheet" | "income-statement" }>>;
export const STARTER_CHART: readonly AccountDefinition[];
export const RETAINED_EARNINGS: string;
export function defineAccount(definition: AccountDefinition): Account;
export function normalBalance(account: Account, debits: number, credits: number): number;
export function toMinor(value: number | string, currency?: string): number;
export function fromMinor(minor: number, currency?: string): string;
export function formatAmount(minor: number, currency?: string, options?: { accounting?: boolean }): string;
export function decimalsFor(currency: string): number;
export function addMinor(a: number, b: number): number;
export const KEY_VARIABLE: "LEDGER_KEY";
export const MIN_KEY_LENGTH: number;
/** HMAC-SHA256, as hex, of a books file in the shape `toJSON` writes (any `signature` field left out). */
export function booksSignature(books: BooksFile, key: string): string;
/** True when `signature` is the keyed hash of `books` under `key`. */
export function signatureMatches(books: BooksFile, signature: unknown, key: string): boolean;
export const COLUMNS: string[];
export function parseCsv(text: string): string[][];
export function journalToCsv(ledger: Ledger): string;
export function entriesFromCsv(text: string, currency?: string): EntryInput[];
export function formatTrialBalance(report: TrialBalance): string;
export function formatIncomeStatement(report: IncomeStatement): string;
export function formatBalanceSheet(report: BalanceSheet): string;
export function formatTieOut(report: TieOut): string;
export const journalEntrySchema: Record<string, unknown>;
export function validate(schema: Record<string, unknown>, value: unknown): SchemaError[];
export function validateJournalEntry(entry: unknown): SchemaError[];
export function parseEntries(text: string): unknown[];
export function unsupportedKeywords(schema: Record<string, unknown>): string[];
export function isRealDate(text: unknown): boolean;
export function dayBefore(date: string): string;
export function dayAfter(date: string): string;

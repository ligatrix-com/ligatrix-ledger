// ledger <command> <books.json> [options]: keep a books file and print its reports.

import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { Ledger } from "./ledger.mjs";
import { STARTER_CHART, LedgerError } from "./accounts.mjs";
import { trialBalance, incomeStatement, balanceSheet, tieOut } from "./reports.mjs";
import { formatTrialBalance, formatIncomeStatement, formatBalanceSheet, formatTieOut } from "./format.mjs";
import { journalToCsv, entriesFromCsv } from "./csv.mjs";
import { parseEntries, validateJournalEntry } from "./schema.mjs";
import { formatAmount } from "./money.mjs";
import { isRealDate } from "./dates.mjs";
import { booksSignature, signatureMatches, KEY_VARIABLE, MIN_KEY_LENGTH } from "./signature.mjs";

export const VERSION = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;

export const HELP = `Usage: ledger <command> <books.json> [options]

Commands:
  init <books.json>                   write new books with the starter chart of accounts
  import <books.json> <entries>       post entries in the journal import format (JSON lines or a JSON array)
  import-csv <books.json> <file.csv>  post entries from a CSV journal
  reverse <books.json> <entry id>     post the mirror of an entry (needs --date)
  close <books.json>                  close the period into retained earnings and lock it (needs --through)
  lock <books.json>                   lock the books without closing (needs --through)
  check <books.json>                  load the books, recheck every entry and its hash; exit 1 on any problem
  sign <books.json>                   add the keyed hash to books written before LEDGER_KEY was set
  trial-balance <books.json>          debit and credit totals per account
  income-statement <books.json>       revenue, expenses and net income
  balance-sheet <books.json>          assets, liabilities and equity (needs --as-of)
  tie-out <books.json>                check that the reports agree for a period (needs --from and --to)
  export-csv <books.json>             print the journal as CSV

Options:
  --name TEXT             init: the name printed on every report
  --currency CODE         init: ISO 4217 code (default USD)
  --date YYYY-MM-DD       reverse: the date of the reversing entry
  --memo TEXT             reverse: the memo of the reversing entry
  --through YYYY-MM-DD    close, lock: the last day of the period
  --retained-earnings ID  close: the equity account earnings go to (default 3900)
  --as-of YYYY-MM-DD      report up to and including this date
  --from YYYY-MM-DD       period start
  --to YYYY-MM-DD         period end
  --period-start DATE     balance sheet: where current-period earnings begin (default 1 January)
  --before-closing        trial balance: leave closing entries out
  --expect HEAD           check, sign: the head kept outside the books (at a close, in the close papers);
                          exit 1 unless an entry in the chain still has it (12 to 64 hex characters)
  --json                  print the result as JSON
  --version               print the version
  --help                  show this help

Environment:
  LEDGER_KEY              a secret of 16 characters or more: every write stores a keyed hash (HMAC-SHA256)
                          of the books, and every load refuses books whose keyed hash is missing or wrong

Exit codes: 0 success, 1 the books or the input have problems, 2 wrong usage.
`;

class UsageError extends Error {}

const FLAGS = new Set(["json", "beforeClosing", "help", "version"]);
const VALUES = new Set(["name", "currency", "date", "memo", "through", "retainedEarnings", "asOf", "from", "to", "periodStart", "expect"]);
const COMMANDS = new Set(["init", "import", "import-csv", "reverse", "close", "lock", "check", "sign", "trial-balance", "income-statement", "balance-sheet", "tie-out", "export-csv"]);

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "-h") args.help = true;
    else if (arg.startsWith("--")) {
      const key = arg.slice(2).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
      if (FLAGS.has(key)) args[key] = true;
      else if (VALUES.has(key)) {
        const value = argv[i + 1];
        if (value === undefined || value.startsWith("--")) throw new UsageError(`${arg} needs a value`);
        args[key] = value;
        i += 1;
      } else throw new UsageError(`unknown option ${arg}`);
    } else args._.push(arg);
  }
  return args;
}

function date(args, key, flag) {
  const value = args[key];
  if (value === undefined) throw new UsageError(`needs ${flag} YYYY-MM-DD`);
  if (!isRealDate(value)) throw new LedgerError(`${flag} "${value}" is not a real date as YYYY-MM-DD`);
  return value;
}

/**
 * Read the books and recheck the chain. With a key, also recheck the keyed hash: books without one,
 * or with one that does not match, are refused. Without a key, books that carry one are not written.
 */
function load(file, label, key, { writing = false, verifyKey = true } = {}) {
  let data;
  try {
    data = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new LedgerError(`cannot read ${file}: ${error.message}`);
  }
  const ledger = Ledger.fromJSON(data);
  const signed = data.signature !== undefined;
  if (key && verifyKey) {
    if (!signed) throw new LedgerError(`${label} has no keyed hash, but ${KEY_VARIABLE} is set: it was written without the key (ledger sign adds one)`);
    if (!signatureMatches(ledger.toJSON(), data.signature, key)) {
      throw new LedgerError(`${label}: the keyed hash does not match: the books were changed by something that does not hold ${KEY_VARIABLE}`);
    }
  } else if (!key && writing && signed) {
    throw new LedgerError(`${label} carries a keyed hash: set ${KEY_VARIABLE} to change these books`);
  }
  return { ledger, signed };
}

/** The books as written: with a key, the keyed hash goes in the same object. */
function serialize(ledger, key) {
  const books = ledger.toJSON();
  if (key) books.signature = booksSignature(books, key);
  return `${JSON.stringify(books, null, 2)}\n`;
}

/** Write to a temporary file and rename it over the books, so a crash never leaves half a file. */
function save(file, ledger, key) {
  const temp = `${file}.${process.pid}.tmp`;
  writeFileSync(temp, serialize(ledger, key));
  renameSync(temp, file);
}

const short = (hash) => hash.slice(0, 12);
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** Where the head kept outside the books sits in the chain; refuses when no entry has it. */
function findExpected(ledger, expect, label) {
  if (/^0+$/.test(expect) && expect.length >= 12 && expect.length <= 64) return { head: expect, entry: 0, after: ledger.entries.length };
  const entry = ledger.entryByHash(expect);
  if (!entry) {
    throw new LedgerError(`${label}: the head kept outside the books (${short(expect)}) is not in the chain: the books were rewritten from an entry at or before it, or cut back past it`);
  }
  return { head: entry.hash, entry: entry.id, after: ledger.entries.length - entry.id };
}

/**
 * Run one command. Returns the exit code instead of exiting, so tests and scripts can call it.
 * @param {string[]} argv
 * @param {{ stdout?: { write(s: string): unknown }, stderr?: { write(s: string): unknown }, cwd?: string, env?: Record<string, string | undefined> }} [io]
 */
export function run(argv, { stdout = process.stdout, stderr = process.stderr, cwd = process.cwd(), env = process.env } = {}) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (error) {
    stderr.write(`${error.message}\n`);
    return 2;
  }
  if (args.version) {
    stdout.write(`${VERSION}\n`);
    return 0;
  }
  const [command, fileArg, extra] = args._;
  if (args.help || !command) {
    stdout.write(HELP);
    return command || args.help ? 0 : 2;
  }
  const out = (report, text) => stdout.write(args.json ? `${JSON.stringify(report, null, 2)}\n` : text);
  try {
    if (!COMMANDS.has(command)) throw new UsageError(`unknown command "${command}" (see --help)`);
    if (!fileArg) throw new UsageError(`${command} needs a books file`);
    const key = env[KEY_VARIABLE] || null;
    if (key && key.length < MIN_KEY_LENGTH) throw new UsageError(`${KEY_VARIABLE} must be at least ${MIN_KEY_LENGTH} characters`);
    if (args.expect !== undefined && command !== "check" && command !== "sign") throw new UsageError("--expect goes with check or sign");
    if (args.expect !== undefined && !/^[0-9a-fA-F]{12,64}$/.test(args.expect)) throw new UsageError(`--expect "${args.expect}" is not a head: give 12 to 64 hex characters`);
    const file = resolve(cwd, fileArg);
    const read = (writing = false) => load(file, fileArg, key, { writing }).ledger;
    switch (command) {
      case "init": {
        const ledger = new Ledger({ currency: args.currency ?? "USD", name: args.name ?? null, accounts: STARTER_CHART });
        writeFileSync(file, serialize(ledger, key), { flag: "wx" });
        stdout.write(`wrote ${fileArg} with ${ledger.accounts.length} accounts\n`);
        return 0;
      }
      case "import":
      case "import-csv": {
        if (!extra) throw new UsageError(`${command} needs a file of entries after the books file`);
        const ledger = read(true);
        const text = readFileSync(resolve(cwd, extra), "utf8");
        let result;
        if (command === "import") {
          let entries;
          try {
            entries = parseEntries(text);
          } catch (error) {
            throw new LedgerError(`${extra}: ${error.message}`);
          }
          result = ledger.importEntries(entries, { validateShape: validateJournalEntry });
        } else {
          result = ledger.importEntries(entriesFromCsv(text, ledger.currency));
        }
        if (result.posted.length) save(file, ledger, key);
        const report = { posted: result.posted.length, skipped: result.skipped.length, entries: ledger.entries.length, head: ledger.head };
        out(report, `posted ${count(report.posted, "entry", "entries")}, skipped ${report.skipped} already posted; ${fileArg} holds ${count(report.entries, "entry", "entries")} (head ${short(report.head)})\n`);
        return 0;
      }
      case "reverse": {
        const id = Number(extra);
        if (!Number.isInteger(id)) throw new UsageError("reverse needs an entry id after the books file");
        const ledger = read(true);
        const entry = ledger.reverse(id, date(args, "date", "--date"), args.memo);
        save(file, ledger, key);
        out(entry, `posted entry ${entry.id} on ${entry.date}, reversing entry ${id}\n`);
        return 0;
      }
      case "close": {
        const ledger = read(true);
        const result = ledger.close(date(args, "through", "--through"), args.retainedEarnings ? { retainedEarnings: args.retainedEarnings } : {});
        save(file, ledger, key);
        const net = formatAmount(result.netIncome, ledger.currency, { accounting: true });
        const what = result.entry ? `closing entry ${result.entry.id} carried net income ${net} to retained earnings` : "nothing to carry";
        out({ ...result, entry: result.entry?.id ?? null }, `closed the books through ${result.through}: ${what}; locked through ${ledger.lockedThrough} (head ${short(result.head)})\n`);
        return 0;
      }
      case "lock": {
        const ledger = read(true);
        ledger.lockThrough(date(args, "through", "--through"));
        save(file, ledger, key);
        stdout.write(`locked ${fileArg} through ${ledger.lockedThrough}\n`);
        return 0;
      }
      case "check": {
        const { ledger, signed } = load(file, fileArg, key);
        const expected = args.expect !== undefined ? findExpected(ledger, args.expect.toLowerCase(), fileArg) : null;
        const report = trialBalance(ledger);
        const keyed = key ? "verified" : signed ? "not checked" : "none";
        const result = { accounts: ledger.accounts.length, entries: ledger.entries.length, balanced: report.balanced, lockedThrough: ledger.lockedThrough, head: ledger.head, keyedHash: keyed, ...(expected ? { expected } : {}) };
        const lock = ledger.lockedThrough ? `, locked through ${ledger.lockedThrough}` : "";
        const sig = key ? ", the keyed hash matches" : signed ? `, keyed hash not checked (${KEY_VARIABLE} is not set)` : "";
        const where = !expected ? "" : expected.after === 0
          ? `; the head kept outside the books is the head now${expected.entry ? ` (entry ${expected.entry})` : ""}`
          : `; the head kept outside the books is entry ${expected.entry}, with ${count(expected.after, "entry", "entries")} posted after it`;
        out(result, `${fileArg}: ${result.accounts} accounts, ${count(result.entries, "entry", "entries")}, every hash matches, ${report.balanced ? "balanced" : "NOT balanced"}${lock}${sig} (head ${short(ledger.head)})${where}\n`);
        return report.balanced ? 0 : 1;
      }
      case "sign": {
        if (!key) throw new UsageError(`sign needs ${KEY_VARIABLE} set to the books' key`);
        const { ledger, signed } = load(file, fileArg, key, { verifyKey: false });
        if (signed) {
          load(file, fileArg, key);
          stdout.write(`${fileArg} already carries a keyed hash that matches (head ${short(ledger.head)})\n`);
          return 0;
        }
        if (args.expect !== undefined) findExpected(ledger, args.expect.toLowerCase(), fileArg);
        save(file, ledger, key);
        stdout.write(`added a keyed hash to ${fileArg} (head ${short(ledger.head)})${args.expect !== undefined ? ", after finding the head kept outside the books" : ""}\n`);
        return 0;
      }
      case "trial-balance": {
        const report = trialBalance(read(), { asOf: args.asOf ?? null, beforeClosing: Boolean(args.beforeClosing) });
        out(report, formatTrialBalance(report));
        return report.balanced ? 0 : 1;
      }
      case "income-statement": {
        const report = incomeStatement(read(), { from: args.from ?? null, to: args.to ?? args.asOf ?? null });
        out(report, formatIncomeStatement(report));
        return 0;
      }
      case "balance-sheet": {
        const report = balanceSheet(read(), { asOf: date(args, "asOf", "--as-of"), periodStart: args.periodStart ?? null });
        out(report, formatBalanceSheet(report));
        return report.balanced ? 0 : 1;
      }
      case "tie-out": {
        const report = tieOut(read(), { from: date(args, "from", "--from"), to: date(args, "to", "--to") });
        out(report, formatTieOut(report));
        return report.ok ? 0 : 1;
      }
      case "export-csv":
        stdout.write(journalToCsv(read()));
        return 0;
      default:
        throw new UsageError(`unknown command "${command}" (see --help)`);
    }
  } catch (error) {
    if (error instanceof UsageError) {
      stderr.write(COMMANDS.has(command) ? `${command}: ${error.message}\n` : `${error.message}\n`);
      return 2;
    }
    if (error.code === "EEXIST") {
      stderr.write(`${fileArg} already exists\n`);
      return 1;
    }
    if (!(error instanceof LedgerError) && error.code !== "ENOENT") throw error;
    stderr.write(`${error.message}\n`);
    if (error.problems && error.problems.length > 1) for (const problem of error.problems) stderr.write(`  ${problem}\n`);
    return 1;
  }
}

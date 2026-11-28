import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Ledger, journalToCsv, entriesFromCsv, parseCsv, STARTER_CHART } from "../src/index.mjs";
import { run, VERSION } from "../src/cli.mjs";

const BIN = fileURLToPath(new URL("../bin/ledger.mjs", import.meta.url));

function capture(argv, cwd) {
  let out = "";
  let err = "";
  const code = run(argv, { cwd, env: {}, stdout: { write: (s) => { out += s; } }, stderr: { write: (s) => { err += s; } } });
  return { code, out, err };
}

function books() {
  const dir = mkdtempSync(join(tmpdir(), "ledger-cli-"));
  assert.equal(capture(["init", "books.json", "--name", "Corvane Supply Co. (demo data)"], dir).code, 0);
  const lines = [
    { externalId: "invoicing:INV-1", date: "2025-03-03", currency: "USD", memo: "Invoice INV-1", ref: "INV-1", lines: [{ account: "1100", debit: 108250 }, { account: "4000", credit: 100000 }, { account: "2100", credit: 8250 }] },
    { externalId: "invoicing:PAY-1", date: "2025-03-20", currency: "USD", memo: "Payment for INV-1", lines: [{ account: "1000", debit: 108250 }, { account: "1100", credit: 108250 }] },
    { externalId: "purchasing:BILL-1", date: "2025-04-02", currency: "USD", memo: "Rent for April", lines: [{ account: "6100", debit: 40000 }, { account: "1000", credit: 40000 }] },
  ];
  writeFileSync(join(dir, "entries.jsonl"), `${lines.map((l) => JSON.stringify(l)).join("\n")}\n`);
  return dir;
}

test("CSV parsing handles quotes, commas and CRLF", () => {
  assert.deepEqual(parseCsv('a,b\r\n"x, y","say ""hi"""\n'), [["a", "b"], ["x, y", 'say "hi"']]);
  assert.throws(() => parseCsv('a,"open'), /quoted field/);
});

test("the journal survives a CSV round trip, and closing rows are not imported", () => {
  const ledger = new Ledger({ accounts: STARTER_CHART });
  ledger.post({ date: "2025-01-02", memo: "Owner invests, \"seed\" money", lines: [{ account: "1000", debit: "40,000.00" }, { account: "3000", credit: "40000" }] });
  ledger.post({ date: "2025-02-01", memo: "Sale", externalId: "pos:S-1", lines: [{ account: "1000", debit: 1999 }, { account: "4000", credit: 1999 }] });
  const copy = new Ledger({ accounts: STARTER_CHART });
  copy.importEntries(entriesFromCsv(journalToCsv(ledger)));
  assert.equal(copy.head, ledger.head);
  ledger.close("2025-12-31");
  assert.throws(() => entriesFromCsv(journalToCsv(ledger)), /closing entries are made by the ledger/);
  assert.throws(() => entriesFromCsv("entry,date\n1,2025-01-01\n"), /header is missing: memo, account, debit, credit/);
  assert.throws(() => entriesFromCsv("entry,date,memo,account,debit,credit\n1,2025-01-01,x,1000,1.234,\n"), /CSV row 2: .*more than 2 decimals/);
});

test("init, import, check, close and the reports from the command line", () => {
  const dir = books();
  assert.equal(capture(["init", "books.json"], dir).code, 1, "init never overwrites");
  const imported = capture(["import", "books.json", "entries.jsonl"], dir);
  assert.equal(imported.code, 0, imported.err);
  assert.match(imported.out, /posted 3 entries, skipped 0 already posted; books.json holds 3 entries \(head [0-9a-f]{12}\)/);
  assert.match(capture(["import", "books.json", "entries.jsonl"], dir).out, /posted 0 entries, skipped 3/);
  assert.match(capture(["check", "books.json"], dir).out, /3 entries, every hash matches, balanced/);
  assert.match(capture(["income-statement", "books.json", "--from", "2025-01-01", "--to", "2025-12-31"], dir).out, /Net income\s+600\.00/);
  const closed = capture(["close", "books.json", "--through", "2025-12-31"], dir);
  assert.match(closed.out, /closing entry 4 carried net income 600\.00 to retained earnings; locked through 2025-12-31/);
  const tie = capture(["tie-out", "books.json", "--from", "2025-01-01", "--to", "2025-12-31"], dir);
  assert.equal(tie.code, 0);
  assert.match(tie.out, /All 5 checks tie\./);
  const sheet = capture(["balance-sheet", "books.json", "--as-of", "2025-12-31", "--json"], dir);
  assert.equal(JSON.parse(sheet.out).balanced, true);
  assert.match(capture(["trial-balance", "books.json", "--before-closing"], dir).out, /Trial balance before closing/);
  assert.match(capture(["export-csv", "books.json"], dir).out, /^entry,date,memo,ref,externalId,kind,account,debit,credit\n/);
});

test("reverse and lock change the books; a refused import changes nothing", () => {
  const dir = books();
  capture(["import", "books.json", "entries.jsonl"], dir);
  const reversed = capture(["reverse", "books.json", "3", "--date", "2025-04-03", "--memo", "Rent entered in the wrong month"], dir);
  assert.equal(reversed.code, 0, reversed.err);
  assert.match(reversed.out, /posted entry 4 on 2025-04-03, reversing entry 3/);
  assert.equal(capture(["lock", "books.json", "--through", "2025-04-30"], dir).code, 0);
  const before = readFileSync(join(dir, "books.json"), "utf8");
  writeFileSync(join(dir, "late.jsonl"), `${JSON.stringify({ externalId: "purchasing:BILL-2", date: "2025-04-15", currency: "USD", memo: "Late bill", lines: [{ account: "6100", debit: 1 }, { account: "2000", credit: 1 }] })}\n`);
  const late = capture(["import", "books.json", "late.jsonl"], dir);
  assert.equal(late.code, 1);
  assert.equal(late.err, "import refused: entry 1 (purchasing:BILL-2): 2025-04-15 falls in a closed period (books locked through 2025-04-30)\n");
  assert.equal(readFileSync(join(dir, "books.json"), "utf8"), before);
});

test("a hand-edited books file fails check", () => {
  const dir = books();
  capture(["import", "books.json", "entries.jsonl"], dir);
  const file = join(dir, "books.json");
  const data = JSON.parse(readFileSync(file, "utf8"));
  data.entries[2].lines[0].debit = 4000;
  data.entries[2].lines[1].credit = 4000;
  writeFileSync(file, JSON.stringify(data));
  const result = capture(["check", "books.json"], dir);
  assert.equal(result.code, 1);
  assert.match(result.err, /entry 3 does not match its hash/);
});

test("usage errors exit 2 and problems exit 1", () => {
  const dir = books();
  assert.match(capture([], dir).out, /Usage: ledger/);
  assert.equal(capture([], dir).code, 2);
  assert.equal(capture(["--help"], dir).code, 0);
  assert.equal(capture(["--version"], dir).out, `${VERSION}\n`);
  assert.equal(capture(["nope", "books.json"], dir).code, 2);
  assert.equal(capture(["nope"], dir).err, 'unknown command "nope" (see --help)\n');
  assert.equal(capture(["check"], dir).code, 2);
  assert.equal(capture(["check", "books.json", "--colour"], dir).code, 2);
  assert.match(capture(["balance-sheet", "books.json"], dir).err, /needs --as-of/);
  assert.match(capture(["close", "books.json", "--through", "2025-13-01"], dir).err, /not a real date/);
  assert.equal(capture(["check", "missing.json"], dir).code, 1);
  assert.equal(capture(["reverse", "books.json", "99", "--date", "2025-05-01"], dir).code, 1);
});

test("a CSV amount written with a decimal comma is refused, not posted at a hundred times its value", () => {
  const dir = books();
  const header = "entry,date,memo,ref,externalId,kind,account,debit,credit\n";
  for (const amount of ["12,50", "1,2,3", ",5", "1,23.00"]) {
    writeFileSync(join(dir, "comma.csv"), `${header}1,2025-05-02,Freight for May,,purchasing:SUP-1,,6400,"${amount}",\n1,2025-05-02,Freight for May,,purchasing:SUP-1,,1000,,"${amount}"\n`);
    const before = readFileSync(join(dir, "books.json"), "utf8");
    const result = capture(["import-csv", "books.json", "comma.csv"], dir);
    assert.equal(result.code, 1, amount);
    assert.equal(result.err, `CSV row 2: not an amount: "${amount}" (a comma may only separate thousands, in groups of three digits as in 1,234.50; a decimal takes a point, as in 12.50)\n`);
    assert.equal(readFileSync(join(dir, "books.json"), "utf8"), before);
  }
  writeFileSync(join(dir, "grouped.csv"), `${header}1,2025-05-02,Freight for June,,purchasing:SUP-2,,6400,"1,250.00",\n1,2025-05-02,Freight for June,,purchasing:SUP-2,,1000,,1250.00\n`);
  const posted = capture(["import-csv", "books.json", "grouped.csv"], dir);
  assert.equal(posted.code, 0, posted.err);
  assert.match(posted.out, /^posted 1 entry, skipped 0 already posted; books.json holds 1 entry \(head/);
  const expense = JSON.parse(readFileSync(join(dir, "books.json"), "utf8")).entries.at(-1).lines.find((line) => line.account === "6400");
  assert.equal(expense.debit, 125000);
});

test("the installed command runs as a real process", () => {
  const dir = books();
  const out = execFileSync(process.execPath, [BIN, "import", "books.json", "entries.jsonl"], { cwd: dir, encoding: "utf8" });
  assert.match(out, /posted 3 entries/);
  const refused = spawnSync(process.execPath, [BIN, "balance-sheet", "books.json"], { cwd: dir, encoding: "utf8" });
  assert.equal(refused.status, 2);
  assert.equal(execFileSync(process.execPath, [BIN, "--version"], { encoding: "utf8" }).trim(), JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version);
});

test("a CSV amount of 0,123 is refused, not posted as 123.00", () => {
  const dir = books();
  const header = "entry,date,memo,ref,externalId,kind,account,debit,credit\n";
  writeFileSync(join(dir, "zero.csv"), `${header}1,2025-05-02,Freight,,purchasing:SUP-9,,6400,"0,123",\n1,2025-05-02,Freight,,purchasing:SUP-9,,1000,,"0,123"\n`);
  const before = readFileSync(join(dir, "books.json"), "utf8");
  const result = capture(["import-csv", "books.json", "zero.csv"], dir);
  assert.equal(result.code, 1);
  assert.match(result.err, /^CSV row 2: not an amount: "0,123"/);
  assert.equal(readFileSync(join(dir, "books.json"), "utf8"), before);
});

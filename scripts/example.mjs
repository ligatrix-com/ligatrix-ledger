// Corvane Supply Co.'s 2025 books (demo data), end to end:
// import the year from the systems that post to it, show that a second import
// changes nothing and an unbalanced entry is refused, reverse a bill keyed twice,
// close the year, refuse a late post, a hand edit and a rewrite with every hash
// recomputed, then print the reports and the tie-out.
//
// Runs in a temporary folder and exits 1 if any step does not do what it
// should, so CI runs it on every push.

import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { run } from "../src/cli.mjs";
import { entryHash } from "../src/ledger.mjs";

const example = fileURLToPath(new URL("../examples/corvane-2025", import.meta.url));
const work = mkdtempSync(join(tmpdir(), "ledger-example-"));
const out = { write: (text) => process.stdout.write(text) };
const io = { cwd: work, stdout: out, stderr: out, env: {} };
const shown = (arg) => (/[\s"']/.test(arg) ? `"${arg}"` : arg);
const note = (text) => process.stdout.write(`\n# ${text}\n`);

function step(args, expected) {
  process.stdout.write(`\n$ ledger ${args.map(shown).join(" ")}\n`);
  const code = run(args, io);
  if (code !== expected) throw new Error(`"ledger ${args.join(" ")}" exited ${code}, expected ${expected}`);
}

const books = () => JSON.parse(readFileSync(join(work, "books.json"), "utf8"));
const jsonl = (...entries) => `${entries.map((entry) => JSON.stringify(entry)).join("\n")}\n`;

try {
  cpSync(example, join(work, "corvane-2025"), { recursive: true });
  step(["init", "books.json", "--name", "Corvane Supply Co. (demo data)"], 0);
  for (const source of ["opening", "purchasing", "invoicing", "payroll", "adjustments"]) {
    step(["import", "books.json", `corvane-2025/${source}.jsonl`], 0);
  }

  note("Invoicing sends its file again. Every entry is already posted, so nothing changes.");
  step(["import", "books.json", "corvane-2025/invoicing.jsonl"], 0);

  note("An entry whose sides differ by one cent is refused, and nothing in its file is posted.");
  writeFileSync(join(work, "off-by-a-cent.jsonl"), jsonl({
    externalId: "purchasing:PO-2025-0099",
    date: "2025-12-29",
    currency: "USD",
    memo: "Stock received, supplier bill PO-2025-0099",
    lines: [{ account: "1200", debit: 250000 }, { account: "2000", credit: 249999 }],
  }));
  step(["import", "books.json", "off-by-a-cent.jsonl"], 1);

  note("The March supplier bill was keyed twice. The copy is reversed, never deleted.");
  const copy = books().entries.find((entry) => entry.externalId === "purchasing:PO-2025-0003-2");
  step(["reverse", "books.json", String(copy.id), "--date", "2025-03-06", "--memo", "Supplier bill PO-2025-0003 keyed twice"], 0);

  step(["close", "books.json", "--through", "2025-12-31"], 0);
  const kept = books().entries.at(-1).hash;

  note("A bill dated in the closed year is refused.");
  writeFileSync(join(work, "late-bill.jsonl"), jsonl({
    externalId: "purchasing:FREIGHT-2025-12-B",
    date: "2025-12-30",
    currency: "USD",
    memo: "Freight bill that arrived after the close",
    lines: [{ account: "6400", debit: 41000 }, { account: "1000", credit: 41000 }],
  }));
  step(["import", "books.json", "late-bill.jsonl"], 1);

  note("A copy of the books with one amount edited by hand fails the check.");
  const edited = books();
  const rent = edited.entries.find((entry) => entry.externalId === "purchasing:RENT-2025-06");
  rent.lines[0].debit = 45000;
  rent.lines[1].credit = 45000;
  writeFileSync(join(work, "edited.json"), JSON.stringify(edited));
  step(["check", "edited.json"], 1);

  note("The same edit with every later hash recomputed passes the chain alone. The head kept at the close does not match.");
  const rewritten = books();
  const june = rewritten.entries.find((entry) => entry.externalId === "purchasing:RENT-2025-06");
  june.lines[0].debit = 45000;
  june.lines[1].credit = 45000;
  let previous = rewritten.entries[june.id - 2].hash;
  for (const entry of rewritten.entries.slice(june.id - 1)) {
    entry.hash = entryHash(previous, {
      ...entry,
      ref: entry.ref ?? null,
      externalId: entry.externalId ?? null,
      reverses: entry.reverses ?? null,
      kind: entry.kind ?? "standard",
      lines: entry.lines.map((line) => ({ account: line.account, debit: line.debit ?? 0, credit: line.credit ?? 0, memo: line.memo ?? null })),
    });
    previous = entry.hash;
  }
  writeFileSync(join(work, "rewritten.json"), JSON.stringify(rewritten));
  step(["check", "rewritten.json"], 0);
  step(["check", "rewritten.json", "--expect", kept.slice(0, 12)], 1);
  step(["check", "books.json", "--expect", kept.slice(0, 12)], 0);

  step(["income-statement", "books.json", "--from", "2025-01-01", "--to", "2025-12-31"], 0);
  step(["balance-sheet", "books.json", "--as-of", "2025-12-31"], 0);
  step(["tie-out", "books.json", "--from", "2025-01-01", "--to", "2025-12-31"], 0);

  process.stdout.write("\nEvery step did what it should.\n");
} catch (error) {
  process.stderr.write(`\nexample failed: ${error.message}\n`);
  process.exitCode = 1;
} finally {
  rmSync(work, { recursive: true, force: true });
}

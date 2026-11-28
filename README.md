# ligatrix-ledger

Double-entry ledger: exact to the cent, append-only, with period close and reports that tie.

![CI](https://github.com/ligatrix-com/ligatrix-ledger/actions/workflows/ci.yml/badge.svg)

![What the ledger keeps true, and a year of books closed and tied](docs/ledger.svg)

## Why

Every company's numbers end in a ledger. Invoices, supplier bills, payroll and bank fees all become journal entries, and
the profit and loss, the balance sheet and the tax return are read from them. When the ledger is wrong, everything built
on it is wrong, and it is usually found at the worst time: at year end, in an audit, or in due diligence.

Three things go wrong most often. A total drifts by a cent because amounts were held as floating-point numbers. A posted
entry is quietly edited, and last quarter's figures no longer match the report that was sent. A closed month changes
because someone posted into it late. This ledger makes each of these impossible rather than unlikely:

- **Exact to the cent.** Every amount is an integer of minor units. Nothing is rounded, and every entry must balance to
  the cent before it is posted.
- **Append-only.** A posted entry is never edited or deleted; a mistake is reversed by its mirror image. Each entry
  carries a SHA-256 hash of the entry before it, so an edited file is caught on load and the entry named.
- **Period close.** Closing a year posts one entry that carries its profit into retained earnings, then locks it. Nothing
  can be posted into a closed period.
- **Reports that tie.** The trial balance, profit and loss and balance sheet are drawn from the same journal, and a
  tie-out of five checks proves they agree, printing both sides of each.

Other systems post into it through one published format, a JSON Schema, so an invoicing or payroll system can check its
own output before sending it, and sending the same file twice posts it once.

## Quick start

Node.js 20 or later; nothing to install.

```sh
git clone https://github.com/ligatrix-com/ligatrix-ledger.git && cd ligatrix-ledger
npm test
npm run example
```

`npm run example` posts a fictional distributor's year from five source files, imports one of them again to show that
nothing changes, refuses an entry that is off by one cent, reverses a bill keyed twice, closes the year, refuses a late
bill and a hand-edited copy of the books, then prints the reports and the tie-out. It exits 1 if any step does not do
what it should.

## Usage

### `ledger init <books.json> [--name "<Company>"] [--currency USD]`

Writes new books with the starter chart of 24 accounts. It never overwrites an existing file.

### `ledger import <books.json> <entries.jsonl | entries.json>`

Posts entries in the [journal import format](docs/journal-format.md), all or nothing:

```text
$ ledger import books.json corvane-2025/invoicing.jsonl
posted 48 entries, skipped 0 already posted; books.json holds 111 entries (head b511dfb9a619)

$ ledger import books.json corvane-2025/invoicing.jsonl
posted 0 entries, skipped 48 already posted; books.json holds 186 entries (head 7a4cb0fa6982)

$ ledger import books.json off-by-a-cent.jsonl
import refused: entry 1 (purchasing:PO-2025-0099): debits 250000 and credits 249999 (minor units) do not balance
```

`ledger import-csv` reads the same journal as a spreadsheet, and `ledger export-csv` writes it.

### `ledger reverse <books.json> <entry id> --date <date> [--memo "<why>"]`

Posts the mirror of an entry, linked to it. An entry is reversed at most once.

### `ledger close <books.json> --through <date>`

```text
$ ledger close books.json --through 2025-12-31
closed the books through 2025-12-31: closing entry 188 carried net income 101,674.64 to retained earnings; locked through 2025-12-31 (head 0de0046d0d13)
```

Keep the head it prints with the close papers: it stands for every entry up to the close. `ledger lock --through` locks
without closing.

### `ledger check <books.json>`

Loads the books, rechecks every hash and every rule, and exits 1 on any problem:

```text
$ ledger check edited.json
entry 29 does not match its hash: it was changed after it was posted, or an entry before it was removed
```

### Reports

```sh
ledger trial-balance books.json [--as-of 2025-12-31] [--before-closing]
ledger income-statement books.json --from 2025-01-01 --to 2025-12-31
ledger balance-sheet books.json --as-of 2025-12-31 [--period-start 2025-01-01]
ledger tie-out books.json --from 2025-01-01 --to 2025-12-31
```

Every command takes `--json`. `tie-out` exits 1 if any of its five checks fails.

### Exit codes

| Code | Meaning |
| --- | --- |
| `0` | Success |
| `1` | The books or the input have problems: an entry refused, a hash that does not match, a tie-out that fails |
| `2` | Wrong usage: unknown command or option, missing argument |

### From code

```js
import { readFileSync } from "node:fs";
import { Ledger, STARTER_CHART, parseEntries, validateJournalEntry, tieOut } from "@ligatrix/ledger";

const books = new Ledger({ accounts: STARTER_CHART, name: "Corvane Supply Co. (demo data)" });
books.post({
  date: "2025-03-03",
  memo: "Invoice INV-2025-0001",
  lines: [{ account: "1100", debit: 108250 }, { account: "4000", credit: 100000 }, { account: "2100", credit: 8250 }],
});
books.importEntries(parseEntries(readFileSync("invoicing.jsonl", "utf8")), { validateShape: validateJournalEntry });
books.close("2025-12-31");
console.log(tieOut(books, { from: "2025-01-01", to: "2025-12-31" }).ok); // true
```

`Ledger.fromJSON` and `toJSON` read and write the books file. Types are in `src/index.d.ts`.

## Configuration

There is nothing to configure beyond the books themselves:

| Setting | Where | Default |
| --- | --- | --- |
| Company name on every report | `ledger init --name` | none |
| Currency | `ledger init --currency` | `USD` |
| Chart of accounts | the books file, or `addAccount` | the starter chart of 24 accounts |
| Retained earnings account | `ledger close --retained-earnings` | `3900` |
| Where current earnings begin on the balance sheet | `--period-start` | 1 January of the report's year |
| Property test seed | `LEDGER_SEED` | a new random seed each run |

## The example

[`examples/corvane-2025/`](examples/corvane-2025/) is a year of books for Corvane Supply Co., a fictional distributor used
in this demo: 186 entries of demo data from five sources (opening, purchasing, invoicing, payroll and adjustments), with
sales tax, cost of goods sold, a bank loan with interest, depreciation, a credit note, a late fee, a written-off invoice
and a supplier bill keyed twice. The example closes the year with a net income of 101,674.64 and total assets of
369,414.15, and the tie-out passes all five checks.

## Design notes

- **Integers, never floats.** Amounts are integers of minor units from the moment they are read. Sums are checked
  against the exact integer range, so a total can fail loudly but never drift.
- **Corrections are entries.** A reversal is a new entry that mirrors the old one. The history keeps both, and every
  report from before the correction can still be reproduced.
- **A hash chain, checked before the rules.** Each entry's hash covers its content and the previous hash, so editing,
  inserting or reordering an entry breaks every hash after it. On load the hash is checked first, so a tampered entry is
  named as tampered, not as merely invalid. What a chain cannot show is a cut from the end; [the accounting
  rules](docs/accounting-rules.md#limits-stated-plainly) say how the printed head covers that.
- **The close is an entry.** Closing posts a real entry into retained earnings rather than hiding earnings in a report,
  and the lock is re-derived from the chain on load. The income statement leaves closing entries out, so a year's profit
  reads the same before and after the close.
- **One published format for everyone posting in.** The JSON Schema in `schemas/` is the file the ledger validates
  against, read at run time, with a small validator that refuses any keyword it does not implement. Other systems carry
  the same file, byte for byte.
- **Idempotent imports.** An `externalId` already posted with the same content is skipped; with different content it is
  refused. Retrying a send is always safe.
- **No dependencies.** The whole package is Node.js's standard library.

The rules are written out in [docs/accounting-rules.md](docs/accounting-rules.md), and the import format in
[docs/journal-format.md](docs/journal-format.md).

## Testing

```sh
npm test
npm run lint
```

53 tests on `node:test`. Unit tests cover amounts, accounts, posting, reversal, close, lock, the hash chain against edited,
removed, inserted, reordered and back-dated entries, the schema validator, CSV, every report against hand-checked figures, a
tie-out on broken books that fails exactly the checks it should, the command in-process and as a real process, and the
example's year-end figures. Property tests draw random books from a seeded generator and check, across hundreds of cases,
that every report ties, that a close leaves equity unchanged, that an import twice posts once, and that any edited entry
is caught. A failing property prints its seed; `LEDGER_SEED=<seed> npm test` replays it exactly. CI runs the lint, the
tests and `npm run example` on Node.js 20 and 22.

## Versioning and support

Releases follow [Semantic Versioning](https://semver.org). While the version is 0.x, a minor release may change the
command-line output or the programmatic API; every change is listed in the [changelog](CHANGELOG.md). The books file is
versioned on its own (`"format": "ligatrix-ledger/1"`), and the journal import schema only ever gains optional fields; a
change that would refuse an entry it accepts today gets a new schema file. The latest 0.1.x release is supported; report
security problems as described in [SECURITY.md](SECURITY.md).

## Licence

[MIT](LICENSE), Copyright (c) 2026 Ligatrix LLC.

---
Built and maintained by the [Ligatrix](https://ligatrix.com) team. We build systems like this for companies: [book a call](https://ligatrix.com/contact/sales).

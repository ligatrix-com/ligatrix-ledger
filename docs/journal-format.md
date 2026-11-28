# The journal import format

Other systems post to the ledger by writing journal entries in one shape and handing the file to `ledger import`. The
shape is published as a JSON Schema, [`schemas/journal-entry.schema.json`](../schemas/journal-entry.schema.json), and the
ledger validates every entry against that same file before it posts anything. A system that posts here, such as
invoicing, carries a byte-identical copy of the schema and can validate its own output before sending it.

## One entry

```json
{
  "externalId": "invoicing:INV-2025-0001",
  "date": "2025-03-03",
  "currency": "USD",
  "memo": "Invoice INV-2025-0001, Corvane Supply Co. (demo data)",
  "ref": "INV-2025-0001",
  "lines": [
    { "account": "1100", "debit": 108250 },
    { "account": "4000", "credit": 100000 },
    { "account": "2100", "credit": 8250, "memo": "Sales tax 8.25%" }
  ]
}
```

| Field | Required | Rule |
| --- | --- | --- |
| `externalId` | yes | Unique at its source, written `<source>:<id>` (`^[a-z][a-z0-9-]{1,31}:[A-Za-z0-9._-]{1,128}$`). |
| `date` | yes | The accounting date, `YYYY-MM-DD`, a real calendar date. It decides the period. |
| `currency` | yes | ISO 4217 code. Must equal the books' currency. |
| `memo` | yes | 1 to 500 characters: what happened, in words an accountant reads. |
| `ref` | no | 1 to 64 characters: the business document behind the entry, such as an invoice number. |
| `reverses` | no | The `externalId` of an earlier entry this one cancels. |
| `lines` | yes | 2 to 500 lines. |
| `lines[].account` | yes | An account code in the books' chart. |
| `lines[].debit` or `lines[].credit` | exactly one | Integer minor units (cents for USD), at least 1. |
| `lines[].memo` | no | Up to 200 characters. |

No other field is accepted: a misspelt field is an error, not a silent drop.

## What the ledger checks after the shape

The schema cannot say that numbers add up, so the ledger checks the rest when it posts:

- **Balance.** The debits and the credits of an entry are equal to the minor unit. Nothing is rounded.
- **Accounts.** Every account code is in the books' chart.
- **Currency.** The entry's currency is the books' currency.
- **Closed periods.** The date is after the date the books are locked through.
- **Reversals.** A `reverses` entry names an entry already posted (in the books or earlier in the same file), its lines
  are the exact mirror of that entry's lines, and an entry is reversed at most once. A closing entry is never reversed.

## Running an import twice is safe

The `externalId` makes an import idempotent:

- an entry whose `externalId` is already posted **with the same content** is skipped, and counted as skipped;
- an entry whose `externalId` is already posted **with different content** is refused: a posted entry is never changed.
  Post a reversal and a new entry instead;
- the same `externalId` twice in one file is refused.

An import is all or nothing. If any entry in the file is refused, none of them is posted, and every problem is listed with
the entry's position and `externalId`:

```text
$ ledger import books.json entries.json
import refused: 2 problems
  entry 1 (invoicing:INV-2025-0099): /lines/0/debit must be an integer, got a fraction
  entry 1 (invoicing:INV-2025-0099): currency EUR is not the books' currency USD
```

## The file

`ledger import <books.json> <file>` reads either form:

- **JSON lines** (`.jsonl`): one entry per line, blank lines ignored. A line that is not JSON is named by its number.
- **A JSON array** of entries.

```sh
ledger init books.json --name "Corvane Supply Co. (demo data)"
ledger import books.json invoicing-entries.jsonl
ledger check books.json
```

`ledger import-csv <books.json> <file.csv>` reads the same journal as a spreadsheet: one row per line, grouped by an
`entry` column, with the columns `entry, date, memo, ref, externalId, kind, account, debit, credit` (amounts as decimals
such as `1,082.50` or `1082.50`, with a point for the decimals and a comma only between groups of three digits, so
`12,50` is refused rather than read as 1,250.00; `ref`, `externalId` and `kind` may be left out). `ledger export-csv` writes that layout. A `closing`
row is refused on import: closing entries are made by `ledger close`.

## The accounts other systems post to

`ledger init` writes the starter chart. These codes are fixed; a new account gets a new code, and an existing code is
never renumbered.

| Code | Account | Type |
| --- | --- | --- |
| 1000 | Cash | asset |
| 1100 | Accounts receivable | asset |
| 1200 | Inventory | asset |
| 1500 | Equipment | asset |
| 1510 | Accumulated depreciation | asset (contra) |
| 2000 | Accounts payable | liability |
| 2100 | Sales tax payable | liability |
| 2200 | Payroll liabilities | liability |
| 2500 | Bank loan | liability |
| 3000 | Owner's capital | equity |
| 3100 | Owner's draws | equity (contra) |
| 3900 | Retained earnings | equity |
| 4000 | Sales | revenue |
| 4100 | Late fees | revenue |
| 4900 | Sales returns and discounts | revenue (contra) |
| 5000 | Cost of goods sold | expense |
| 6000 | Salaries and wages | expense |
| 6100 | Rent | expense |
| 6200 | Software subscriptions | expense |
| 6300 | Depreciation | expense |
| 6400 | Freight and delivery | expense |
| 6500 | Bad debts | expense |
| 6600 | Bank and payment fees | expense |
| 6700 | Interest | expense |

## How invoicing posts

| Event | `externalId` | Lines |
| --- | --- | --- |
| Invoice issued | `invoicing:<invoice number>` | debit 1100 the total; credit 4000 the net; credit 2100 the tax |
| Payment received | `invoicing:<payment id>` | debit 1000 the amount received; debit 6600 any provider fee; credit 1100 the amount paid |
| Late fee charged | `invoicing:<fee id>` | debit 1100; credit 4100 |
| Credit note | `invoicing:<credit note number>` | debit 4900 the net; debit 2100 the tax; credit 1100 the total |
| Invoice written off | `invoicing:<write-off id>` | debit 6500; credit 1100 |
| Invoice voided before payment | `invoicing:<void id>` | the mirror of the invoice's lines, with `reverses` set to the invoice's `externalId` |

Amounts are the invoice's own integer cents, so the receivable in the ledger and the balance due in invoicing are the same
number.

## Versioning

The schema's `$id` names this repository. A change that would refuse an entry the current schema accepts is a breaking
change and gets a new schema file; fields are only ever added as optional.

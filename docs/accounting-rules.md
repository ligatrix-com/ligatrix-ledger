# The accounting rules

What the ledger guarantees, and how each guarantee is kept.

## How amounts work

Every amount is an integer in the currency's minor unit: cents for USD, whole yen for JPY (a currency the ledger does
not list is taken to have two decimals). A decimal string such as `"1,234.50"` is parsed exactly; an amount with more
decimals than the currency has is refused, never rounded. Floats never enter a total, and every sum is checked to stay
inside JavaScript's exact integer range (about 90 trillion dollars), so a total cannot silently lose a cent.

## Accounts and normal balances

| Type | Normal balance | Statement |
| --- | --- | --- |
| asset | debit | balance sheet |
| liability | credit | balance sheet |
| equity | credit | balance sheet |
| revenue | credit | income statement |
| expense | debit | income statement |

A contra account (`"contra": true`) takes the opposite normal balance of its type: accumulated depreciation is an asset
account with a credit balance, owner's draws an equity account with a debit balance, sales returns a revenue account with
a debit balance. A parent account must exist first and have the child's type. Account codes are fixed once used; the
starter chart is listed in [journal-format.md](journal-format.md#the-accounts-other-systems-post-to).

## Entries

An entry has a date, a memo, an optional reference, an optional `externalId` from the system that sent it, and two or
more lines. Each line debits or credits one account with a positive amount. The ledger refuses an entry unless its debits
equal its credits to the minor unit, and refuses an unknown account, a date that is not a real calendar date, and a date
inside a closed period. Every problem is listed, not only the first.

## The journal is append-only

A posted entry is never edited or deleted. A mistake is corrected with a reversal: `reverse(id, date)` posts the exact
mirror of the entry, every debit a credit and every credit a debit, linked to the original. The history shows both, and
the account balances return to where they were. An entry is reversed at most once, a reversal must mirror every line of
its original, and a closing entry is never reversed.

Entries are numbered 1, 2, 3 in the order they were posted. Each one carries a SHA-256 hash of its own content and the
hash of the entry before it, starting from 64 zeros. The last hash, the head, therefore stands for the whole journal.
When books are loaded, each entry's hash is checked before its rules, so an edited, inserted or reordered entry is named
by its number, even an edit that still balances and still looks legal.

## Closing a period

`close(through)` posts one closing entry dated on the last day of the period. It brings every revenue and expense account
to zero and carries the difference, the period's net income, into retained earnings (account 3900 by default). Then it
locks the books through that date: nothing may be posted on or before it, and the lock only moves forward. A period with
no revenue or expense movement is locked with no closing entry.

The closing entry is part of the chain, so the lock it sets is too: books loaded from a file are re-locked at every
closing entry, and a file whose lock date is earlier than its last close is refused.

## Reports that tie

- **Trial balance:** debit and credit totals per account up to a date. With `beforeClosing`, closing entries are left
  out, which shows the revenue and expense figures that were closed.
- **Income statement:** revenue less expenses for a period. It always leaves closing entries out, so a year's income
  statement is the same before and after the year is closed.
- **Balance sheet:** assets, liabilities and equity at a date, with closing entries in. Earnings not yet closed are shown
  inside equity as two rows, earnings of earlier periods and net income since the period start, so assets always equal
  liabilities plus equity, open or closed.
- **Tie-out:** five checks that the reports agree for a period: every entry balances; the trial balance's debits equal
  its credits; assets equal liabilities plus equity; the income statement's net income equals the earnings carried to
  equity; and opening equity plus net income plus owner movements equals closing equity. Each check prints both sides.

## Limits, stated plainly

What is caught, and with what:

| Change to the books file | The chain alone | `--expect` with a kept head | `LEDGER_KEY` |
| --- | --- | --- | --- |
| An entry edited, inserted, removed or reordered, later hashes left alone | caught, the entry named | caught | caught |
| An entry edited and every later hash recomputed (a deliberate rewrite) | **not caught** | caught, if the change is at or before the kept head | caught, if made without the key |
| Entries cut from the end | **not caught** | caught, if the cut reaches the kept head | caught, if made without the key |
| The chart of accounts, or a lock date set without a close, edited | **not caught** | **not caught** | caught, if made without the key |
| The whole file replaced by an earlier genuine copy | **not caught** | caught, if the copy is older than the kept head | **not caught** |

- **Anyone who can run this package can rewrite the chain.** The hashes are SHA-256 with no secret: whoever edits an
  entry can recompute every later hash with `entryHash`, and the books then load cleanly. Only something kept outside
  the books catches that.
- **Where to keep the head.** `ledger close` and `ledger import` print the head; `--json` prints all 64 characters. Keep
  it where whoever can write the books file cannot: the signed close papers, the bank reconciliation, a ticket, or a
  second system. `ledger check --expect <head>` then refuses books in which no entry still has it. The 12 characters
  printed are enough against an accident; against a forger willing to search for a 12-character match, keep all 64.
- **What the key covers, and what it does not.** With `LEDGER_KEY`, every write stores an HMAC-SHA256 of the whole file,
  and a rewrite without the key no longer matches. Anyone who holds the key can still rewrite the books, and an earlier
  genuine copy of the file still carries a valid keyed hash; the kept head catches that. Keep the key out of the folder
  the books live in.
- **A lock set without a close.** `lockThrough` and `ledger lock` record the date in the books file, outside the chain.
  It protects against posting by mistake, not against someone editing the file, unless the books carry a keyed hash. A
  close is the lock that is chained.
- **One currency per set of books.** An entry in another currency is refused; converting it is the sending system's job.
- **One writer at a time.** The books are a single JSON file written atomically (a temporary file, then a rename). Two
  processes writing at once is not supported.

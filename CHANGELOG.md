# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-11-28

### Added

- Exact money: every amount is an integer of minor units, decimal strings are parsed without rounding, and every total
  is checked to stay in the exact integer range.
- A starter chart of 24 accounts with fixed codes, contra accounts and parent accounts.
- An append-only journal: entries must balance to the minor unit, are never edited or deleted, and are corrected by a
  reversal that mirrors every line, at most once.
- A SHA-256 chain over the journal: each entry's hash covers the one before it, the head is printed after every write,
  and loading books rechecks every hash before every rule.
- Period close: one closing entry carries the period's net income into retained earnings and locks the books through
  the period's last day; the lock only moves forward.
- Reports: trial balance (before or after closing), income statement, balance sheet with earnings shown until they are
  closed, and a tie-out of five checks that the reports agree.
- The journal import format, published as a JSON Schema in `schemas/journal-entry.schema.json`: imports are validated
  against it, all or nothing, and idempotent by `externalId`.
- `ledger`, the command: `init`, `import`, `import-csv`, `reverse`, `close`, `lock`, `check`, `trial-balance`,
  `income-statement`, `balance-sheet`, `tie-out`, `export-csv`, with `--json` and exit codes 0, 1 and 2.
- `examples/corvane-2025`: a fictional distributor's year in demo data, and `npm run example`, which posts it, closes it
  and shows the reports tying, run in CI.
- Unit tests and seeded property tests that print the seed to replay on a failure.

[0.1.0]: https://github.com/ligatrix-com/ligatrix-ledger/releases/tag/v0.1.0

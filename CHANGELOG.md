# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.2.1] - 2026-11-28

### Fixed

- An amount such as `0,123` was read as 123.00. A first group of 0 cannot be followed by a comma group, so it is refused,
  as `0,500` is in invoicing. Tests at the API and through the command line.

## [0.2.0] - 2026-11-28

### Added

- `ledger check --expect <head>`: compares the books with a head kept outside them, such as the one printed at a close,
  and exits 1 when no entry still has it. A rewrite with every later hash recomputed, which the chain alone accepts, is
  refused. Entries posted after the kept head still pass. `Ledger#entryByHash` does the same from code.
- An optional keyed hash: with `LEDGER_KEY` set, every write stores an HMAC-SHA256 of the whole books file, and every
  command refuses books whose keyed hash is missing or does not match. It also covers the chart of accounts and a lock
  date, which the chain does not. `ledger sign` adds it to older books; `booksSignature` and `signatureMatches` are
  exported.
- Tamper tests that replay a rewrite of the example books with the package's own `entryHash`.
- The example rewrites an entry, recomputes every later hash, and shows the kept head refusing it.

### Changed

- **Amounts:** a comma is accepted only as a thousands separator in groups of three digits (`1,234.56`, `12,345`). A
  decimal comma such as `12,50` was read as 1,250.00; it is now refused, as are `1,2,3`, `,5` and `1,23.00`. This affects
  CSV imports and amounts given as strings from code; the JSON import format takes integers and is unchanged.
- The README and the accounting rules now say exactly what the chain catches alone, what needs a kept head and what
  needs the key, and where to keep the head.
- An unknown command says « unknown command »; one entry is printed as « 1 entry ».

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

[0.2.0]: https://github.com/ligatrix-com/ligatrix-ledger/releases/tag/v0.2.0
[0.1.0]: https://github.com/ligatrix-com/ligatrix-ledger/releases/tag/v0.1.0

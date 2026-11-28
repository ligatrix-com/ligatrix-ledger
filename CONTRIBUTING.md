# Contributing

Thank you for helping improve ligatrix-ledger.

## Run and test

You need Node.js 20 or later. There is nothing to install.

```sh
node bin/ledger.mjs --help
npm test
npm run lint
npm run example
```

The property tests draw random books from a seeded generator. Each run prints nothing extra when it passes; when one
fails, its message ends with the seed, and the same failure comes back with:

```sh
LEDGER_SEED=<seed> npm test
```

## Branches

- Branch from `main`, with a short descriptive name: `fix/close-with-no-revenue`, `feat/cash-flow-statement`.
- Keep one change per branch, and rebase on `main` before opening a pull request.

## Commit style

- Write the subject in the imperative, under 72 characters: « Add a cash flow statement ».
- Use the body to say why the change is needed and what it replaces.
- Keep commits logical: a refactor and a behaviour change go in separate commits.

## Pull request checklist

- [ ] `npm test` and `npm run lint` pass on Node.js 20 and 22
- [ ] New behaviour has tests, including the failure path
- [ ] A new rule on entries has a property test, not only an example
- [ ] `npm run example` still passes
- [ ] `schemas/journal-entry.schema.json` changes only by adding optional fields
- [ ] README, `docs/` and `CHANGELOG.md` updated where behaviour changed
- [ ] No new runtime dependencies

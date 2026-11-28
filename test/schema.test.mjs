import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { journalEntrySchema, validate, validateJournalEntry, parseEntries, unsupportedKeywords } from "../src/index.mjs";

const entry = () => ({
  externalId: "invoicing:INV-2025-0001",
  date: "2025-03-03",
  currency: "USD",
  memo: "Invoice INV-2025-0001",
  ref: "INV-2025-0001",
  lines: [{ account: "1100", debit: 108250 }, { account: "4000", credit: 100000 }, { account: "2100", credit: 8250, memo: "Sales tax" }],
});
const paths = (value) => validateJournalEntry(value).map((error) => `${error.path} ${error.message}`);

test("the published schema uses only keywords the validator implements", () => {
  assert.deepEqual(unsupportedKeywords(journalEntrySchema), []);
  assert.deepEqual(unsupportedKeywords({ type: "object", properties: { a: { type: "string", const: "x" } }, anyOf: [] }), ["/properties/a/const", "/anyOf"]);
  const onDisk = JSON.parse(readFileSync(new URL("../schemas/journal-entry.schema.json", import.meta.url), "utf8"));
  assert.deepEqual(journalEntrySchema, onDisk);
  assert.equal(onDisk.$id, "https://github.com/ligatrix-com/ligatrix-ledger/schemas/journal-entry.schema.json");
});

test("a well-formed entry passes", () => {
  assert.deepEqual(validateJournalEntry(entry()), []);
  const { ref, ...withoutRef } = entry();
  assert.deepEqual(validateJournalEntry(withoutRef), []);
});

test("each required field is named when it is missing", () => {
  for (const field of ["externalId", "date", "currency", "memo", "lines"]) {
    const value = entry();
    delete value[field];
    assert.deepEqual(paths(value), [` needs "${field}"`]);
  }
});

test("fields, formats and limits are enforced with JSON pointer paths", () => {
  const cases = [
    [{ externalId: "INV-1" }, "/externalId does not match"],
    [{ date: "2025-02-29" }, "/date must be a real date"],
    [{ date: "3 March 2025" }, "/date does not match"],
    [{ currency: "usd" }, "/currency does not match"],
    [{ memo: "" }, "/memo must not be empty"],
    [{ memo: "x".repeat(501) }, "/memo must be at most 500 characters"],
    [{ ref: "x".repeat(65) }, "/ref must be at most 64 characters"],
    [{ reverses: "nope" }, "/reverses does not match"],
    [{ amount: 1 }, "/amount is not a field of this format"],
    [{ lines: [{ account: "1100", debit: 1 }] }, "/lines needs at least 2 items"],
    [{ lines: "two" }, "/lines must be of type array, got string"],
  ];
  for (const [patch, expected] of cases) {
    const found = paths({ ...entry(), ...patch });
    assert.ok(found.some((line) => line.startsWith(expected)), `${JSON.stringify(patch)} gave ${JSON.stringify(found)}`);
  }
});

test("each line has exactly one of debit or credit, as a positive integer of minor units", () => {
  const withLine = (line) => paths({ ...entry(), lines: [line, { account: "4000", credit: 1 }] });
  assert.deepEqual(withLine({ account: "1100", debit: 1, credit: 1 }), ["/lines/0 needs exactly one of: debit, credit"]);
  assert.deepEqual(withLine({ account: "1100" }), ["/lines/0 needs exactly one of: debit, credit"]);
  assert.deepEqual(withLine({ account: "1100", debit: 10.5 }), ["/lines/0/debit must be an integer, got a fraction"]);
  assert.deepEqual(withLine({ account: "1100", debit: "10.50" }), ["/lines/0/debit must be an integer, got string"]);
  assert.deepEqual(withLine({ account: "1100", debit: 0 }), ["/lines/0/debit must be at least 1"]);
  assert.deepEqual(withLine({ account: "1100", debit: 100000000000001 }), ["/lines/0/debit must be at most 100000000000000"]);
  assert.deepEqual(withLine({ account: "11 00", debit: 1 }), ["/lines/0/account does not match ^[0-9A-Za-z][0-9A-Za-z.-]{0,31}$"]);
  assert.deepEqual(withLine({ account: "1100", debit: 1, tax: 1 }), ["/lines/0/tax is not a field of this format"]);
});

test("the validator handles the general cases it implements", () => {
  assert.deepEqual(validate({ type: "number", minimum: 0 }, 1.5), []);
  assert.deepEqual(validate({ enum: ["a", "b"] }, "c"), [{ path: "", message: "must be one of a, b" }]);
  assert.deepEqual(validate({ type: "array", maxItems: 1, items: { type: "integer" } }, [1, "x"]).map((e) => e.path), ["", "/1"]);
  assert.deepEqual(validate({ type: "object" }, null), [{ path: "", message: "must be of type object, got null" }]);
  assert.equal(validate({ properties: { "a/b": { type: "string" } } }, { "a/b": 1 })[0].path, "/a~1b");
});

test("an import file is read as JSON lines or as a JSON array", () => {
  const one = JSON.stringify(entry());
  assert.equal(parseEntries(`${one}\n\n${one}\r\n`).length, 2);
  assert.equal(parseEntries(`[${one}, ${one}]`).length, 2);
  assert.deepEqual(parseEntries("  \n"), []);
  assert.throws(() => parseEntries(`${one}\n{oops\n`), /line 2 is not JSON/);
  assert.throws(() => parseEntries("[1,"), /not a JSON array/);
});

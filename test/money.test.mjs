import { test } from "node:test";
import assert from "node:assert/strict";
import { toMinor, fromMinor, formatAmount, decimalsFor, addMinor } from "../src/money.mjs";

test("parses decimal strings into exact minor units", () => {
  assert.equal(toMinor("1,234.50"), 123450);
  assert.equal(toMinor("0.1"), 10);
  assert.equal(toMinor("-12.30"), -1230);
  assert.equal(toMinor("7"), 700);
  assert.equal(toMinor(250), 250);
  assert.equal(toMinor("1500", "JPY"), 1500);
});

test("refuses amounts that are ambiguous or too precise", () => {
  assert.throws(() => toMinor("12.345"), /more than 2 decimals/);
  assert.throws(() => toMinor("1.5", "JPY"), /more than 0 decimals/);
  assert.throws(() => toMinor("12,3.4.5"), /not an amount/);
  assert.throws(() => toMinor("$12"), /not an amount/);
  assert.throws(() => toMinor(1.5), /integer of minor units/);
  assert.throws(() => toMinor("99999999999999999999"), /too large/);
});

test("formats minor units back without float error", () => {
  assert.equal(fromMinor(123450), "1234.50");
  assert.equal(fromMinor(5), "0.05");
  assert.equal(fromMinor(-1230), "-12.30");
  assert.equal(fromMinor(1500, "JPY"), "1500");
  assert.equal(formatAmount(123456789), "1,234,567.89");
  assert.equal(formatAmount(-50000, "USD", { accounting: true }), "(500.00)");
  assert.equal(decimalsFor("XYZ"), 2);
});

test("adding parsed amounts stays exact where floats drift", () => {
  const total = ["0.10", "0.20", "0.30"].map((a) => toMinor(a)).reduce((s, a) => s + a, 0);
  assert.equal(fromMinor(total), "0.60");
  assert.notEqual(0.1 + 0.2 + 0.3, 0.6);
});

test("totals refuse to leave the exact integer range", () => {
  assert.equal(addMinor(Number.MAX_SAFE_INTEGER - 1, 1), Number.MAX_SAFE_INTEGER);
  assert.throws(() => addMinor(Number.MAX_SAFE_INTEGER, 1), /exact integer range/);
});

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

test("accepts a comma only as a thousands separator in groups of three", () => {
  assert.equal(toMinor("1,234.56"), 123456);
  assert.equal(toMinor("12,345"), 1234500);
  assert.equal(toMinor("-1,234.50"), -123450);
  assert.equal(toMinor("1,234,567.89"), 123456789);
  assert.equal(toMinor("1,500", "JPY"), 1500);
});

test("refuses a decimal comma and misplaced commas instead of reading another number", () => {
  for (const value of ["12,50", "1,2,3", ",5", "1,23.00", "1,2345.00", "1,000,00", "12,", "1,234,56.00"]) {
    assert.throws(() => toMinor(value), /not an amount: .*groups of three digits/, value);
  }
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

test("a leading group of 0 cannot be followed by a comma group", () => {
  for (const text of ["0,123", "-0,123", "0,500", "00,123", "0,123.45"]) {
    assert.throws(() => toMinor(text), /not an amount/, text);
  }
  assert.equal(toMinor("0.123".slice(0, 4)), 12);
  assert.equal(toMinor("1,234"), 123400);
  assert.equal(toMinor("10,500"), 1050000);
});

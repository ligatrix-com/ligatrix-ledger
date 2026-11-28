// Amounts are held as integers in minor units (cents for USD), never as floats,
// so that sums are exact. These helpers parse and format them.

const DECIMALS = { USD: 2, EUR: 2, GBP: 2, CAD: 2, AUD: 2, JPY: 0, MAD: 2, CHF: 2 };

/** Number of minor-unit decimals for an ISO 4217 code (2 when unknown). */
export function decimalsFor(currency) {
  return Object.hasOwn(DECIMALS, currency) ? DECIMALS[currency] : 2;
}

// A comma is accepted only as a thousands separator, in groups of exactly three
// digits: "1,234.56" and "12,345" are amounts, "12,50" (a decimal comma), "1,2,3",
// ",5", "1,23.00" and "0,123" (a first group of 0) are refused rather than read as some other number.
const GROUPED = /^(-)?([1-9]\d{0,2}(?:,\d{3})+)(?:\.(\d+))?$/;
const PLAIN = /^(-)?(\d+)(?:\.(\d+))?$/;

/**
 * Parse a decimal string such as "1,234.50" or "-12.3" into minor units.
 * Integers are taken as minor units already. Throws on anything ambiguous.
 */
export function toMinor(value, currency = "USD") {
  if (Number.isInteger(value)) return value;
  if (typeof value !== "string") throw new TypeError(`amount must be an integer of minor units or a decimal string, got ${typeof value}`);
  const decimals = decimalsFor(currency);
  const text = value.trim();
  const match = PLAIN.exec(text) ?? GROUPED.exec(text);
  if (!match) {
    if (text.includes(",") && /^-?[\d.,]+$/.test(text)) {
      throw new RangeError(`not an amount: "${value}" (a comma may only separate thousands, in groups of three digits as in 1,234.50; a decimal takes a point, as in 12.50)`);
    }
    throw new RangeError(`not an amount: "${value}"`);
  }
  const [, sign, digits, fraction = ""] = match;
  const whole = digits.replace(/,/g, "");
  if (fraction.length > decimals) throw new RangeError(`"${value}" has more than ${decimals} decimals for ${currency}`);
  const minor = BigInt(whole) * 10n ** BigInt(decimals) + BigInt(fraction.padEnd(decimals, "0") || "0");
  const result = Number(sign ? -minor : minor);
  if (!Number.isSafeInteger(result)) throw new RangeError(`"${value}" is too large`);
  return result;
}

/** Format minor units as a plain decimal string: 123450 -> "1234.50". */
export function fromMinor(minor, currency = "USD") {
  if (!Number.isInteger(minor)) throw new TypeError("minor units must be an integer");
  const decimals = decimalsFor(currency);
  const sign = minor < 0 ? "-" : "";
  const abs = Math.abs(minor).toString().padStart(decimals + 1, "0");
  if (decimals === 0) return sign + abs;
  return `${sign}${abs.slice(0, -decimals)}.${abs.slice(-decimals)}`;
}

/** Format for people: 123450 -> "1,234.50" (accounting style puts negatives in parentheses). */
export function formatAmount(minor, currency = "USD", { accounting = false } = {}) {
  const plain = fromMinor(Math.abs(minor), currency);
  const [whole, fraction] = plain.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const body = fraction === undefined ? grouped : `${grouped}.${fraction}`;
  if (minor >= 0) return body;
  return accounting ? `(${body})` : `-${body}`;
}

/** Add minor units and refuse a total that is no longer an exact integer in JavaScript. */
export function addMinor(a, b) {
  const sum = a + b;
  if (!Number.isSafeInteger(sum)) throw new RangeError(`total ${a} + ${b} is beyond the exact integer range`);
  return sum;
}

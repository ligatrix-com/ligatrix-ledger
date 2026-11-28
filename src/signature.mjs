// An optional keyed hash over the whole books file. The hash chain shows an edit
// that leaves the later hashes alone, but anyone who can run this package can
// recompute every hash after an edit. With a key that only the books' owner holds
// (the LEDGER_KEY environment variable for the command), every write also stores
// an HMAC-SHA256 of the books, and a file rewritten without the key no longer matches.

import { createHmac, timingSafeEqual } from "node:crypto";

export const KEY_VARIABLE = "LEDGER_KEY";
export const MIN_KEY_LENGTH = 16;

/** HMAC-SHA256, as hex, of a books file in the shape `toJSON` writes (any `signature` field left out). */
export function booksSignature(books, key) {
  if (typeof key !== "string" || key.length < MIN_KEY_LENGTH) throw new RangeError(`the key must be a string of at least ${MIN_KEY_LENGTH} characters`);
  const { signature: _signature, ...rest } = books;
  return createHmac("sha256", key).update(JSON.stringify(rest)).digest("hex");
}

/** True when `signature` is the keyed hash of `books` under `key`, compared in constant time. */
export function signatureMatches(books, signature, key) {
  if (typeof signature !== "string" || !/^[0-9a-f]{64}$/.test(signature)) return false;
  return timingSafeEqual(Buffer.from(booksSignature(books, key), "hex"), Buffer.from(signature, "hex"));
}

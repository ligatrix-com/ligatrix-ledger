// A small JSON Schema validator for the import format. It reads
// schemas/journal-entry.schema.json itself, so the published schema and the
// check the ledger runs are the same file. It implements only the keywords that
// schema uses, and refuses a schema that uses any other.

import { readFileSync } from "node:fs";
import { isRealDate } from "./dates.mjs";

export const SUPPORTED_KEYWORDS = new Set([
  "$schema", "$id", "title", "description", "type", "required", "properties", "additionalProperties",
  "items", "minItems", "maxItems", "minLength", "maxLength", "pattern", "minimum", "maximum", "enum", "oneOf", "format",
]);

export const journalEntrySchema = JSON.parse(readFileSync(new URL("../schemas/journal-entry.schema.json", import.meta.url), "utf8"));

/** Every keyword a schema uses that this validator does not implement (empty when it can be trusted). */
export function unsupportedKeywords(schema, path = "") {
  const found = [];
  for (const [key, value] of Object.entries(schema)) {
    if (!SUPPORTED_KEYWORDS.has(key)) found.push(`${path}/${key}`);
    if (key === "properties") for (const [name, sub] of Object.entries(value)) found.push(...unsupportedKeywords(sub, `${path}/properties/${name}`));
    if (key === "items") found.push(...unsupportedKeywords(value, `${path}/items`));
    if (key === "oneOf") value.forEach((sub, i) => found.push(...unsupportedKeywords(sub, `${path}/oneOf/${i}`)));
  }
  return found;
}

function typeOf(value) {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (Number.isInteger(value)) return "integer";
  return typeof value;
}

const pointer = (path) => path.map((part) => String(part).replace(/~/g, "~0").replace(/\//g, "~1")).map((p) => `/${p}`).join("");

/** Validate `value` against `schema`. Returns a list of { path, message }, empty when valid. */
export function validate(schema, value, path = []) {
  const errors = [];
  const at = (message) => errors.push({ path: pointer(path), message });
  if (schema.type) {
    const actual = typeOf(value);
    const fits = actual === schema.type || (schema.type === "number" && actual === "integer");
    if (!fits) {
      at(`must be ${schema.type === "integer" ? "an integer" : `of type ${schema.type}`}, got ${actual === "number" ? "a fraction" : actual}`);
      return errors;
    }
  }
  if (schema.enum && !schema.enum.includes(value)) at(`must be one of ${schema.enum.join(", ")}`);
  if (typeof value === "string") {
    if (schema.minLength !== undefined && value.length < schema.minLength) at(schema.minLength === 1 ? "must not be empty" : `must be at least ${schema.minLength} characters`);
    if (schema.maxLength !== undefined && value.length > schema.maxLength) at(`must be at most ${schema.maxLength} characters`);
    if (schema.pattern !== undefined && !new RegExp(schema.pattern, "u").test(value)) at(`does not match ${schema.pattern}`);
    if (schema.format === "date" && !isRealDate(value)) at("must be a real date as YYYY-MM-DD");
  }
  if (typeof value === "number") {
    if (schema.minimum !== undefined && value < schema.minimum) at(`must be at least ${schema.minimum}`);
    if (schema.maximum !== undefined && value > schema.maximum) at(`must be at most ${schema.maximum}`);
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) at(`needs at least ${schema.minItems} items`);
    if (schema.maxItems !== undefined && value.length > schema.maxItems) at(`takes at most ${schema.maxItems} items`);
    if (schema.items) value.forEach((item, i) => errors.push(...validate(schema.items, item, [...path, i])));
  }
  if (typeOf(value) === "object") {
    for (const name of schema.required ?? []) if (!Object.hasOwn(value, name)) at(`needs "${name}"`);
    for (const [name, item] of Object.entries(value)) {
      const sub = schema.properties?.[name];
      if (sub) errors.push(...validate(sub, item, [...path, name]));
      else if (schema.additionalProperties === false) errors.push({ path: pointer([...path, name]), message: "is not a field of this format" });
    }
  }
  if (schema.oneOf) {
    const matches = schema.oneOf.filter((sub) => validate(sub, value, path).length === 0).length;
    if (matches !== 1) {
      const requiredOnly = schema.oneOf.every((sub) => Object.keys(sub).length === 1 && Array.isArray(sub.required));
      at(requiredOnly
        ? `needs exactly one of: ${schema.oneOf.map((sub) => sub.required.join(" and ")).join(", ")}`
        : `must match exactly one of ${schema.oneOf.length} shapes (matched ${matches})`);
    }
  }
  return errors;
}

/** Validate one entry against the journal import format. */
export const validateJournalEntry = (entry) => validate(journalEntrySchema, entry);

/**
 * Read an import file: a JSON array of entries, or JSON lines (one entry per line,
 * blank lines ignored). A line that is not JSON is named by its number.
 */
export function parseEntries(text) {
  const trimmed = text.trim();
  if (trimmed === "") return [];
  if (trimmed.startsWith("[")) {
    try {
      return JSON.parse(trimmed);
    } catch (error) {
      throw new SyntaxError(`not a JSON array of entries: ${error.message}`);
    }
  }
  return text.split(/\r?\n/).flatMap((line, index) => {
    if (line.trim() === "") return [];
    try {
      return [JSON.parse(line)];
    } catch (error) {
      throw new SyntaxError(`line ${index + 1} is not JSON: ${error.message}`);
    }
  });
}

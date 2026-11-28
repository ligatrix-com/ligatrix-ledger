// The journal as CSV, one row per line of an entry, so that it opens in any
// spreadsheet. Amounts are plain decimals here; the JSON import format keeps
// them as integer minor units.

import { fromMinor, toMinor } from "./money.mjs";
import { LedgerError } from "./accounts.mjs";

export const COLUMNS = ["entry", "date", "memo", "ref", "externalId", "kind", "account", "debit", "credit"];
const REQUIRED = ["entry", "date", "memo", "account", "debit", "credit"];

function quote(value) {
  const text = value === null || value === undefined ? "" : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Parse CSV text (RFC 4180: quoted fields, doubled quotes, CRLF or LF) into rows of strings. */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (inQuotes) {
      if (char === '"' && text[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (char === '"') inQuotes = false;
      else field += char;
    } else if (char === '"') inQuotes = true;
    else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[i + 1] === "\n") i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += char;
  }
  if (inQuotes) throw new LedgerError("CSV ends inside a quoted field");
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => !(r.length === 1 && r[0] === ""));
}

/** Write every entry of the ledger as CSV rows, amounts as plain decimals. */
export function journalToCsv(ledger) {
  const lines = [COLUMNS.join(",")];
  for (const entry of ledger.entries) {
    for (const line of entry.lines) {
      lines.push([
        entry.id,
        entry.date,
        entry.memo,
        entry.ref ?? "",
        entry.externalId ?? "",
        entry.kind,
        line.account,
        line.debit ? fromMinor(line.debit, ledger.currency) : "",
        line.credit ? fromMinor(line.credit, ledger.currency) : "",
      ].map(quote).join(","));
    }
  }
  return `${lines.join("\n")}\n`;
}

/**
 * Read CSV rows back into entries ready for `ledger.importEntries`, grouped by the entry
 * column. Closing entries are made by `close` and are refused here.
 */
export function entriesFromCsv(text, currency = "USD") {
  const [header, ...rows] = parseCsv(text);
  if (!header) return [];
  const index = Object.fromEntries(COLUMNS.map((name) => [name, header.indexOf(name)]));
  const missing = REQUIRED.filter((name) => index[name] === -1);
  if (missing.length) throw new LedgerError(`CSV header is missing: ${missing.join(", ")}`);
  const entries = new Map();
  rows.forEach((cells, n) => {
    const get = (name) => (index[name] === -1 ? "" : (cells[index[name]] ?? "").trim());
    const where = `CSV row ${n + 2}`;
    const key = get("entry");
    if (!key) throw new LedgerError(`${where}: the entry column is empty`);
    if (get("kind") && get("kind") !== "standard") throw new LedgerError(`${where}: ${get("kind")} entries are made by the ledger, not imported`);
    if (!entries.has(key)) {
      entries.set(key, {
        date: get("date"),
        memo: get("memo"),
        ...(get("ref") ? { ref: get("ref") } : {}),
        ...(get("externalId") ? { externalId: get("externalId") } : {}),
        lines: [],
      });
    }
    const line = { account: get("account") };
    try {
      if (get("debit")) line.debit = toMinor(get("debit"), currency);
      if (get("credit")) line.credit = toMinor(get("credit"), currency);
    } catch (error) {
      throw new LedgerError(`${where}: ${error.message}`);
    }
    entries.get(key).lines.push(line);
  });
  return [...entries.values()];
}

/**
 * Small RFC 4180 CSV reader and writer for owner worksheets.
 *
 * parseCsv: quoted fields, doubled quotes, CRLF or LF line ends, a leading
 * UTF-8 BOM is stripped, and lines whose first character is "#" are dropped
 * (comment lines, as in gsc/pages.csv and the sample worksheet).
 *
 * toCsv: quotes any field containing a comma, quote or newline, and prefixes a
 * UTF-8 BOM so Excel and Numbers keep the en dash in age labels.
 */

const BOM = "\uFEFF";

/** Split CSV text into records of raw fields. */
function records(text) {
  const out = [];
  let row = [];
  let field = "";
  let quoted = false;
  let atLineStart = true;
  let skipping = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (atLineStart) {
      atLineStart = false;
      if (c === "#") skipping = true;
    }
    if (skipping) {
      if (c === "\n") {
        skipping = false;
        atLineStart = true;
      }
      continue;
    }
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        field += c;
      }
      continue;
    }
    if (c === '"') {
      quoted = true;
    } else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\r" && text[i + 1] === "\n") {
      // CRLF: the \n ends the record.
    } else if (c === "\n") {
      row.push(field);
      out.push(row);
      row = [];
      field = "";
      atLineStart = true;
    } else {
      field += c;
    }
  }
  if (quoted) throw new Error("CSV: unterminated quoted field");
  if (field !== "" || row.length) {
    row.push(field);
    out.push(row);
  }
  // Blank lines (a single empty field) carry no data.
  return out.filter((r) => !(r.length === 1 && r[0] === ""));
}

/**
 * Parse CSV text. The first non-comment record is the header.
 * Returns { header: string[], rows: Array<Record<string, string>> }.
 */
export function parseCsv(text) {
  const src = text.startsWith(BOM) ? text.slice(1) : text;
  const all = records(src);
  if (!all.length) return { header: [], rows: [] };
  const header = all[0].map((h) => h.trim());
  const rows = all.slice(1).map((r) => {
    const obj = {};
    header.forEach((h, i) => {
      obj[h] = r[i] ?? "";
    });
    return obj;
  });
  return { header, rows };
}

function cell(value) {
  const s = value === undefined || value === null ? "" : String(value);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Write rows (objects keyed by header names) as CSV text with a BOM and CRLF line ends. */
export function toCsv(header, rows) {
  const lines = [header.map(cell).join(",")];
  for (const r of rows) lines.push(header.map((h) => cell(r[h])).join(","));
  return BOM + lines.join("\r\n") + "\r\n";
}

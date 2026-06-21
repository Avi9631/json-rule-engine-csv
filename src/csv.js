import { CsvParseError } from "./errors.js";

export function parseCsv(input, limits = {}) {
  if (typeof input !== "string") throw new TypeError("CSV content must be a string");
  const maxBytes = limits.maxCsvBytes ?? 20 * 1024 * 1024;
  const maxFieldLength = limits.maxFieldLength ?? 1024 * 1024;
  if (Buffer.byteLength(input, "utf8") > maxBytes) throw new CsvParseError("CSV exceeds size limit");

  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  let quoteClosed = false;

  const pushField = () => {
    if (field.length > maxFieldLength) throw new CsvParseError("CSV field exceeds size limit");
    row.push(field);
    field = "";
    quoteClosed = false;
  };
  const pushRow = () => {
    pushField();
    if (row.some((value) => value.length > 0)) rows.push(row);
    row = [];
  };

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
          quoteClosed = true;
        }
      } else {
        field += char;
      }
      continue;
    }
    if (quoteClosed && char !== "," && char !== "\r" && char !== "\n" && !/\s/.test(char)) {
      throw new CsvParseError("Unexpected character after quoted field", index);
    }
    if (char === '"' && field.trim() === "") {
      field = "";
      quoted = true;
    } else if (char === ",") {
      pushField();
    } else if (char === "\n") {
      pushRow();
    } else if (char === "\r") {
      if (text[index + 1] === "\n") index += 1;
      pushRow();
    } else if (!quoteClosed || !/\s/.test(char)) {
      field += char;
    }
  }
  if (quoted) throw new CsvParseError("Unterminated quoted field", text.length);
  if (field.length || row.length) pushRow();
  if (rows.length === 0) return { headers: [], rows: [] };

  const headers = rows[0].map((header) => header.trim());
  const duplicateHeaders = headers.filter((header, index) => headers.indexOf(header) !== index);
  if (duplicateHeaders.length) {
    throw new CsvParseError(`Duplicate header(s): ${[...new Set(duplicateHeaders)].join(", ")}`);
  }
  const records = rows.slice(1).map((values, rowIndex) => {
    if (values.length > headers.length) {
      throw new CsvParseError(`Row ${rowIndex + 2} has more fields than headers`);
    }
    return Object.fromEntries(headers.map((header, index) => [header, values[index] ?? ""]));
  });
  return { headers, rows: records };
}


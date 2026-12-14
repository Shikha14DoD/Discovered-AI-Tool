// Reading CSV and Excel exports into a plain table of text cells.

import * as XLSX from 'xlsx';
import { excelSerialToIso } from './dates';
import { ExportError } from './errors';
import type { RawRow, RawTable } from './types';

const EMPTY_FILE_MESSAGE =
  'The selected file is empty. Please export the applicants from Discovered again and select the new file.';

function isBlankCell(cell: string): boolean {
  return cell.trim() === '';
}

/**
 * Builds a table from rows of cells. The first row that is not blank is the
 * header; completely blank rows are left out. Row numbers are kept.
 */
function toTable(records: { rowNumber: number; cells: string[] }[]): RawTable | null {
  const nonBlank = records.filter((r) => r.cells.some((c) => !isBlankCell(c)));
  const header = nonBlank[0];
  if (!header) return null;
  const rows: RawRow[] = nonBlank.slice(1).map((r) => ({ rowNumber: r.rowNumber, cells: r.cells }));
  return { headers: header.cells, rows };
}

// ---------------------------------------------------------------- CSV

/** Picks the separator from the first line: comma, unless the line clearly uses semicolons or tabs. */
function detectDelimiter(text: string): string {
  let firstLine = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes && (ch === '\n' || ch === '\r')) {
      if (firstLine.trim() !== '') break;
      firstLine = '';
      continue;
    }
    if (!inQuotes) firstLine += ch;
  }
  const count = (sep: string) => firstLine.split(sep).length - 1;
  const commas = count(',');
  const semicolons = count(';');
  const tabs = count('\t');
  if (tabs > commas && tabs >= semicolons && tabs > 0) return '\t';
  if (semicolons > commas && semicolons > 0) return ';';
  return ',';
}

interface CsvRecords {
  records: string[][];
  /** Indexes (from 0) of the records that had to be repaired. */
  repaired: Set<number>;
}

/**
 * Splits CSV text into records of fields, following RFC 4180, and repairs
 * malformed quote marks instead of letting them swallow the rows after them:
 *
 * - A quote mark starts a quoted field only when it is the first character
 *   of the field, ignoring leading spaces. Anywhere else it is an ordinary
 *   character, and the record is repaired. Spaces before the opening and
 *   after the closing quote mark are not part of the field.
 * - Inside a quoted field, a doubled quote is one quote mark. A quote mark
 *   ends the field when only spaces come between it and the next separator,
 *   line break or the end of the text. Otherwise the quote mark and the
 *   text after it, up to the next separator or line break, are kept as
 *   ordinary text, and the record is repaired.
 * - A quoted field began with a stray quote mark when it is still open at
 *   the end of the text, or when it contains a line break and its closing
 *   quote mark is followed by other text. The record is read again from the
 *   start of that field, with the quote mark as an ordinary character, and
 *   the record is repaired.
 */
function parseCsvRecords(text: string, delimiter: string): CsvRecords {
  const records: string[][] = [];
  const repaired = new Set<number>();
  let record: string[] = [];
  let field = '';
  let inQuotes = false;
  // Where the open quoted field began, so that it can be read again.
  let quoteStart = 0;
  let fieldBeforeQuote = '';
  let quotedLineBreak = false;
  let i = 0;
  const n = text.length;

  /** True when only spaces come between position j and a separator, a line break or the end of the text. */
  const endsField = (j: number): boolean => {
    while (j < n && text[j] === ' ') j++;
    return j >= n || text[j] === delimiter || text[j] === '\r' || text[j] === '\n';
  };

  /** Reads the record again from the open quoted field, with its opening quote mark as an ordinary character. */
  const rereadAsStray = (): void => {
    inQuotes = false;
    field = fieldBeforeQuote + '"';
    i = quoteStart + 1;
    repaired.add(records.length);
  };

  while (i < n || inQuotes) {
    if (i >= n) {
      // The quoted field is never closed: its opening quote mark was a stray.
      rereadAsStray();
      continue;
    }
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        if (!endsField(i + 1) && quotedLineBreak) {
          // Text follows the quote mark, and the field has swallowed a line
          // break: its opening quote mark was a stray.
          rereadAsStray();
          continue;
        }
        inQuotes = false;
        i++;
        if (endsField(i)) {
          // The field ends here; spaces before the separator are not part of it.
          while (i < n && text[i] === ' ') i++;
        } else {
          // A quote mark inside the field: keep it as ordinary text.
          field += '"';
          repaired.add(records.length);
        }
        continue;
      }
      if (ch === '\r' || ch === '\n') quotedLineBreak = true;
      field += ch;
      i++;
      continue;
    }
    if (ch === '"') {
      if (/^ *$/.test(field)) {
        inQuotes = true;
        quoteStart = i;
        fieldBeforeQuote = field;
        // Spaces before the opening quote mark are not part of the field.
        field = '';
        quotedLineBreak = false;
        i++;
        continue;
      }
      // A quote mark inside an unquoted field is an ordinary character.
      repaired.add(records.length);
    }
    if (ch === delimiter) {
      record.push(field);
      field = '';
      i++;
      continue;
    }
    if (ch === '\r' || ch === '\n') {
      record.push(field);
      records.push(record);
      record = [];
      field = '';
      i += ch === '\r' && text[i + 1] === '\n' ? 2 : 1;
      continue;
    }
    field += ch;
    i++;
  }
  // The last record, unless the text ended with a line break.
  if (field !== '' || record.length > 0) {
    record.push(field);
    records.push(record);
  }
  return { records, repaired };
}

/**
 * Reads CSV text into a table.
 *
 * - Accepts a leading byte order mark, quoted fields (including commas,
 *   doubled quotes and line breaks inside quotes) and Windows or Unix line
 *   endings.
 * - Repairs malformed rows instead of losing them: a quote mark that does
 *   not start a field (for example the inch mark in `Knows 3/4" copper`)
 *   is an ordinary character, and a quoted field that is never closed is
 *   re-read as ordinary text. Repaired rows are listed in repairedRows.
 * - Leaves out completely blank lines, while keeping the row numbers of
 *   the remaining rows as they appear in the file.
 * - Throws ExportError when the text is empty or contains only blank lines.
 */
export function readCsv(text: string): RawTable {
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const { records, repaired } = parseCsvRecords(body, detectDelimiter(body));
  const table = toTable(records.map((cells, index) => ({ rowNumber: index + 1, cells })));
  if (!table) throw new ExportError(EMPTY_FILE_MESSAGE);
  if (repaired.size > 0) table.repairedRows = [...repaired].map((index) => index + 1).sort((a, b) => a - b);
  return table;
}

/** Decodes file bytes as UTF-8, or as Windows-1252 when they are not valid UTF-8. */
function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    try {
      return new TextDecoder('windows-1252').decode(bytes);
    } catch {
      return new TextDecoder('utf-8').decode(bytes);
    }
  }
}

// ---------------------------------------------------------------- Excel

/** Plain text for a number: 85, not 85.0, and no rounding noise such as 72.30000000000001. */
function numberToText(value: number): string {
  if (!Number.isFinite(value)) return String(value);
  return String(Number(value.toPrecision(15)));
}

function cellToText(cell: XLSX.CellObject | undefined, date1904: boolean): string {
  if (!cell) return '';
  switch (cell.t) {
    case 'n': {
      const value = cell.v as number;
      const format = typeof cell.z === 'string' ? cell.z : '';
      if (format !== '' && XLSX.SSF.is_date(format)) {
        const iso = excelSerialToIso(value, date1904);
        if (iso) return iso;
        return cell.w ?? numberToText(value);
      }
      return numberToText(value);
    }
    case 's':
      return String(cell.v ?? '');
    case 'b':
      return cell.v ? 'TRUE' : 'FALSE';
    case 'd': {
      const d = cell.v instanceof Date ? cell.v : new Date(String(cell.v));
      if (Number.isNaN(d.getTime())) return cell.w ?? '';
      return d.toISOString().slice(0, 10);
    }
    case 'e':
      return cell.w ?? '';
    default:
      return cell.w ?? (cell.v === undefined || cell.v === null ? '' : String(cell.v));
  }
}

/**
 * True when the bytes start like an Excel file: a zip package (.xlsx), an
 * older binary workbook (.xls), or an XML or HTML spreadsheet saved as .xls.
 * Without this check, any text would be read as if it were a spreadsheet.
 */
function looksLikeWorkbook(bytes: Uint8Array): boolean {
  const startsWith = (sig: number[]) => sig.every((b, i) => bytes[i] === b);
  if (startsWith([0x50, 0x4b])) return true; // zip package
  if (startsWith([0xd0, 0xcf, 0x11, 0xe0])) return true; // binary workbook
  if (startsWith([0x09, 0x08]) || startsWith([0x09, 0x04]) || startsWith([0x09, 0x02])) return true; // early BIFF
  let i = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
  while (i < bytes.length && (bytes[i] === 0x20 || bytes[i] === 0x09 || bytes[i] === 0x0a || bytes[i] === 0x0d)) i++;
  return bytes[i] === 0x3c; // "<": an XML or HTML spreadsheet
}

/**
 * Reads the first sheet of an Excel workbook into a table.
 *
 * Date cells are converted to ISO text ("2026-11-10") from their stored
 * value, never from their displayed format, so time zones and display
 * formats cannot change them. Numbers are converted to plain text (85, not
 * 85.0). Throws ExportError when the workbook has no header row.
 */
export function readWorkbook(data: ArrayBuffer | Uint8Array): RawTable {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (bytes.length === 0) throw new ExportError(EMPTY_FILE_MESSAGE);

  const unreadable = new ExportError(
    'The selected file could not be read as an Excel workbook. It may be damaged, password-protected or saved in another format. Please export the applicants from Discovered again.',
  );
  if (!looksLikeWorkbook(bytes)) throw unreadable;
  let workbook: XLSX.WorkBook;
  try {
    workbook = XLSX.read(bytes, { type: 'array', cellDates: false, cellNF: true, dense: false });
  } catch {
    throw unreadable;
  }

  const noHeader = new ExportError(
    'The first sheet of the workbook is empty, so there is no header row to read. Please check that you selected the Discovered export.',
  );
  const sheetName = workbook.SheetNames[0];
  const sheet = sheetName === undefined ? undefined : workbook.Sheets[sheetName];
  if (!sheet || !sheet['!ref']) throw noHeader;

  const date1904 = Boolean(workbook.Workbook?.WBProps?.date1904);
  const range = XLSX.utils.decode_range(sheet['!ref']);
  const records: { rowNumber: number; cells: string[] }[] = [];
  for (let r = range.s.r; r <= range.e.r; r++) {
    const cells: string[] = [];
    for (let c = range.s.c; c <= range.e.c; c++) {
      cells.push(cellToText(sheet[XLSX.utils.encode_cell({ r, c })] as XLSX.CellObject | undefined, date1904));
    }
    records.push({ rowNumber: r + 1, cells });
  }

  const table = toTable(records);
  if (!table) throw noHeader;
  // Leave off empty columns at the right-hand edge that have no header.
  let width = table.headers.length;
  while (width > 0 && isBlankCell(table.headers[width - 1]!) && table.rows.every((row) => isBlankCell(row.cells[width - 1] ?? ''))) {
    width--;
  }
  if (width < table.headers.length) {
    table.headers = table.headers.slice(0, width);
    for (const row of table.rows) row.cells = row.cells.slice(0, width);
  }
  return table;
}

// ---------------------------------------------------------------- Either

/**
 * Reads an export, choosing CSV or Excel by file name (.csv, .xlsx, .xls).
 * Throws ExportError for any other file type or for an empty file.
 */
export function readExport(fileName: string, data: ArrayBuffer | Uint8Array): RawTable {
  const match = /\.([A-Za-z0-9]+)\s*$/.exec(fileName);
  const extension = match ? match[1]!.toLowerCase() : '';
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);

  if (extension !== 'csv' && extension !== 'xlsx' && extension !== 'xls') {
    throw new ExportError(
      `The file "${fileName}" is not a CSV or Excel file. Please select the export from Discovered, which ends in .csv, .xlsx or .xls.`,
    );
  }
  if (bytes.length === 0) throw new ExportError(EMPTY_FILE_MESSAGE);
  if (extension === 'csv') return readCsv(decodeText(bytes));
  return readWorkbook(bytes);
}

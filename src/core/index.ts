// Public interface of the rules. The screen and the tests use only these
// exports. Each function is a stub until the development agent implements
// it; implementations may live in other files in src/core, but these
// signatures and their documented behaviour must not change without
// agreement.

import type {
  Analysis,
  DateParseResult,
  KnownStatus,
  ManagerReport,
  OutputFile,
  RawTable,
} from './types';

export * from './types';
export { STATUS_WORDING, formatDays } from './wording';

/**
 * The file cannot be processed at all: it is empty, it is not a CSV or
 * Excel file, or it has no Status column. The message is shown to the
 * office manager as written.
 */
export class ExportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExportError';
  }
}

function notImplemented(name: string): never {
  throw new Error(`${name} is not implemented yet.`);
}

/**
 * Reads CSV text into a table.
 *
 * - Accepts a leading byte order mark, quoted fields (including commas,
 *   doubled quotes and line breaks inside quotes) and Windows or Unix line
 *   endings.
 * - Leaves out completely blank lines, while keeping the row numbers of
 *   the remaining rows as they appear in the file.
 * - Throws ExportError when the text is empty or contains only blank lines.
 */
export function readCsv(text: string): RawTable {
  void text;
  return notImplemented('readCsv');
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
  void data;
  return notImplemented('readWorkbook');
}

/**
 * Reads an export, choosing CSV or Excel by file name (.csv, .xlsx, .xls).
 * Throws ExportError for any other file type or for an empty file.
 */
export function readExport(fileName: string, data: ArrayBuffer | Uint8Array): RawTable {
  void fileName;
  void data;
  return notImplemented('readExport');
}

/**
 * Reads one Status Date cell.
 *
 * Accepts "2026-11-10", "12 Nov 2026" (full month names too) and
 * "11/12/2026", which is read month first (US). A slashed date that is
 * valid only day first, such as "25/11/2026", is reported as day_first.
 * Impossible dates, such as "02/30/2026", are invalid. Surrounding spaces
 * are ignored.
 */
export function parseStatusDate(text: string): DateParseResult {
  void text;
  return notImplemented('parseStatusDate');
}

/**
 * Matches status text to a known status, ignoring capitalisation and extra
 * spaces. Returns null for a blank or unrecognised status.
 */
export function normaliseStatus(text: string): KnownStatus | null {
  void text;
  return notImplemented('normaliseStatus');
}

/**
 * Applies the rules in docs/definition-of-done.md to every row.
 *
 * Columns are matched by header name, ignoring capitalisation, extra
 * spaces and column order. asOf is the date days are counted to, as ISO
 * text. Throws ExportError when there is no Status column.
 */
export function analyse(table: RawTable, asOf: string): Analysis {
  void table;
  void asOf;
  return notImplemented('analyse');
}

/** The manager report as a complete, self-contained HTML document. */
export function renderManagerReportHtml(report: ManagerReport, analysis: Analysis): string {
  void report;
  void analysis;
  return notImplemented('renderManagerReportHtml');
}

/**
 * The office manager report as a complete, self-contained HTML document:
 * warnings, the row count by outcome, and the Please check list.
 */
export function renderOfficeManagerReportHtml(analysis: Analysis): string {
  void analysis;
  return notImplemented('renderOfficeManagerReportHtml');
}

/** The email body as plain text, for the Copy button. */
export function renderEmailText(report: ManagerReport, analysis: Analysis): string {
  void report;
  void analysis;
  return notImplemented('renderEmailText');
}

/**
 * The email draft as an .eml file: an HTML message with an empty To line
 * and the header "X-Unsent: 1", so it opens as an unsent message in Outlook.
 * Never addressed to a candidate.
 */
export function renderEmailDraft(report: ManagerReport, analysis: Analysis): string {
  void report;
  void analysis;
  return notImplemented('renderEmailDraft');
}

/**
 * Every file in the "Download all" folder: for each hiring manager,
 * "<Manager>.html" and "<Manager>.eml", plus "Office manager.html".
 * Characters that are not allowed in Windows file names are removed.
 */
export function buildOutputFiles(analysis: Analysis): OutputFile[] {
  void analysis;
  return notImplemented('buildOutputFiles');
}

/** Packs the files into one zip archive. */
export async function buildZip(files: OutputFile[]): Promise<Uint8Array> {
  void files;
  return notImplemented('buildZip');
}

/** Name of the downloaded archive, for example "stuck-candidates-2026-11-30.zip". */
export function zipFileName(asOf: string): string {
  void asOf;
  return notImplemented('zipFileName');
}

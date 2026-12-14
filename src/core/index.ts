// Public interface of the rules. The screen and the tests use only these
// exports. The implementations live in other files in src/core; these
// signatures and their documented behaviour must not change without
// agreement.

import type {
  Analysis,
  ColumnKey,
  DateParseResult,
  KnownStatus,
  ManagerReport,
  OutputFile,
  RawTable,
} from './types';

import * as dates from './dates';
import * as download from './download';
import * as read from './read';
import * as render from './render';
import * as rules from './rules';

export * from './types';
export { STATUS_WORDING, formatDays } from './wording';
/** Thrown when the file cannot be processed at all; see errors.ts. */
export { ExportError } from './errors';

/**
 * Reads CSV text into a table.
 *
 * - Accepts a leading byte order mark, quoted fields (including commas,
 *   doubled quotes and line breaks inside quotes) and Windows or Unix line
 *   endings.
 * - Repairs malformed rows instead of losing them: a quote mark that does
 *   not start a field (for example the inch mark in `Knows 3/4" copper`)
 *   is an ordinary character, and a quoted field that is never closed is
 *   re-read as ordinary text. A quoted field that runs across a line break
 *   and then closes badly (its closing quote is followed by other text) is
 *   also treated as a stray opening quote and re-read, so it cannot swallow
 *   the lines after it. Repaired rows are listed in repairedRows.
 * - Leaves out completely blank lines, while keeping the row numbers of
 *   the remaining rows as they appear in the file.
 * - The header is the first line containing a heading recognised as Status
 *   (see recogniseHeading) and at least one other recognised heading. Lines
 *   above it are titles or notes: they are left out and listed in
 *   ignoredRows. If no line qualifies, the first non-blank line is the
 *   header.
 * - Throws ExportError when the text is empty or contains only blank lines.
 */
export function readCsv(text: string): RawTable {
  return read.readCsv(text);
}

/**
 * Reads the first sheet of an Excel workbook into a table.
 *
 * Date cells are converted to ISO text ("2026-11-10") from their stored
 * value, never from their displayed format, so time zones and display
 * formats cannot change them. Numbers are converted to plain text (85, not
 * 85.0). In the Status Date column, a number without a date format that
 * is a plausible Excel date (20000 to 80000, any time of day ignored) is
 * also converted to ISO text, so "46336" becomes "2026-11-10". The header
 * row is found as for CSV, and lines above it are listed in ignoredRows.
 * Throws ExportError when the workbook has no header row.
 */
export function readWorkbook(data: ArrayBuffer | Uint8Array): RawTable {
  return read.readWorkbook(data);
}

/**
 * Reads an export, choosing CSV or Excel by file name (.csv, .xlsx, .xls).
 * Throws ExportError for any other file type or for an empty file.
 */
export function readExport(fileName: string, data: ArrayBuffer | Uint8Array): RawTable {
  return read.readExport(fileName, data);
}

/**
 * Reads one Status Date cell.
 *
 * Accepts every common form, including "2026-11-10", "2026/11/10",
 * "12 Nov 2026", "Nov 12, 2026", "11/12/2026", "11-12-2026", "11.12.2026"
 * and "11/02/26", with or without a time after the date. Each date is read
 * on its own: a date that can be read two ways is read month first (US); a
 * date valid only day first, such as "25/11/2026", is read day first. A
 * two-digit year is read as 20xx. Impossible dates, such as "02/30/2026",
 * are invalid. Surrounding spaces are ignored.
 */
export function parseStatusDate(text: string): DateParseResult {
  return dates.parseStatusDate(text);
}

/**
 * Matches status text to a known status, ignoring capitalisation, spacing
 * and punctuation. A status within two characters of exactly one active
 * status is read as that status (for example "Assessment Complete" is
 * Assessment Completed). Closed statuses (Rejected, Hired, Withdrawn) must
 * match exactly, so a typo never closes an application ("Fired" is not
 * Hired). Returns null for a blank or unrecognised status.
 */
export function normaliseStatus(text: string): KnownStatus | null {
  return rules.normaliseStatus(text);
}

/**
 * Applies the rules in docs/definition-of-done.md to every row.
 *
 * Columns are matched by heading, in any order: an exact heading first,
 * otherwise by meaning (see recogniseHeading). "First Name" and "Last
 * Name" (or "Given Name" and "Surname" / "Family Name") together form
 * Candidate Name, first name first, joined by a space. If no heading is
 * exact and two or more headings mean the same column, a required column
 * (REQUIRED_COLUMNS) throws ExportError naming those headings, and an
 * optional column is treated as blank with the ambiguous_columns warning.
 * Throws ExportError naming every missing required column and listing the
 * headings found. A missing optional column gives the missing_columns
 * warning. Matching by meaning is silent. asOf is the as-of date, as ISO
 * text.
 *
 * Lines that are not candidate data are ignored and listed in
 * Analysis.ignoredRows, together with the reader's ignoredRows: a repeated
 * header line (its values are the column headings), and a line with no
 * email, no status and no status date and at most one other value (a title
 * or totals line). A row with more values than headers is repaired by
 * merging neighbouring values when exactly one merge makes the email, the
 * status and the status date valid; it is then listed in the repaired_rows
 * warning. Otherwise it gets the misaligned_row issue. Identical duplicates
 * are compared by meaning: dates as dates, scores as numbers, statuses as
 * recognised statuses. Rows describe the same application only when their
 * email, job title and candidate name all match.
 */
export function analyse(table: RawTable, asOf: string): Analysis {
  return rules.analyse(table, asOf);
}

/**
 * Recognises one column heading. Headings are compared ignoring
 * capitalisation, spacing and punctuation. Returns the column whose standard
 * name equals the heading (exact: true). Otherwise the heading is split into
 * whole words ("e-mail" counts as the word "email") and these steps are
 * tried in order; the first that applies decides (exact: false):
 * 1. contains "email" or "mail": email, unless it also contains "manager",
 *    "mgr" or "recruiter", in which case null;
 * 2. contains any of id, number, no, phone, mobile, address, location,
 *    city, country, source, note, notes, comment, comments, link, url: null;
 * 3. contains "status" or "stage" and a date word (date, changed, change,
 *    updated, update, since, modified, time, entered): statusDate;
 * 4. contains "date": null (for example "Applied Date");
 * 5. contains "status" or "stage": status;
 * 6. contains "manager" or "mgr", or the words "hiring lead": hiringManager;
 * 7. contains "score", "result", "grade", "rating" or "points":
 *    assessmentScore;
 * 8. contains "job", "position", "role", "vacancy", "opening" or
 *    "requisition": jobTitle;
 * 9. contains "name", "candidate" or "applicant": candidateName;
 * 10. otherwise null.
 * So "Last Updated" is not Status Date (it does not mention status or
 * stage), "Hiring Manager Email" and "Candidate ID" are not recognised, and
 * "Manager Name" is hiringManager.
 */
export function recogniseHeading(heading: string): { column: ColumnKey; exact: boolean } | null {
  return rules.recogniseHeading(heading);
}

/** The manager report as a complete, self-contained HTML document. */
export function renderManagerReportHtml(report: ManagerReport, analysis: Analysis): string {
  return render.renderManagerReportHtml(report, analysis);
}

/**
 * The office manager report as a complete, self-contained HTML document:
 * warnings, the row count by outcome, and the Please check list.
 */
export function renderOfficeManagerReportHtml(analysis: Analysis): string {
  return render.renderOfficeManagerReportHtml(analysis);
}

/** The email body as plain text, for the Copy button. */
export function renderEmailText(report: ManagerReport, analysis: Analysis): string {
  return render.renderEmailText(report, analysis);
}

/**
 * The email draft as an .eml file: an HTML message with an empty To line
 * and the header "X-Unsent: 1", so it opens as an unsent message in Outlook.
 * Never addressed to a candidate.
 */
export function renderEmailDraft(report: ManagerReport, analysis: Analysis): string {
  return render.renderEmailDraft(report, analysis);
}

/**
 * Every file in the "Download all" folder: for each hiring manager,
 * "<Manager>.html" and "<Manager>.eml", plus "Office manager.html".
 * Characters that are not allowed in Windows file names are removed.
 */
export function buildOutputFiles(analysis: Analysis): OutputFile[] {
  return download.buildOutputFiles(analysis);
}

/** Packs the files into one zip archive. */
export async function buildZip(files: OutputFile[]): Promise<Uint8Array> {
  return download.buildZip(files);
}

/** Name of the downloaded archive, for example "stuck-candidates-2026-11-30.zip". */
export function zipFileName(asOf: string): string {
  return download.zipFileName(asOf);
}

// Applies the rules in docs/definition-of-done.md to every row of an export.

import { daysBetween, formatLongDate, isIsoDate, parseStatusDate } from './dates';
import { ExportError } from './errors';
import { chooseColumns } from './headings';
import { collapseSpaces, comparisonKey, isBlank } from './text';
import {
  ACTIVE_STATUSES,
  ALWAYS_STUCK_STATUSES,
  CLOSED_STATUSES,
  COLUMNS,
  REQUIRED_COLUMNS,
  SCORE_EXPECTED_STATUSES,
  STUCK_AFTER_DAYS,
  type ActiveStatus,
  type Analysis,
  type Application,
  type ColumnKey,
  type Issue,
  type IssueCode,
  type KnownStatus,
  type ManagerReport,
  type Outcome,
  type OutcomeCounts,
  type RawTable,
  type Warning,
} from './types';
import { STATUS_WORDING, formatDays } from './wording';

/** Recognises one column heading; see recogniseHeading in index.ts. */
export { recogniseHeading } from './headings';

/** Exports older or newer than this many days trigger the coverage warnings. */
const COVERAGE_DAYS = 7;

const COLUMN_KEYS = Object.keys(COLUMNS) as ColumnKey[];
const REQUIRED_SET = new Set<ColumnKey>(REQUIRED_COLUMNS);

/** A status is corrected only when it has at least this many letters. */
const MIN_LETTERS_TO_CORRECT = 5;
/** A status is corrected only when it is this many characters or fewer from one active status. */
const MAX_STATUS_DISTANCE = 2;

/** Status text reduced to lower-case letters, so that spacing and punctuation are ignored. */
function statusKey(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}]+/gu, '');
}

const STATUS_BY_KEY = new Map<string, KnownStatus>(
  [...ACTIVE_STATUSES, ...CLOSED_STATUSES].map((s) => [statusKey(s), s]),
);
/** Only active statuses are corrected, so that a typo never closes an application. */
const ACTIVE_BY_KEY = new Map<string, ActiveStatus>(ACTIVE_STATUSES.map((s) => [statusKey(s), s]));
const CLOSED_SET = new Set<KnownStatus>(CLOSED_STATUSES);
const ALWAYS_STUCK_SET = new Set<KnownStatus>(ALWAYS_STUCK_STATUSES);
const SCORE_EXPECTED_SET = new Set<KnownStatus>(SCORE_EXPECTED_STATUSES);

/** Number of single-character insertions, deletions and substitutions that turn one text into the other. */
function levenshtein(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current[j] = Math.min(previous[j]! + 1, current[j - 1]! + 1, previous[j - 1]! + cost);
    }
    previous = current;
  }
  return previous[b.length]!;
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
  const key = statusKey(text);
  if (key === '') return null;
  const exact = STATUS_BY_KEY.get(key);
  if (exact !== undefined) return exact;
  if (key.length < MIN_LETTERS_TO_CORRECT) return null;
  const close = [...ACTIVE_BY_KEY].filter(([known]) => levenshtein(key, known) <= MAX_STATUS_DISTANCE);
  return close.length === 1 ? close[0]![1] : null;
}

function isClosed(status: KnownStatus | null): boolean {
  return status !== null && CLOSED_SET.has(status);
}

function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many;
}

/** "row 4", "rows 4 and 9", "rows 4, 9 and 12". */
function listRows(rows: number[]): string {
  const parts = rows.map(String);
  if (parts.length <= 1) return `row ${parts[0] ?? ''}`;
  return `rows ${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

function capitalise(text: string): string {
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
}

function sortedUnique(rows: number[]): number[] {
  return [...new Set(rows)].sort((a, b) => a - b);
}

function issue(code: IssueCode, message: string): Issue {
  return { code, message };
}

// ---------------------------------------------------------------- columns

interface ColumnLayout {
  /** Index of each known column in the row's cells, when present. */
  index: Partial<Record<ColumnKey, number>>;
  /** For a candidate name built from a first-name and a last-name column: their indexes. */
  nameParts: { first: number; last: number } | null;
  /** Optional columns that are absent or ambiguous; their values are treated as blank. */
  missing: ColumnKey[];
  /** Required columns that are absent. */
  missingRequired: ColumnKey[];
  /** Columns with two or more headings by meaning and none exact, with those headings. */
  ambiguous: { key: ColumnKey; headings: string[] }[];
  /** The heading used for each column found, as written in the file. */
  headings: Partial<Record<ColumnKey, string>>;
  /** Columns the tool does not use: their display name and index. */
  extras: { name: string; index: number }[];
}

function layoutColumns(table: RawTable): ColumnLayout {
  const choice = chooseColumns(table.headers);
  const heading = (i: number): string => collapseSpaces(table.headers[i] ?? '');
  const used = new Set<number>(Object.values(choice.index));
  if (choice.nameParts) {
    used.add(choice.nameParts.first);
    used.add(choice.nameParts.last);
  }

  const headings: Partial<Record<ColumnKey, string>> = {};
  for (const key of COLUMN_KEYS) {
    const i = choice.index[key];
    if (i !== undefined) headings[key] = heading(i);
  }
  if (choice.nameParts) headings.candidateName = `${heading(choice.nameParts.first)} + ${heading(choice.nameParts.last)}`;

  const extras: { name: string; index: number }[] = [];
  const usedNames = new Set<string>();
  let width = table.headers.length;
  for (const row of table.rows) if (row.cells.length > width) width = row.cells.length;
  for (let i = 0; i < width; i++) {
    if (used.has(i)) continue;
    const header = heading(i);
    // An unnamed column is kept only when some row has a value in it.
    if (header === '' && table.rows.every((r) => isBlank(r.cells[i] ?? ''))) continue;
    let name = header === '' ? `Unnamed column ${i + 1}` : header;
    if (usedNames.has(name.toLowerCase())) {
      let n = 2;
      while (usedNames.has(`${name} (${n})`.toLowerCase())) n++;
      name = `${name} (${n})`;
    }
    usedNames.add(name.toLowerCase());
    extras.push({ name, index: i });
  }

  const found = (k: ColumnKey): boolean => choice.index[k] !== undefined || (k === 'candidateName' && choice.nameParts !== null);
  const isRequired = (k: ColumnKey): boolean => REQUIRED_SET.has(k);
  const ambiguous = COLUMN_KEYS.filter((k) => choice.ambiguous[k] !== undefined).map((key) => ({
    key,
    headings: (choice.ambiguous[key] ?? []).map(heading),
  }));
  return {
    index: choice.index,
    nameParts: choice.nameParts,
    missing: COLUMN_KEYS.filter((k) => !isRequired(k) && !found(k)),
    missingRequired: REQUIRED_COLUMNS.filter((k) => !found(k) && choice.ambiguous[k] === undefined),
    ambiguous,
    headings,
    extras,
  };
}

/** "A", "A and B", "A, B and C". */
function listItems(items: string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

const quoted = (text: string): string => `"${text}"`;

/**
 * Stops the file when a required column is missing or ambiguous. The
 * message names each such column and the headings found, so that the office
 * manager can check the export.
 */
function checkRequiredColumns(layout: ColumnLayout, headers: string[]): void {
  const sentences: string[] = [];
  const missing = layout.missingRequired;
  if (missing.length > 0) {
    const names = listItems(missing.map((k) => quoted(COLUMNS[k])));
    const one = missing.length === 1;
    sentences.push(
      `The file has no ${names} ${plural(missing.length, 'column', 'columns')}. The tool needs ${one ? 'this column' : 'these columns'} to prepare the reports, so the file cannot be processed.`,
    );
  }
  for (const { key, headings } of layout.ambiguous) {
    if (!REQUIRED_SET.has(key)) continue;
    sentences.push(
      `The headings ${listItems(headings.map(quoted))} could each be the ${quoted(COLUMNS[key])} column, so the tool cannot tell which one to use and the file cannot be processed.`,
    );
  }
  if (sentences.length === 0) return;
  const found = headers.map((h) => collapseSpaces(h)).filter((h) => h !== '');
  sentences.push(
    found.length === 0
      ? 'The first row of the file has no column headings.'
      : `The column headings in the file are: ${listItems(found.map(quoted))}.`,
  );
  sentences.push(
    'Please check that you selected the applicant export from Discovered and that its first row contains the column names.',
  );
  throw new ExportError(sentences.join(' '));
}

// ---------------------------------------------------------------- lines and alignment

/** The most extra values a row may have and still be lined up by merging neighbouring values. */
const MAX_MERGED_EXTRA = 3;

/** Columns whose values decide whether a merge lines a row up. */
const ALIGNMENT_KEYS: ColumnKey[] = ['email', 'status', 'statusDate'];

/** Position just after the last non-blank cell, or 0 for a blank row. */
function valueEnd(cells: string[]): number {
  let end = cells.length;
  while (end > 0 && isBlank(cells[end - 1]!)) end--;
  return end;
}

/** A repeated header line: at least two values, each equal to its own column's heading. */
function isRepeatedHeader(cells: string[], headers: string[]): boolean {
  let values = 0;
  for (let i = 0; i < cells.length; i++) {
    if (isBlank(cells[i]!)) continue;
    if (comparisonKey(cells[i]!) !== comparisonKey(headers[i] ?? '')) return false;
    values++;
  }
  return values >= 2;
}

/** A title, note or totals line: no email, status or status date, and at most one other value. */
function isTitleLine(cells: string[], index: ColumnLayout['index']): boolean {
  const keyPositions = new Set(ALIGNMENT_KEYS.map((k) => index[k]).filter((i): i is number => i !== undefined));
  let others = 0;
  for (let i = 0; i < cells.length; i++) {
    if (isBlank(cells[i]!)) continue;
    if (keyPositions.has(i)) return false;
    others++;
  }
  return others <= 1;
}

/** True when the email, status and status date in these cells are plausible. */
function linesUp(cells: string[], index: ColumnLayout['index']): boolean {
  const value = (key: ColumnKey): string | undefined => {
    const i = index[key];
    return i === undefined ? undefined : (cells[i] ?? '').trim();
  };
  const email = value('email');
  if (email !== undefined && (!email.includes('@') || /\s/.test(email))) return false;
  const status = value('status');
  if (status === undefined || normaliseStatus(status) === null) return false;
  const date = value('statusDate');
  if (date !== undefined && parseStatusDate(date).kind === 'invalid') return false;
  return true;
}

type Alignment =
  | { kind: 'aligned'; cells: string[]; merged: boolean }
  | { kind: 'misaligned' };

/**
 * Lines up a row that has more values than there are headers, by merging
 * neighbouring values into one, joined by ", ". The merge is used only when
 * exactly one position gives a plausible email, status and status date.
 */
function alignRow(cells: string[], headerCount: number, index: ColumnLayout['index']): Alignment {
  const end = valueEnd(cells);
  const extra = end - headerCount;
  if (extra <= 0) return { kind: 'aligned', cells, merged: false };
  if (extra > MAX_MERGED_EXTRA) return { kind: 'misaligned' };

  let found: string[] | null = null;
  for (let p = 0; p + extra < end; p++) {
    const merged = cells.slice(p, p + extra + 1).map((c) => c.trim()).join(', ');
    const candidate = [...cells.slice(0, p), merged, ...cells.slice(p + extra + 1, end)];
    if (!linesUp(candidate, index)) continue;
    if (found !== null) return { kind: 'misaligned' };
    found = candidate;
  }
  return found === null ? { kind: 'misaligned' } : { kind: 'aligned', cells: found, merged: true };
}

/**
 * A row whose values cannot be matched to the columns. Its values are kept
 * as they stand, column by column, but it is listed for checking only: it is
 * not judged by the stuck rules and does not create a hiring manager.
 */
function misalignedRow(cells: string[], layout: ColumnLayout, rowNumber: number, asOf: string): Application {
  const app = readRow(cells, layout, rowNumber, asOf);
  const values = cells.slice(0, valueEnd(cells)).map((c) => collapseSpaces(c)).join(' | ');
  app.outcome = 'needs_check';
  app.issues = [
    issue(
      'misaligned_row',
      `This row has more values than there are column headings, so its values cannot be matched to the right columns: ${values}`,
    ),
  ];
  return app;
}

function isMisaligned(app: Application): boolean {
  return app.issues.some((i) => i.code === 'misaligned_row');
}

// ---------------------------------------------------------------- rows

function readRow(cells: string[], layout: ColumnLayout, rowNumber: number, asOf: string): Application {
  const get = (key: ColumnKey): string => {
    if (key === 'candidateName' && layout.nameParts) {
      // First name first, joined by a space; a blank part is left out.
      const { first, last } = layout.nameParts;
      return [cells[first] ?? '', cells[last] ?? ''].map((c) => c.trim()).filter((c) => c !== '').join(' ');
    }
    const i = layout.index[key];
    return i === undefined ? '' : (cells[i] ?? '').trim();
  };
  const extraColumns: Record<string, string> = {};
  for (const extra of layout.extras) extraColumns[extra.name] = (cells[extra.index] ?? '').trim();

  const statusText = get('status');
  const statusDateText = get('statusDate');
  const parsed = parseStatusDate(statusDateText);
  let statusDate: string | null = null;
  let daysInStatus: number | null = null;
  if (parsed.kind === 'valid') {
    const days = daysBetween(parsed.date, asOf);
    if (days >= 0) {
      statusDate = parsed.date;
      daysInStatus = days;
    }
  }

  return {
    rowNumber,
    candidateName: get('candidateName'),
    email: get('email'),
    jobTitle: get('jobTitle'),
    hiringManager: get('hiringManager'),
    statusText,
    status: normaliseStatus(statusText),
    statusDateText,
    statusDate,
    assessmentScore: get('assessmentScore'),
    extraColumns,
    daysInStatus,
    outcome: 'not_yet_stuck',
    reason: null,
    nextAction: null,
    issues: [],
    duplicateOfRow: null,
    supersededByRow: null,
    conflictsWithRows: [],
  };
}

/** A score written as a plain number, such as "85" or "85.0". */
const NUMERIC_SCORE = /^[+-]?(?:\d+\.?\d*|\.\d+)$/;

/**
 * Key that is equal for rows with the same meaning: dates are compared as
 * dates, scores as numbers and statuses as recognised statuses. Other values
 * are compared ignoring capitalisation and spacing.
 */
function duplicateKey(app: Application): string {
  const parsedDate = parseStatusDate(app.statusDateText);
  const score = app.assessmentScore.trim();
  return [
    comparisonKey(app.candidateName),
    comparisonKey(app.email),
    comparisonKey(app.jobTitle),
    comparisonKey(app.hiringManager),
    app.status ?? comparisonKey(app.statusText),
    parsedDate.kind === 'valid' ? parsedDate.date : comparisonKey(app.statusDateText),
    NUMERIC_SCORE.test(score) ? String(Number(score)) : comparisonKey(score),
  ].join('\u0000');
}

/** Data problems of an active row, apart from conflicting rows. */
function rowIssues(app: Application, asOf: string): Issue[] {
  const issues: Issue[] = [];
  if (isBlank(app.candidateName)) issues.push(issue('missing_candidate_name', 'The candidate name is missing.'));
  if (isBlank(app.email)) issues.push(issue('missing_email', 'The email address is missing.'));
  if (isBlank(app.jobTitle)) issues.push(issue('missing_job_title', 'The job title is missing.'));
  if (isBlank(app.hiringManager)) {
    issues.push(
      issue('missing_hiring_manager', 'No hiring manager is named, so this candidate is listed for the office manager.'),
    );
  }

  if (isBlank(app.statusText)) {
    issues.push(issue('missing_status', 'The status is missing, so the tool cannot tell whether the candidate is stuck.'));
  } else if (app.status === null) {
    issues.push(
      issue(
        'unknown_status',
        `The status "${collapseSpaces(app.statusText)}" is not recognised, so the tool cannot tell whether the candidate is stuck.`,
      ),
    );
  }

  const parsed = parseStatusDate(app.statusDateText);
  switch (parsed.kind) {
    case 'blank':
      issues.push(issue('missing_status_date', 'The status date is missing, so the number of days in this status is unknown.'));
      break;
    case 'invalid':
      issues.push(issue('invalid_status_date', `The status date "${parsed.text}" cannot be read as a date.`));
      break;
    case 'valid':
      if (app.statusDate === null) {
        issues.push(
          issue(
            'future_status_date',
            `The status date (${formatLongDate(parsed.date)}) is after the as-of date (${formatLongDate(asOf)}).`,
          ),
        );
      }
      break;
  }

  if (app.status !== null && SCORE_EXPECTED_SET.has(app.status) && isBlank(app.assessmentScore)) {
    issues.push(
      issue(
        'missing_assessment_score',
        `The assessment score is missing, although one is expected at the status "${app.status}".`,
      ),
    );
  }
  return issues;
}

/** Decides whether an active row is stuck and, if so, fills in the reason and next action. */
function applyStuckRule(app: Application): boolean {
  const status = app.status;
  if (status === null || isClosed(status)) return false;
  const active = status as ActiveStatus;
  const stuck = ALWAYS_STUCK_SET.has(active) || (app.daysInStatus !== null && app.daysInStatus >= STUCK_AFTER_DAYS);
  if (!stuck) return false;

  // The reason is exactly the agreed wording. When the days are unknown, the
  // reports show "days unknown" in their own column, not in the reason.
  const wording = STATUS_WORDING[active];
  app.reason = wording.reason(app.daysInStatus);
  app.nextAction = wording.nextAction;
  return true;
}

// ---------------------------------------------------------------- same application

interface Conflict {
  /** The other rows in the group, by row number. */
  rows: number[];
  /** True when the latest status date is shared; false when a row has no usable status date. */
  sharedLatestDate: boolean;
}

function conflictMessage(conflict: Conflict): string {
  const cause = conflict.sharedLatestDate
    ? 'the latest status date appears on more than one row'
    : 'not every one of these rows has a usable status date';
  return `The same candidate name, email address and job title appear on ${listRows(conflict.rows)} with different details. The tool cannot tell which row is current, because ${cause}. Please check which row is correct.`;
}

/**
 * Groups rows with the same email, job title and candidate name (rows with
 * a blank email, job title or name are left out). In each group of two or more, when every row has
 * a usable status date and one row has the latest date, the other rows are
 * marked superseded by it. Otherwise each active row in the group is
 * returned with the rows it conflicts with.
 */
function resolveSameApplicationRows(apps: Application[]): Map<Application, Conflict> {
  const groups = new Map<string, Application[]>();
  for (const app of apps) {
    if (isBlank(app.email) || isBlank(app.jobTitle) || isBlank(app.candidateName)) continue;
    const key = [app.email, app.jobTitle, app.candidateName].map(comparisonKey).join('\u0000');
    const group = groups.get(key);
    if (group) group.push(app);
    else groups.set(key, [app]);
  }

  const conflicts = new Map<Application, Conflict>();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    // statusDate is set only for a valid date that is not after the as-of date.
    const dated = group.every((a) => a.statusDate !== null);
    let latest: string | null = null;
    for (const app of group) {
      if (app.statusDate !== null && (latest === null || app.statusDate > latest)) latest = app.statusDate;
    }
    const atLatest = group.filter((a) => a.statusDate === latest);

    if (dated && atLatest.length === 1) {
      const current = atLatest[0]!;
      for (const app of group) {
        if (app === current) continue;
        app.outcome = 'superseded';
        app.supersededByRow = current.rowNumber;
      }
      continue;
    }

    for (const app of group) {
      if (isClosed(app.status)) continue;
      conflicts.set(app, {
        rows: group.filter((o) => o !== app).map((o) => o.rowNumber).sort((a, b) => a - b),
        sharedLatestDate: dated,
      });
    }
  }
  return conflicts;
}

// ---------------------------------------------------------------- reports

function compareStuck(a: Application, b: Application): number {
  if (a.daysInStatus === null && b.daysInStatus !== null) return -1;
  if (b.daysInStatus === null && a.daysInStatus !== null) return 1;
  if (a.daysInStatus !== null && b.daysInStatus !== null && a.daysInStatus !== b.daysInStatus) {
    return b.daysInStatus - a.daysInStatus;
  }
  return a.rowNumber - b.rowNumber;
}

function byRowNumber(a: Application, b: Application): number {
  return a.rowNumber - b.rowNumber;
}

function buildManagerReports(applications: Application[]): ManagerReport[] {
  const reports = new Map<string, ManagerReport>();
  for (const app of applications) {
    // A misaligned row's hiring manager is not known, so it creates no report.
    if (isBlank(app.hiringManager) || isMisaligned(app)) continue;
    const key = comparisonKey(app.hiringManager);
    let report = reports.get(key);
    if (!report) {
      report = { manager: app.hiringManager, stuck: [], needsCheck: [] };
      reports.set(key, report);
    }
    if (app.outcome === 'stuck') report.stuck.push(app);
    else if (app.outcome === 'needs_check') report.needsCheck.push(app);
  }
  const list = [...reports.values()];
  for (const report of list) {
    report.stuck.sort(compareStuck);
    report.needsCheck.sort(byRowNumber);
  }
  list.sort((a, b) => {
    const ka = comparisonKey(a.manager);
    const kb = comparisonKey(b.manager);
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });
  return list;
}

const COLUMN_LABEL = (key: ColumnKey): string => `"${COLUMNS[key]}"`;

function buildWarnings(
  totalRows: number,
  layout: ColumnLayout,
  applications: Application[],
  asOf: string,
  quoteRepairs: number[],
  mergedRows: number[],
): Warning[] {
  const warnings: Warning[] = [];
  if (totalRows === 0) {
    warnings.push({
      code: 'no_rows',
      message: 'The file has a header row but no applicant rows, so there is nothing to report.',
    });
  }
  const absent = layout.missing.filter((k) => !layout.ambiguous.some((a) => a.key === k));
  if (absent.length > 0) {
    const names = absent.map(COLUMN_LABEL).join(', ');
    warnings.push({
      code: 'missing_columns',
      message: `The file has no ${plural(absent.length, 'column', 'columns')} named ${names}. ${plural(absent.length, 'This value is', 'These values are')} treated as blank on every row.`,
    });
  }
  for (const { key, headings } of layout.ambiguous) {
    if (REQUIRED_SET.has(key)) continue;
    warnings.push({
      code: 'ambiguous_columns',
      message: `The headings ${listItems(headings.map(quoted))} could each be the ${COLUMN_LABEL(key)} column, so the tool cannot tell which one to use. This value is treated as blank on every row.`,
    });
  }
  if (layout.extras.length > 0) {
    const names = layout.extras.map((e) => `"${e.name}"`).join(', ');
    warnings.push({
      code: 'unrecognised_columns',
      message: `The file has ${plural(layout.extras.length, 'a column', 'columns')} the tool does not use: ${names}. ${plural(layout.extras.length, 'It does', 'They do')} not affect the results.`,
    });
  }

  if (quoteRepairs.length > 0 || mergedRows.length > 0) {
    const sentences: string[] = [];
    if (quoteRepairs.length > 0) {
      const one = quoteRepairs.length === 1;
      sentences.push(
        `${capitalise(listRows(sortedUnique(quoteRepairs)))} contained a quote mark that did not follow the CSV format. The tool read ${one ? 'it' : 'them'} as ordinary text; please check ${one ? "that row's" : "those rows'"} values.`,
      );
    }
    if (mergedRows.length > 0) {
      const one = mergedRows.length === 1;
      sentences.push(
        `${capitalise(listRows(mergedRows))} had more values than there are column headings, probably because a value contains a comma. The tool joined neighbouring values so that the email, status and status date line up; please check ${one ? "that row's" : "those rows'"} values.`,
      );
    }
    warnings.push({ code: 'repaired_rows', message: sentences.join(' ') });
  }

  let newest: number | null = null;
  let oldest: number | null = null;
  for (const app of applications) {
    // A misaligned row's status date is not known.
    if (app.daysInStatus === null || isMisaligned(app)) continue;
    if (newest === null || app.daysInStatus < newest) newest = app.daysInStatus;
    if (oldest === null || app.daysInStatus > oldest) oldest = app.daysInStatus;
  }
  if (newest !== null && newest > COVERAGE_DAYS) {
    warnings.push({
      code: 'stale_export',
      message: `The newest status date in the file is ${formatDays(newest)} before ${formatLongDate(asOf)}. The export may be out of date; please check that it is this week's export and that the as-of date is correct.`,
    });
  }
  if (oldest !== null && oldest <= COVERAGE_DAYS) {
    warnings.push({
      code: 'short_coverage',
      message: `No status date in the file is more than ${COVERAGE_DAYS} days before ${formatLongDate(asOf)}. The export may contain only recent applicants rather than every active application, so candidates who have waited longer may be missing.`,
    });
  }
  return warnings;
}

// ---------------------------------------------------------------- analyse

/**
 * Applies the rules in docs/definition-of-done.md to every row.
 *
 * Columns are matched by header name, ignoring capitalisation, extra
 * spaces and column order. asOf is the as-of date, as ISO
 * text. Throws ExportError when there is no Status column.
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
  if (!isIsoDate(asOf)) {
    throw new Error(`The as-of date must be a real date written as YYYY-MM-DD, not "${asOf}".`);
  }
  const headerLayout = layoutColumns({ headers: table.headers, rows: [] });
  checkRequiredColumns(headerLayout, table.headers);

  // Lines that are not candidate data are ignored. Rows with more values
  // than headers are lined up by merging values, or set aside for checking.
  const ignored = new Set<number>(table.ignoredRows ?? []);
  const kept: { rowNumber: number; cells: string[] | null }[] = [];
  const mergedRows: number[] = [];
  for (const row of table.rows) {
    if (isRepeatedHeader(row.cells, table.headers) || isTitleLine(row.cells, headerLayout.index)) {
      ignored.add(row.rowNumber);
      continue;
    }
    const alignment = alignRow(row.cells, table.headers.length, headerLayout.index);
    if (alignment.kind === 'misaligned') {
      kept.push({ rowNumber: row.rowNumber, cells: null });
      continue;
    }
    if (alignment.merged) mergedRows.push(row.rowNumber);
    kept.push({ rowNumber: row.rowNumber, cells: alignment.cells });
  }

  const aligned = kept.filter((r): r is { rowNumber: number; cells: string[] } => r.cells !== null);
  const layout = layoutColumns({ headers: table.headers, rows: aligned });
  const originalCells = new Map(table.rows.map((r) => [r.rowNumber, r.cells]));
  const applications = kept.map((r) =>
    r.cells === null
      ? misalignedRow(originalCells.get(r.rowNumber) ?? [], layout, r.rowNumber, asOf)
      : readRow(r.cells, layout, r.rowNumber, asOf),
  );
  const quoteRepairs = (table.repairedRows ?? []).filter((n) => !ignored.has(n));

  // Identical duplicates are set aside first.
  const firstByKey = new Map<string, number>();
  const unique: Application[] = [];
  for (const app of applications) {
    if (isMisaligned(app)) continue;
    const key = duplicateKey(app);
    const first = firstByKey.get(key);
    if (first !== undefined) {
      app.outcome = 'duplicate';
      app.duplicateOfRow = first;
      continue;
    }
    firstByKey.set(key, app.rowNumber);
    unique.push(app);
  }

  // Several rows for the same application (same email, job title and name),
  // including closed rows: the latest row replaces the older ones when it
  // can be told apart; otherwise every active row in the group is flagged.
  const conflicts = resolveSameApplicationRows(unique);

  // Closed applications, data problems and the outcome of each active row.
  const checked: Application[] = [];
  for (const app of unique) {
    if (app.outcome === 'superseded') continue;
    if (isClosed(app.status)) {
      app.outcome = 'closed';
      continue;
    }
    app.issues = rowIssues(app, asOf);
    const conflict = conflicts.get(app);
    if (conflict) {
      app.conflictsWithRows = conflict.rows;
      app.issues.push(issue('conflicting_rows', conflictMessage(conflict)));
    }
    checked.push(app);
  }
  for (const app of checked) {
    if (applyStuckRule(app)) app.outcome = 'stuck';
    else app.outcome = app.issues.length > 0 ? 'needs_check' : 'not_yet_stuck';
  }

  const counts: OutcomeCounts = {
    stuck: 0,
    needs_check: 0,
    not_yet_stuck: 0,
    closed: 0,
    duplicate: 0,
    superseded: 0,
  };
  for (const app of applications) counts[app.outcome satisfies Outcome]++;

  const needsCheck = [...checked, ...applications.filter(isMisaligned)]
    .filter((a) => a.issues.length > 0)
    .sort(byRowNumber);

  return {
    asOf,
    totalRows: applications.length,
    columns: {
      missing: layout.missing,
      headings: layout.headings,
      unrecognised: layout.extras.map((e) => e.name),
    },
    applications,
    ignoredRows: [...ignored].sort((a, b) => a - b),
    managerReports: buildManagerReports(applications),
    needsCheck,
    counts,
    warnings: buildWarnings(applications.length, layout, applications, asOf, quoteRepairs, mergedRows),
  };
}

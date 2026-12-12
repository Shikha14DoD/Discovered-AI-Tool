// Applies the rules in docs/definition-of-done.md to every row of an export.

import { daysBetween, formatLongDate, isIsoDate, parseStatusDate } from './dates';
import { ExportError } from './errors';
import { collapseSpaces, comparisonKey, isBlank } from './text';
import {
  ACTIVE_STATUSES,
  ALWAYS_STUCK_STATUSES,
  CLOSED_STATUSES,
  COLUMNS,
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

/** Exports older or newer than this many days trigger the coverage warnings. */
const COVERAGE_DAYS = 7;

const COLUMN_KEYS = Object.keys(COLUMNS) as ColumnKey[];

const STATUS_BY_KEY = new Map<string, KnownStatus>(
  [...ACTIVE_STATUSES, ...CLOSED_STATUSES].map((s) => [comparisonKey(s), s]),
);
const CLOSED_SET = new Set<KnownStatus>(CLOSED_STATUSES);
const ALWAYS_STUCK_SET = new Set<KnownStatus>(ALWAYS_STUCK_STATUSES);
const SCORE_EXPECTED_SET = new Set<KnownStatus>(SCORE_EXPECTED_STATUSES);

/**
 * Matches status text to a known status, ignoring capitalisation and extra
 * spaces. Returns null for a blank or unrecognised status.
 */
export function normaliseStatus(text: string): KnownStatus | null {
  return STATUS_BY_KEY.get(comparisonKey(text)) ?? null;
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

function issue(code: IssueCode, message: string): Issue {
  return { code, message };
}

// ---------------------------------------------------------------- columns

interface ColumnLayout {
  /** Index of each known column in the row's cells, when present. */
  index: Partial<Record<ColumnKey, number>>;
  missing: ColumnKey[];
  /** Columns the tool does not use: their display name and index. */
  extras: { name: string; index: number }[];
}

function layoutColumns(table: RawTable): ColumnLayout {
  const byKey = new Map<string, ColumnKey>(COLUMN_KEYS.map((k) => [comparisonKey(COLUMNS[k]), k]));
  const index: Partial<Record<ColumnKey, number>> = {};
  const extras: { name: string; index: number }[] = [];
  const usedNames = new Set<string>();

  let width = table.headers.length;
  for (const row of table.rows) if (row.cells.length > width) width = row.cells.length;
  for (let i = 0; i < width; i++) {
    const header = collapseSpaces(table.headers[i] ?? '');
    const key = byKey.get(header.toLowerCase());
    if (key !== undefined && index[key] === undefined) {
      index[key] = i;
      continue;
    }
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

  const missing = COLUMN_KEYS.filter((k) => index[k] === undefined);
  return { index, missing, extras };
}

// ---------------------------------------------------------------- rows

function readRow(cells: string[], layout: ColumnLayout, rowNumber: number, asOf: string): Application {
  const get = (key: ColumnKey): string => {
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
    conflictsWithRows: [],
  };
}

function duplicateKey(app: Application): string {
  return [
    app.candidateName,
    app.email,
    app.jobTitle,
    app.hiringManager,
    app.statusText,
    app.statusDateText,
    app.assessmentScore,
  ]
    .map(comparisonKey)
    .join('\u0000');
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
    case 'day_first':
      issues.push(
        issue(
          'day_first_status_date',
          `The status date "${parsed.text}" is a real date only if read day first. Dates with slashes are read month first (US), so the date has not been used.`,
        ),
      );
      break;
    case 'valid':
      if (app.statusDate === null) {
        issues.push(
          issue(
            'future_status_date',
            `The status date (${formatLongDate(parsed.date)}) is after the date counted to (${formatLongDate(asOf)}).`,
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

  const wording = STATUS_WORDING[active];
  let reason = wording.reason(app.daysInStatus);
  const unknown = formatDays(null);
  if (app.daysInStatus === null && !reason.includes(unknown)) reason = `${reason} (${unknown})`;
  app.reason = reason;
  app.nextAction = wording.nextAction;
  return true;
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
    if (isBlank(app.hiringManager)) continue;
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
): Warning[] {
  const warnings: Warning[] = [];
  if (totalRows === 0) {
    warnings.push({
      code: 'no_rows',
      message: 'The file has a header row but no applicant rows, so there is nothing to report.',
    });
  }
  if (layout.missing.length > 0) {
    const names = layout.missing.map(COLUMN_LABEL).join(', ');
    warnings.push({
      code: 'missing_columns',
      message: `The file has no ${plural(layout.missing.length, 'column', 'columns')} named ${names}. ${plural(layout.missing.length, 'This value is', 'These values are')} treated as blank on every row.`,
    });
  }
  if (layout.extras.length > 0) {
    const names = layout.extras.map((e) => `"${e.name}"`).join(', ');
    warnings.push({
      code: 'unrecognised_columns',
      message: `The file has ${plural(layout.extras.length, 'a column', 'columns')} the tool does not use: ${names}. ${plural(layout.extras.length, 'It does', 'They do')} not affect the results.`,
    });
  }

  let newest: number | null = null;
  let oldest: number | null = null;
  for (const app of applications) {
    if (app.daysInStatus === null) continue;
    if (newest === null || app.daysInStatus < newest) newest = app.daysInStatus;
    if (oldest === null || app.daysInStatus > oldest) oldest = app.daysInStatus;
  }
  if (newest !== null && newest > COVERAGE_DAYS) {
    warnings.push({
      code: 'stale_export',
      message: `The newest status date in the file is ${formatDays(newest)} before ${formatLongDate(asOf)}. The export may be out of date; please check that it is this week's export and that the date to count to is correct.`,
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
 * spaces and column order. asOf is the date days are counted to, as ISO
 * text. Throws ExportError when there is no Status column.
 */
export function analyse(table: RawTable, asOf: string): Analysis {
  if (!isIsoDate(asOf)) {
    throw new Error(`The date to count to must be a real date written as YYYY-MM-DD, not "${asOf}".`);
  }
  const layout = layoutColumns(table);
  if (layout.index.status === undefined) {
    throw new ExportError(
      'The file has no "Status" column, so the tool cannot tell which candidates are stuck. Please check that you selected the applicant export from Discovered and that its first row contains the column names.',
    );
  }

  const applications = table.rows.map((row) => readRow(row.cells, layout, row.rowNumber, asOf));

  // Duplicates and closed applications.
  const firstByKey = new Map<string, number>();
  const checked: Application[] = [];
  for (const app of applications) {
    const key = duplicateKey(app);
    const first = firstByKey.get(key);
    if (first !== undefined) {
      app.outcome = 'duplicate';
      app.duplicateOfRow = first;
      continue;
    }
    firstByKey.set(key, app.rowNumber);
    if (isClosed(app.status)) {
      app.outcome = 'closed';
      continue;
    }
    app.issues = rowIssues(app, asOf);
    checked.push(app);
  }

  // Rows with the same email and job title but different details.
  const groups = new Map<string, Application[]>();
  for (const app of checked) {
    if (isBlank(app.email) || isBlank(app.jobTitle)) continue;
    const key = `${comparisonKey(app.email)}\u0000${comparisonKey(app.jobTitle)}`;
    const group = groups.get(key);
    if (group) group.push(app);
    else groups.set(key, [app]);
  }
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    for (const app of group) {
      app.conflictsWithRows = group.filter((o) => o !== app).map((o) => o.rowNumber).sort((a, b) => a - b);
      app.issues.push(
        issue(
          'conflicting_rows',
          `The same email address and job title appear on ${listRows(app.conflictsWithRows)} with different details. Please check which row is correct.`,
        ),
      );
    }
  }

  // Outcome of each active row.
  for (const app of checked) {
    if (applyStuckRule(app)) app.outcome = 'stuck';
    else app.outcome = app.issues.length > 0 ? 'needs_check' : 'not_yet_stuck';
  }

  const counts: OutcomeCounts = { stuck: 0, needs_check: 0, not_yet_stuck: 0, closed: 0, duplicate: 0 };
  for (const app of applications) counts[app.outcome satisfies Outcome]++;

  const needsCheck = checked.filter((a) => a.issues.length > 0).sort(byRowNumber);

  return {
    asOf,
    totalRows: applications.length,
    columns: { missing: layout.missing, unrecognised: layout.extras.map((e) => e.name) },
    applications,
    managerReports: buildManagerReports(applications),
    needsCheck,
    counts,
    warnings: buildWarnings(applications.length, layout, applications, asOf),
  };
}

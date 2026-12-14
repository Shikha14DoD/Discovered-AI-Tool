// Shared types for the stuck-candidate tool.
//
// These types are the contract between the rules (src/core), the screen
// (src/ui) and the tests (tests/). The rules they describe are set out in
// docs/definition-of-done.md.

/** Statuses that still need action, in their canonical spelling. */
export const ACTIVE_STATUSES = [
  'New candidate',
  'Send Assessment',
  'Assessment Completed',
  'Interview Requested',
  'Interview Scheduled',
  'Offer Sent',
] as const;

/** Statuses that close an application. Closed rows are not listed or checked. */
export const CLOSED_STATUSES = ['Rejected', 'Hired', 'Withdrawn'] as const;

export type ActiveStatus = (typeof ACTIVE_STATUSES)[number];
export type ClosedStatus = (typeof CLOSED_STATUSES)[number];
export type KnownStatus = ActiveStatus | ClosedStatus;

/** Stuck at any age, as the customer described them. */
export const ALWAYS_STUCK_STATUSES: readonly ActiveStatus[] = [
  'Assessment Completed',
  'Interview Requested',
];

/** Stuck once the candidate has been in the status for this many calendar days. */
export const STUCK_AFTER_DAYS = 8;

/**
 * Statuses at which an assessment score is expected. A blank score at any
 * of these statuses is a data problem.
 */
export const SCORE_EXPECTED_STATUSES: readonly ActiveStatus[] = [
  'Assessment Completed',
  'Interview Requested',
  'Interview Scheduled',
  'Offer Sent',
];

/** The columns the tool understands, keyed by the name used in the code. */
export const COLUMNS = {
  candidateName: 'Candidate Name',
  email: 'Email',
  jobTitle: 'Job Title',
  hiringManager: 'Hiring Manager',
  status: 'Status',
  statusDate: 'Status Date',
  assessmentScore: 'Assessment Score',
} as const;

export type ColumnKey = keyof typeof COLUMNS;

/**
 * Columns without which the file is not processed (ExportError). The other
 * columns are optional: when absent they are treated as blank, with a warning.
 */
export const REQUIRED_COLUMNS: readonly ColumnKey[] = ['status', 'statusDate', 'hiringManager', 'candidateName'];

/** One data row as read from the export. */
export interface RawRow {
  /** Row number as the office manager sees it in Excel. The header is row 1. */
  rowNumber: number;
  /** Cell text, in the same order as RawTable.headers. */
  cells: string[];
}

/**
 * A table read from a CSV or Excel export.
 *
 * Every cell is text. Excel date cells are converted to ISO text
 * ("2026-11-10"), so they are never ambiguous. Completely blank rows are
 * left out.
 */
export interface RawTable {
  headers: string[];
  rows: RawRow[];
  /**
   * Row numbers the reader had to repair, for example where a stray quote
   * mark inside a CSV value would otherwise have swallowed the rows after
   * it. Empty or absent when nothing was repaired.
   */
  repairedRows?: number[];
  /**
   * Line numbers above the header row (titles or notes) that the reader
   * left out because they are not candidate data. Empty or absent when the
   * header is the first non-blank line.
   */
  ignoredRows?: number[];
}

/** The result of reading one Status Date cell. */
export type DateParseResult =
  /** A real calendar date, as ISO text ("2026-11-10"). */
  | { kind: 'valid'; date: string }
  /** The cell is empty or contains only spaces. */
  | { kind: 'blank' }
  /** Not a recognisable or real date, for example "TBD" or "02/30/2026". */
  | { kind: 'invalid'; text: string };

/**
 * What happened to a row. Every row has exactly one outcome, so the counts
 * always add up to the number of rows in the file.
 *
 * - stuck: meets a stuck rule. It may also have data problems.
 * - needs_check: not stuck, but has at least one data problem.
 * - not_yet_stuck: active, no data problems, not stuck yet.
 * - closed: Rejected, Hired or Withdrawn.
 * - duplicate: identical to an earlier row, so counted only once.
 * - superseded: an older row for the same application (same email and job
 *   title) replaced by a row with a later status date.
 */
export type Outcome = 'stuck' | 'needs_check' | 'not_yet_stuck' | 'closed' | 'duplicate' | 'superseded';

/** A data problem that sends a row to the Please check list. */
export type IssueCode =
  | 'missing_candidate_name'
  | 'missing_email'
  | 'missing_job_title'
  | 'missing_hiring_manager'
  | 'missing_status'
  | 'unknown_status'
  | 'missing_status_date'
  | 'invalid_status_date'
  | 'future_status_date'
  | 'missing_assessment_score'
  | 'conflicting_rows'
  /**
   * The row has more values than there are column headers and no single
   * merge of neighbouring values lines it up. It is not judged by the stuck
   * rules and does not create a hiring manager.
   */
  | 'misaligned_row';

export interface Issue {
  code: IssueCode;
  /** Plain-English explanation for the office manager. */
  message: string;
}

/** One row of the export, after the rules have been applied. */
export interface Application {
  rowNumber: number;

  /** Cell values with surrounding spaces removed. Blank when the cell or column is missing. */
  candidateName: string;
  email: string;
  jobTitle: string;
  hiringManager: string;
  /** The status as written in the export. */
  statusText: string;
  /** The recognised status, or null when blank or unrecognised. */
  status: KnownStatus | null;
  /** The status date as written in the export. */
  statusDateText: string;
  /** The status date as ISO text, or null when blank, invalid or in the future. */
  statusDate: string | null;
  assessmentScore: string;
  /** Values of columns the tool does not use, keyed by header. Kept, never dropped. */
  extraColumns: Record<string, string>;

  /** Calendar days from statusDate to the as-of date, or null when unknown. */
  daysInStatus: number | null;
  outcome: Outcome;
  /** Why the candidate is stuck. Set only when outcome is 'stuck'. */
  reason: string | null;
  /** Suggested next action. Set only when outcome is 'stuck'. */
  nextAction: string | null;
  /** Data problems. Empty for closed, duplicate and superseded rows. */
  issues: Issue[];
  /** For a duplicate row, the row number of the first identical row. */
  duplicateOfRow: number | null;
  /** For a superseded row, the row number of the row that replaced it. */
  supersededByRow: number | null;
  /**
   * Row numbers with the same email and job title but different details,
   * when the tool cannot tell which row is current. Empty otherwise.
   */
  conflictsWithRows: number[];
}

/** What one hiring manager receives. A candidate never appears in both lists. */
export interface ManagerReport {
  /** The manager's name as first written in the export. */
  manager: string;
  /**
   * Stuck candidates. Unknown days are listed first, then the longest wait
   * first, then by row number. Any data problems are shown alongside.
   */
  stuck: Application[];
  /** Candidates who are not stuck but have a data problem, by row number. */
  needsCheck: Application[];
}

export type WarningCode =
  /** The file has a header row but no data rows. */
  | 'no_rows'
  /** One or more optional columns are absent. Their values are treated as blank. */
  | 'missing_columns'
  /**
   * Two or more headings match the same optional column by meaning and none
   * matches exactly. The column is treated as blank; the message names them.
   */
  | 'ambiguous_columns'
  /** The file has columns the tool does not use. Their values are kept. */
  | 'unrecognised_columns'
  /** The newest status date is more than 7 days before the as-of date. */
  | 'stale_export'
  /** No status date is more than 7 days old: the file may cover only last week. */
  | 'short_coverage'
  /** The reader repaired one or more malformed rows; the message names them. */
  | 'repaired_rows';

export interface Warning {
  code: WarningCode;
  /** Plain-English explanation for the office manager. */
  message: string;
}

export type OutcomeCounts = Record<Outcome, number>;

/** The full result of applying the rules to one export. */
export interface Analysis {
  /** The as-of date: days in status are counted up to it, as ISO text. */
  asOf: string;
  /** Number of data rows read from the file. Equals the sum of counts. */
  totalRows: number;
  columns: {
    /**
     * Optional columns that were not found, or were ambiguous, and are
     * treated as blank. Required columns never appear here: a missing
     * required column stops the file with ExportError.
     */
    missing: ColumnKey[];
    /**
     * The heading used for each column found, as written in the file. A
     * candidate name built from two headings is shown as "First Name + Last
     * Name" (the two headings joined by " + "). Not shown to the user.
     */
    headings: Partial<Record<ColumnKey, string>>;
    /** Headers the tool does not use. */
    unrecognised: string[];
  };
  /** Every data row, in file order, including closed and duplicate rows. */
  applications: Application[];
  /**
   * Line numbers that are not candidate data and were ignored: lines above
   * the header, repeated header lines and title or totals lines. They are
   * not counted in totalRows and are not shown to the office manager.
   */
  ignoredRows: number[];
  /**
   * One report per hiring manager named anywhere in the file, including
   * managers with nothing to report, sorted by name. Names that differ only
   * in capitalisation or spacing are treated as the same manager.
   */
  managerReports: ManagerReport[];
  /**
   * The office manager's Please check list: every row that is not closed,
   * a duplicate or superseded, and has at least one issue, by row number. This includes
   * every row without a hiring manager.
   */
  needsCheck: Application[];
  counts: OutcomeCounts;
  warnings: Warning[];
}

/** One file in the "Download all" folder. */
export interface OutputFile {
  /** File name, for example "Dana Wu.html", "Dana Wu.eml" or "Office manager.html". */
  name: string;
  content: string;
  mimeType: string;
}

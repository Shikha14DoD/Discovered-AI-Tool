// Recognising column headings, exactly or by their meaning.
//
// Exports may name the columns differently, for example "Last Status
// Change" instead of "Status Date". The rules are set out in the section
// "Column headings" of docs/definition-of-done.md.

import { COLUMNS, type ColumnKey } from './types';

const COLUMN_KEYS = Object.keys(COLUMNS) as ColumnKey[];

/** A heading reduced to lower-case letters and digits, ignoring capitalisation, spacing and punctuation. */
function headingKey(heading: string): string {
  return heading.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

/** The whole words of a heading, in lower case. "e-mail" and "e mail" become "email". */
function headingWords(heading: string): string[] {
  return heading
    .toLowerCase()
    .replace(/\be[\s\-_.]*mail\b/gu, 'email')
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w !== '');
}

const EXACT = new Map<string, ColumnKey>(COLUMN_KEYS.map((k) => [headingKey(COLUMNS[k]), k]));

const NOT_USED_WORDS = [
  'id', 'number', 'no', 'phone', 'mobile', 'address', 'location', 'city', 'country',
  'source', 'note', 'notes', 'comment', 'comments', 'link', 'url',
];
const DATE_WORDS = ['date', 'changed', 'change', 'updated', 'update', 'since', 'modified', 'time', 'entered'];
const SCORE_WORDS = ['score', 'result', 'grade', 'rating', 'points'];
const JOB_WORDS = ['job', 'position', 'role', 'vacancy', 'opening', 'requisition'];
const NAME_WORDS = ['name', 'candidate', 'applicant'];

/**
 * Recognises one column heading. Returns the column whose standard name
 * equals the heading (exact: true), otherwise the column the heading means
 * (exact: false), or null when the heading is not one the tool uses. The
 * steps are those documented on recogniseHeading in index.ts.
 */
export function recogniseHeading(heading: string): { column: ColumnKey; exact: boolean } | null {
  const exact = EXACT.get(headingKey(heading));
  if (exact !== undefined) return { column: exact, exact: true };

  const words = headingWords(heading);
  if (words.length === 0) return null;
  const has = (...list: string[]): boolean => list.some((w) => words.includes(w));
  const byMeaning = (column: ColumnKey) => ({ column, exact: false });

  if (has('email', 'mail')) return has('manager', 'mgr', 'recruiter') ? null : byMeaning('email');
  if (has(...NOT_USED_WORDS)) return null;
  if (has('status', 'stage') && has(...DATE_WORDS)) return byMeaning('statusDate');
  if (has('date')) return null;
  if (has('status', 'stage')) return byMeaning('status');
  if (has('manager', 'mgr') || ` ${words.join(' ')} `.includes(' hiring lead ')) return byMeaning('hiringManager');
  if (has(...SCORE_WORDS)) return byMeaning('assessmentScore');
  if (has(...JOB_WORDS)) return byMeaning('jobTitle');
  if (has(...NAME_WORDS)) return byMeaning('candidateName');
  return null;
}

/**
 * True for a header line: it has a heading recognised as Status and at
 * least one other recognised heading. A title line such as "Application
 * status report" therefore does not count.
 */
export function isHeaderLine(cells: string[]): boolean {
  const recognised = cells.map((c) => recogniseHeading(c));
  const statusAt = recognised.findIndex((r) => r?.column === 'status');
  if (statusAt === -1) return false;
  return recognised.some((r, i) => i !== statusAt && r !== null);
}

/** Which part of a split name a heading holds: "First Name" or "Given Name", or "Last Name", "Surname" or "Family Name". */
function namePart(heading: string): 'first' | 'last' | null {
  const words = headingWords(heading);
  if (words.includes('surname')) return 'last';
  if (!words.includes('name')) return null;
  if (words.includes('first') || words.includes('given')) return 'first';
  if (words.includes('last') || words.includes('family')) return 'last';
  return null;
}

/** The headings chosen for each column. */
export interface ColumnChoice {
  /** Index of the heading used for each column, when one was chosen. */
  index: Partial<Record<ColumnKey, number>>;
  /** For a candidate name built from two headings: the first-name and last-name indexes. */
  nameParts: { first: number; last: number } | null;
  /** Columns with no exact heading and two or more headings by meaning: the indexes of those headings. */
  ambiguous: Partial<Record<ColumnKey, number[]>>;
}

/**
 * Chooses the heading for each column. An exact heading wins (the first,
 * if there are several). Otherwise the single heading that matches by
 * meaning is used. Two or more headings by meaning make the column
 * ambiguous. When no single heading gives the candidate name, a first-name
 * and a last-name heading together form it.
 */
export function chooseColumns(headers: string[]): ColumnChoice {
  const exact = new Map<ColumnKey, number[]>();
  const meaning = new Map<ColumnKey, number[]>();
  // Headings that may hold part of a split name: not recognised, or read as the name by meaning.
  const nameHeadings: number[] = [];
  headers.forEach((heading, i) => {
    const found = recogniseHeading(heading);
    if (found === null || (found.column === 'candidateName' && !found.exact)) nameHeadings.push(i);
    if (!found) return;
    const list = found.exact ? exact : meaning;
    list.set(found.column, [...(list.get(found.column) ?? []), i]);
  });

  const index: Partial<Record<ColumnKey, number>> = {};
  const ambiguous: Partial<Record<ColumnKey, number[]>> = {};
  let nameParts: ColumnChoice['nameParts'] = null;
  for (const key of COLUMN_KEYS) {
    const exactAt = exact.get(key) ?? [];
    if (exactAt.length > 0) {
      index[key] = exactAt[0]!;
      continue;
    }
    let candidates = meaning.get(key) ?? [];
    if (key === 'candidateName') {
      // A single whole-name heading wins; otherwise a first and a last name together.
      const whole = candidates.filter((i) => namePart(headers[i]!) === null);
      const first = nameHeadings.filter((i) => namePart(headers[i]!) === 'first');
      const last = nameHeadings.filter((i) => namePart(headers[i]!) === 'last');
      if (whole.length > 0) candidates = whole;
      else if (first.length === 1 && last.length === 1) {
        // "Surname" alone is not a name heading, so it is found here, not by meaning.
        nameParts = { first: first[0]!, last: last[0]! };
        continue;
      }
    }
    if (candidates.length === 1) index[key] = candidates[0]!;
    else if (candidates.length > 1) ambiguous[key] = candidates;
  }
  return { index, nameParts, ambiguous };
}

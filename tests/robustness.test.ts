import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import {
  ExportError,
  analyse,
  buildOutputFiles,
  readCsv,
  readExport,
  readWorkbook,
  renderEmailDraft,
  renderEmailText,
  renderManagerReportHtml,
  renderOfficeManagerReportHtml,
} from '../src/core';
import type { Analysis, RawTable } from '../src/core';
import {
  AS_OF,
  MESSY_CSV_PATH,
  SAMPLE_CSV_PATH,
  SAMPLE_XLSX_PATH,
  STANDARD_HEADERS,
  issueCodes,
  makeTable,
  person,
  readBytes,
  readText,
  reportFor,
  row,
  rowNumbers,
  rowsWithOutcome,
  sumCounts,
  warningCodes,
} from './helpers';

/** The "no row may be lost" invariants from the definition of done. */
function expectNoRowLost(a: Analysis, expectedRows: number): void {
  expect(a.totalRows).toBe(expectedRows);
  expect(a.applications).toHaveLength(expectedRows);
  expect(sumCounts(a)).toBe(expectedRows);
  const numbers = rowNumbers(a.applications);
  expect(new Set(numbers).size).toBe(numbers.length);
  // Ignored lines are never candidate rows.
  for (const n of a.ignoredRows) expect(numbers, `ignored line ${n}`).not.toContain(n);

  // Every stuck or Please check row with a manager is on that manager's report, once.
  const listed = new Map<number, number>();
  for (const report of a.managerReports) {
    for (const app of report.stuck) {
      expect(app.outcome).toBe('stuck');
      listed.set(app.rowNumber, (listed.get(app.rowNumber) ?? 0) + 1);
    }
    for (const app of report.needsCheck) {
      expect(app.outcome).toBe('needs_check');
      listed.set(app.rowNumber, (listed.get(app.rowNumber) ?? 0) + 1);
    }
  }
  for (const app of a.applications) {
    if (issueCodes(app).includes('misaligned_row')) {
      // Values in the wrong columns: never judged as stuck, and never on a stuck list.
      expect(app.outcome, `row ${app.rowNumber}`).toBe('needs_check');
      expect(listed.get(app.rowNumber) ?? 0, `row ${app.rowNumber}`).toBeLessThanOrEqual(1);
      continue;
    }
    const shouldBeListed =
      (app.outcome === 'stuck' || app.outcome === 'needs_check') && app.hiringManager.trim() !== '';
    expect(listed.get(app.rowNumber) ?? 0, `row ${app.rowNumber}`).toBe(shouldBeListed ? 1 : 0);
  }

  // The Please check list is exactly the active, non-duplicate, non-superseded rows with issues.
  const expectedCheck = a.applications
    .filter(
      (x) => x.outcome !== 'closed' && x.outcome !== 'duplicate' && x.outcome !== 'superseded' && x.issues.length > 0,
    )
    .map((x) => x.rowNumber);
  expect(rowNumbers(a.needsCheck)).toEqual(expectedCheck);
  for (const app of a.applications) {
    if (app.outcome === 'needs_check') expect(app.issues.length).toBeGreaterThan(0);
    if (app.outcome === 'not_yet_stuck') expect(app.issues).toEqual([]);
    if (app.outcome === 'closed' || app.outcome === 'duplicate' || app.outcome === 'superseded') {
      expect(app.issues, `row ${app.rowNumber}`).toEqual([]);
    }
  }

  // A superseded row points to the current row of the same application,
  // which has a usable date and is neither a duplicate nor superseded.
  const byNumber = new Map(a.applications.map((x) => [x.rowNumber, x]));
  const norm = (text: string) => text.trim().toLowerCase().replace(/\s+/g, ' ');
  const key = (x: { email: string; jobTitle: string; candidateName: string }) =>
    `${norm(x.email)}|${norm(x.jobTitle)}|${norm(x.candidateName)}`;
  for (const app of a.applications) {
    if (app.outcome !== 'superseded') {
      expect(app.supersededByRow, `row ${app.rowNumber}`).toBeNull();
      continue;
    }
    expect(app.reason, `row ${app.rowNumber}`).toBeNull();
    expect(app.conflictsWithRows, `row ${app.rowNumber}`).toEqual([]);
    const current = byNumber.get(app.supersededByRow ?? -1);
    expect(current, `row ${app.rowNumber}`).toBeDefined();
    if (current === undefined) continue;
    expect(current.outcome, `row ${current.rowNumber}`).not.toBe('superseded');
    expect(current.outcome, `row ${current.rowNumber}`).not.toBe('duplicate');
    expect(current.statusDate, `row ${current.rowNumber}`).not.toBeNull();
    expect(key(current), `row ${app.rowNumber}`).toBe(key(app));
    expect(current.email.trim(), `row ${app.rowNumber}`).not.toBe('');
    expect(current.jobTitle.trim(), `row ${app.rowNumber}`).not.toBe('');
    expect(current.candidateName.trim(), `row ${app.rowNumber}`).not.toBe('');
    expect(issueCodes(current), `row ${current.rowNumber}`).not.toContain('conflicting_rows');
  }
}

/** Per-row results that must not depend on column order or extra columns. */
function rowResults(a: Analysis) {
  return a.applications.map((x) => ({
    rowNumber: x.rowNumber,
    candidateName: x.candidateName,
    email: x.email,
    jobTitle: x.jobTitle,
    hiringManager: x.hiringManager,
    statusText: x.statusText,
    status: x.status,
    statusDateText: x.statusDateText,
    statusDate: x.statusDate,
    assessmentScore: x.assessmentScore,
    daysInStatus: x.daysInStatus,
    outcome: x.outcome,
    reason: x.reason,
    nextAction: x.nextAction,
    issues: issueCodes(x),
    duplicateOfRow: x.duplicateOfRow,
    supersededByRow: x.supersededByRow,
    conflictsWithRows: x.conflictsWithRows,
  }));
}

function reorderColumns(table: RawTable, order: number[], extra?: { header: string; at: number; value: (rowNumber: number) => string }): RawTable {
  const headers = order.map((i) => table.headers[i] ?? '');
  const rows = table.rows.map((r) => ({ rowNumber: r.rowNumber, cells: order.map((i) => r.cells[i] ?? '') }));
  if (extra !== undefined) {
    headers.splice(extra.at, 0, extra.header);
    for (const r of rows) r.cells.splice(extra.at, 0, extra.value(r.rowNumber));
  }
  return { headers, rows };
}

describe('column order and extra columns', () => {
  it('shuffled columns plus an unknown column give the same result as the original sample', () => {
    const original = readWorkbook(readBytes(SAMPLE_XLSX_PATH));
    const shuffled = reorderColumns(original, [4, 6, 0, 5, 3, 1, 2], {
      header: 'Source',
      at: 3,
      value: (n) => `Source ${n}`,
    });
    const a = analyse(original, AS_OF);
    const b = analyse(shuffled, AS_OF);
    expect(rowResults(b)).toEqual(rowResults(a));
    expect(b.counts).toEqual(a.counts);
    expect(rowNumbers(b.needsCheck)).toEqual(rowNumbers(a.needsCheck));
    expect(b.managerReports.map((r) => [r.manager, rowNumbers(r.stuck), rowNumbers(r.needsCheck)])).toEqual(
      a.managerReports.map((r) => [r.manager, rowNumbers(r.stuck), rowNumbers(r.needsCheck)]),
    );
    expect(b.columns.unrecognised).toEqual(['Source']);
    expect(warningCodes(b)).toEqual(['unrecognised_columns']);
    expect(row(b, 2).extraColumns).toEqual({ Source: 'Source 2' });
    expect(row(a, 2).extraColumns).toEqual({});
  });

  it('a shuffled CSV with renamed-case headers reads the same as the original', () => {
    const csvA = [
      'Candidate Name,Email,Job Title,Hiring Manager,Status,Status Date,Assessment Score',
      'Ana Ruiz,ana@example.com,Plumber,Dana Wu,Offer Sent,11/10/2026,80',
      'Ben Ode,ben@example.com,Plumber,Mike Torres,Assessment Completed,,',
    ].join('\n');
    const csvB = [
      'ASSESSMENT SCORE,status date,Extra,hiring manager,STATUS,job title,email,candidate name',
      '80,11/10/2026,x,Dana Wu,Offer Sent,Plumber,ana@example.com,Ana Ruiz',
      ',,y,Mike Torres,Assessment Completed,Plumber,ben@example.com,Ben Ode',
    ].join('\n');
    const a = analyse(readCsv(csvA), AS_OF);
    const b = analyse(readCsv(csvB), AS_OF);
    expect(rowResults(b)).toEqual(rowResults(a));
  });
});

describe('the sample under headings matched by meaning', () => {
  const MEANING: Record<string, string> = {
    'Candidate Name': 'Applicant',
    Email: 'E-mail Address',
    'Job Title': 'Position',
    'Hiring Manager': 'Manager',
    Status: 'Current Status',
    'Status Date': 'Last Status Change',
    'Assessment Score': 'Test Score',
  };
  const EXPECTED_HEADINGS = {
    candidateName: 'Applicant',
    email: 'E-mail Address',
    jobTitle: 'Position',
    hiringManager: 'Manager',
    status: 'Current Status',
    statusDate: 'Last Status Change',
    assessmentScore: 'Test Score',
  };

  const compare = (a: Analysis, b: Analysis) => {
    expect(rowResults(b)).toEqual(rowResults(a));
    expect(b.counts).toEqual(a.counts);
    expect(rowNumbers(b.needsCheck)).toEqual(rowNumbers(a.needsCheck));
    expect(b.managerReports.map((r) => [r.manager, rowNumbers(r.stuck), rowNumbers(r.needsCheck)])).toEqual(
      a.managerReports.map((r) => [r.manager, rowNumbers(r.stuck), rowNumbers(r.needsCheck)]),
    );
  };

  it('Excel, columns renamed and shuffled: exactly the same outcomes, no warning, headings recorded', () => {
    const original = readWorkbook(readBytes(SAMPLE_XLSX_PATH));
    const shuffled = reorderColumns(original, [4, 6, 0, 5, 3, 1, 2]);
    const renamed: RawTable = { ...shuffled, headers: shuffled.headers.map((h) => MEANING[h] ?? h) };
    expect(renamed.headers).toEqual([
      'Current Status',
      'Test Score',
      'Applicant',
      'Last Status Change',
      'Manager',
      'E-mail Address',
      'Position',
    ]);
    const a = analyse(original, AS_OF);
    const b = analyse(renamed, AS_OF);
    compare(a, b);
    expect(b.counts).toEqual({ stuck: 26, needs_check: 6, not_yet_stuck: 8, closed: 4, duplicate: 1, superseded: 2 });
    expect(b.warnings).toEqual([]);
    expect(b.columns.missing).toEqual([]);
    expect(b.columns.unrecognised).toEqual([]);
    expect(b.columns.headings).toEqual(EXPECTED_HEADINGS);
  });

  it('CSV, header line renamed and a title line above it: the same outcomes', () => {
    const text = readText(SAMPLE_CSV_PATH).replace(/\r\n/g, '\n');
    const [header, ...rest] = text.split('\n');
    const renamedHeader = (header ?? '')
      .split(',')
      .map((h) => MEANING[h] ?? h)
      .join(',');
    const csv = ['Application status report', renamedHeader, ...rest].join('\n');
    const b = analyse(readCsv(csv), AS_OF);
    const a = analyse(readCsv(text), AS_OF);
    expect(b.ignoredRows).toEqual([1]);
    expect(b.totalRows).toBe(47);
    expect(b.columns.headings).toEqual(EXPECTED_HEADINGS);
    expect(b.warnings).toEqual([]);
    // Every line is one further down, so compare outcomes by candidate in order.
    const outcomes = (x: Analysis) => x.applications.map((app) => [app.candidateName, app.outcome, issueCodes(app)]);
    expect(outcomes(b)).toEqual(outcomes(a));
    expect(b.counts).toEqual(a.counts);
  });
});

describe('the messy CSV fixture', () => {
  const load = () => analyse(readExport('messy-export.csv', readBytes(MESSY_CSV_PATH)), AS_OF);

  it('accounts for every row', () => {
    const a = load();
    expectNoRowLost(a, 16);
    expect(a.counts).toEqual({
      stuck: 6,
      needs_check: 4,
      not_yet_stuck: 2,
      closed: 2,
      duplicate: 1,
      superseded: 1,
    });
  });

  it('gives each row the expected outcome and issues', () => {
    const a = load();
    expect(rowsWithOutcome(a, 'stuck')).toEqual([2, 5, 11, 17, 18, 19]);
    expect(rowsWithOutcome(a, 'needs_check')).toEqual([6, 7, 10, 16]);
    expect(rowsWithOutcome(a, 'not_yet_stuck')).toEqual([3, 13]);
    expect(rowsWithOutcome(a, 'closed')).toEqual([8, 15]);
    expect(rowsWithOutcome(a, 'duplicate')).toEqual([9]);
    expect(rowsWithOutcome(a, 'superseded')).toEqual([12]);
    expect(row(a, 9).duplicateOfRow).toBe(2);
    // Ivy Chu: Send Assessment on 10 Nov (row 12), Offer Sent on 28 Nov (row 13, job in lower case).
    expect(row(a, 12).supersededByRow).toBe(13);
    expect(row(a, 13).conflictsWithRows).toEqual([]);

    const expected: Record<number, string[]> = {
      6: ['invalid_status_date'],
      7: ['unknown_status'],
      10: ['future_status_date', 'missing_hiring_manager'],
      11: ['missing_assessment_score', 'missing_email'],
      16: ['missing_status'],
      19: ['missing_assessment_score'],
    };
    for (const app of a.applications) {
      expect(issueCodes(app), `row ${app.rowNumber}`).toEqual(expected[app.rowNumber] ?? []);
    }
  });

  it('reads values, statuses and days correctly', () => {
    const a = load();
    expect(row(a, 2).daysInStatus).toBe(10);
    expect(row(a, 3).status).toBe('New candidate');
    expect(row(a, 3).daysInStatus).toBe(7);
    expect(row(a, 5).candidateName).toBe('Cara Öz');
    // 25/11/2026 is valid only day first, so it is read as 25 November.
    expect(row(a, 5).statusDate).toBe('2026-11-25');
    expect(row(a, 5).daysInStatus).toBe(5);
    expect(row(a, 6).candidateName).toBe('Dev "DJ" Patel');
    expect(row(a, 6).status).toBe('Offer Sent');
    expect(row(a, 13).daysInStatus).toBe(2);
    expect(row(a, 2).extraColumns).toEqual({ Notes: 'Called, no answer' });
    expect(row(a, 3).extraColumns).toEqual({ Notes: 'Line one\nLine two' });
  });

  it('reads the stray inch mark, the misspelled status and the dotted date on row 17', () => {
    const a = load();
    const lou = row(a, 17);
    expect(lou.candidateName).toBe('Lou Fox');
    expect(lou.extraColumns).toEqual({ Notes: 'Knows 3/4" copper' });
    expect(lou.statusText).toBe('Assessment Complete');
    expect(lou.status).toBe('Assessment Completed');
    expect(lou.statusDate).toBe('2026-11-02');
    expect(lou.daysInStatus).toBe(28);
    expect(lou.hiringManager).toBe('Mike Torres');
    expect(lou.assessmentScore).toBe('75');
  });

  it('re-reads the never-closed quote on row 18 as ordinary text, so row 19 is still its own row', () => {
    const a = load();
    const max = row(a, 18);
    expect(max.extraColumns).toEqual({ Notes: '"Prefers mornings' });
    expect(max.candidateName).toBe('Max Roy');
    expect(max.hiringManager).toBe('Zoe Park');
    expect(max.status).toBe('Offer Sent');
    expect(max.statusDate).toBe('2026-11-02'); // 11/02/26
    expect(max.daysInStatus).toBe(28);
    expect(max.assessmentScore).toBe('60');
    const nel = row(a, 19);
    expect(nel.candidateName).toBe('Nel Ash');
    expect(nel.status).toBe('Interview Requested');
    expect(nel.statusDate).toBe('2026-11-27');
  });

  it('groups managers and orders their lists', () => {
    const a = load();
    expect(a.managerReports.map((r) => r.manager)).toEqual(['Dana Wu', 'Mike Torres', 'Zoe Park']);
    expect(rowNumbers(reportFor(a, 'Dana Wu').stuck)).toEqual([2, 11]);
    expect(rowNumbers(reportFor(a, 'Dana Wu').needsCheck)).toEqual([16]);
    expect(rowNumbers(reportFor(a, 'Mike Torres').stuck)).toEqual([17, 5]);
    expect(rowNumbers(reportFor(a, 'Mike Torres').needsCheck)).toEqual([6, 7]);
    expect(rowNumbers(reportFor(a, 'Zoe Park').stuck)).toEqual([18, 19]);
    expect(reportFor(a, 'Zoe Park').needsCheck).toEqual([]);
    expect(rowNumbers(a.needsCheck)).toEqual([6, 7, 10, 11, 16, 19]);
  });

  it('warns about the unrecognised Notes column and names the repaired rows 17 and 18', () => {
    const a = load();
    expect(a.columns.missing).toEqual([]);
    expect(a.columns.unrecognised).toEqual(['Notes']);
    expect(warningCodes(a)).toEqual(['repaired_rows', 'unrecognised_columns']);
    const repaired = a.warnings.find((w) => w.code === 'repaired_rows');
    expect(repaired?.message).toMatch(/\b17\b/);
    expect(repaired?.message).toMatch(/\b18\b/);
  });
});

describe('a stray quote mark in a CSV value', () => {
  const csv = [
    'Candidate Name,Email,Job Title,Hiring Manager,Status,Status Date,Assessment Score,Notes',
    'Ana Ruiz,ana@example.com,Plumber,Dana Wu,Assessment Completed,2026-11-20,80,Knows 3/4" copper',
    'Ben Ode,ben@example.com,Plumber,Dana Wu,Offer Sent,2026-11-10,75,"Asked about pay, twice"',
    'Cara Oz,cara@example.com,Electrician,Mike Torres,New candidate,2026-11-28,,',
    'Dev Patel,dev@example.com,Electrician,Mike Torres,Rejected,2026-11-01,60,',
  ].join('\n') + '\n';

  it('swallows no rows: 4 rows, the Notes value kept, every candidate judged normally', () => {
    const a = analyse(readExport('stray.csv', new TextEncoder().encode(csv)), AS_OF);
    expectNoRowLost(a, 4);
    expect(row(a, 2).extraColumns).toEqual({ Notes: 'Knows 3/4" copper' });
    expect(row(a, 2).outcome).toBe('stuck');
    expect(row(a, 2).issues).toEqual([]);
    expect(row(a, 3).candidateName).toBe('Ben Ode');
    expect(row(a, 3).extraColumns).toEqual({ Notes: 'Asked about pay, twice' });
    expect(row(a, 3).daysInStatus).toBe(20);
    expect(row(a, 3).outcome).toBe('stuck');
    expect(row(a, 4).candidateName).toBe('Cara Oz');
    expect(row(a, 4).outcome).toBe('not_yet_stuck');
    expect(row(a, 5).candidateName).toBe('Dev Patel');
    expect(row(a, 5).outcome).toBe('closed');
    expect(rowNumbers(reportFor(a, 'Dana Wu').stuck)).toEqual([3, 2]);
    // The inch mark is a repair, and the warning names row 2.
    expect(warningCodes(a)).toEqual(['repaired_rows', 'unrecognised_columns']);
    expect(a.warnings.find((w) => w.code === 'repaired_rows')?.message).toMatch(/\b2\b/);
  });

  it('a stray quote opening a field does not swallow the next row, even when it has a quoted field', () => {
    const broken = [
      'Candidate Name,Email,Job Title,Hiring Manager,Status,Status Date,Assessment Score,Notes',
      'Ana Ruiz,ana@example.com,Plumber,Dana Wu,New candidate,2026-11-10,,"abc',
      'Ben Ode,ben@example.com,Plumber,Dana Wu,Hired,2026-11-20,70,"Smith, J"',
      'Cara Oz,cara@example.com,Plumber,Dana Wu,Offer Sent,2026-11-28,75,',
    ].join('\n') + '\n';
    const a = analyse(readExport('stray-open.csv', new TextEncoder().encode(broken)), AS_OF);
    expectNoRowLost(a, 3);
    expect(row(a, 2).extraColumns).toEqual({ Notes: '"abc' });
    expect(row(a, 2).daysInStatus).toBe(20);
    expect(row(a, 2).outcome).toBe('stuck');
    expect(row(a, 3).candidateName).toBe('Ben Ode');
    expect(row(a, 3).extraColumns).toEqual({ Notes: 'Smith, J' });
    expect(row(a, 3).outcome).toBe('closed');
    expect(row(a, 4).outcome).toBe('not_yet_stuck');
    const warning = a.warnings.find((w) => w.code === 'repaired_rows');
    expect(warning?.message).toMatch(/\b2\b/);
    expect(warning?.message).not.toMatch(/\b3\b/);
  });

  it('an unclosed quote is repaired, named in a warning, and the rows after it are judged normally', () => {
    const broken = [
      'Candidate Name,Email,Job Title,Hiring Manager,Status,Status Date,Assessment Score',
      'Ana Ruiz,ana@example.com,Plumber,Dana Wu,"Offer Sent,2026-11-10,80',
      'Ben Ode,ben@example.com,Plumber,Dana Wu,Interview Requested,2026-11-28,70',
      'Cara Oz,cara@example.com,Plumber,Dana Wu,New candidate,2026-11-28,',
    ].join('\n') + '\n';
    const a = analyse(readExport('broken.csv', new TextEncoder().encode(broken)), AS_OF);
    expectNoRowLost(a, 3);
    // The status cell is re-read with its quote as an ordinary character. Statuses
    // are compared on their letters only, so it is still read as Offer Sent.
    expect(row(a, 2).statusText).toBe('"Offer Sent');
    expect(row(a, 2).status).toBe('Offer Sent');
    expect(row(a, 2).statusDate).toBe('2026-11-10');
    expect(row(a, 2).daysInStatus).toBe(20);
    expect(row(a, 2).outcome).toBe('stuck');
    expect(row(a, 2).issues).toEqual([]);
    expect(row(a, 3).candidateName).toBe('Ben Ode');
    expect(row(a, 3).outcome).toBe('stuck');
    expect(row(a, 4).candidateName).toBe('Cara Oz');
    expect(row(a, 4).outcome).toBe('not_yet_stuck');
    expect(warningCodes(a)).toContain('repaired_rows');
    expect(a.warnings.find((w) => w.code === 'repaired_rows')?.message).toMatch(/\b2\b/);
  });
});

describe('the key example: an unquoted comma in a name', () => {
  it('"Lopez, Rosa" under the 7 standard headers is one candidate, stuck for Mike Torres, and named as repaired', () => {
    const csv =
      'Candidate Name,Email,Job Title,Hiring Manager,Status,Status Date,Assessment Score\n' +
      'Lopez, Rosa,rosa@x.com,Plumber,Mike Torres,Assessment Completed,2026-11-20,80\n';
    const a = analyse(readExport('lopez.csv', new TextEncoder().encode(csv)), AS_OF);
    expectNoRowLost(a, 1);
    expect(row(a, 2).candidateName).toBe('Lopez, Rosa');
    expect(row(a, 2).outcome).toBe('stuck');
    expect(a.managerReports.map((r) => r.manager)).toEqual(['Mike Torres']);
    expect(a.managerReports.some((r) => r.manager === 'Plumber')).toBe(false);
    expect(rowNumbers(reportFor(a, 'Mike Torres').stuck)).toEqual([2]);
    expect(warningCodes(a)).toContain('repaired_rows');
    expect(a.warnings.find((w) => w.code === 'repaired_rows')?.message).toMatch(/\b2\b/);
  });
});

describe('a pasted-together export with titles, a repeated header, a totals line and unquoted commas', () => {
  const HEADER = 'Candidate Name,Email,Job Title,Hiring Manager,Status,Status Date,Assessment Score';
  const csv = [
    'Discovered applicant export - generated 30 Nov 2026', // 1: above the header
    HEADER, // 2
    'Ana Kim,ana@x.com,Plumber,Dana Wu,Offer Sent,2026-11-10,80', // 3: stuck
    'Lopez, Rosa,rosa@x.com,Plumber,Mike Torres,Assessment Completed,2026-11-20,80', // 4: repaired
    HEADER, // 5: repeated header
    'Ben Ode,ben@x.com,Plumber,Mike Torres,New candidate,2026-11-28,,,', // 6: trailing blanks
    'Cy Diaz,cy@x.com,Plumber,Torres, Mike,Interview Requested,2026-11-20,70', // 7: misaligned
    'Dee Fox,dee@x.com,Plumber,Dana Wu,Rejected,2026-11-01,60', // 8: closed
    'Total: 5 candidates,,,,,,', // 9: totals line
  ].join('\n') + '\n';

  const load = () => analyse(readExport('pasted.csv', new TextEncoder().encode(csv)), AS_OF);

  it('counts only the five candidate rows and ignores the other lines without notice', () => {
    const a = load();
    expectNoRowLost(a, 5);
    expect(rowNumbers(a.applications)).toEqual([3, 4, 6, 7, 8]);
    expect([...a.ignoredRows].sort((x, y) => x - y)).toEqual([1, 5, 9]);
    expect(a.counts).toEqual({
      stuck: 2,
      needs_check: 1,
      not_yet_stuck: 1,
      closed: 1,
      duplicate: 0,
      superseded: 0,
    });
  });

  it('each candidate keeps their own values in the right fields', () => {
    const a = load();
    // Row 7 is misaligned; what it shows in its fields is not specified.
    expect([3, 4, 6, 8].map((n) => row(a, n).candidateName)).toEqual(['Ana Kim', 'Lopez, Rosa', 'Ben Ode', 'Dee Fox']);
    expect([3, 4, 6, 8].map((n) => row(a, n).status)).toEqual([
      'Offer Sent',
      'Assessment Completed',
      'New candidate',
      'Rejected',
    ]);
    expect(row(a, 4).email).toBe('rosa@x.com');
    expect(row(a, 4).hiringManager).toBe('Mike Torres');
    expect(row(a, 6).hiringManager).toBe('Mike Torres');
    expect(row(a, 6).issues).toEqual([]);
  });

  it('the misaligned row goes to Please check and creates no manager', () => {
    const a = load();
    expect(row(a, 7).outcome).toBe('needs_check');
    expect(issueCodes(row(a, 7))).toContain('misaligned_row');
    expect(rowNumbers(a.needsCheck)).toEqual([7]);
    expect(a.managerReports.map((r) => r.manager)).toEqual(['Dana Wu', 'Mike Torres']);
    expect(rowNumbers(reportFor(a, 'Dana Wu').stuck)).toEqual([3]);
    expect(rowNumbers(reportFor(a, 'Mike Torres').stuck)).toEqual([4]);
  });

  it('warns about the repaired row 4 only, and not about ignored lines', () => {
    const a = load();
    expect(warningCodes(a)).toEqual(['repaired_rows']);
    const message = a.warnings[0]?.message ?? '';
    expect(message).toMatch(/\b4\b/);
    for (const n of ['5', '9']) expect(message).not.toMatch(new RegExp(`\\b${n}\\b`));
  });
});

describe('the same export as an Excel file, with a title row and a numeric status date', () => {
  it('reads and judges it like the CSV', () => {
    const sheet = XLSX.utils.aoa_to_sheet([
      ['Discovered applicant export - generated 30 Nov 2026'],
      STANDARD_HEADERS,
      ['Ana Kim', 'ana@x.com', 'Plumber', 'Dana Wu', 'Offer Sent', 0, 80],
      ['Ben Ode', 'ben@x.com', 'Plumber', 'Dana Wu', 'New candidate', '2026-11-28', 75],
      ['Total: 2 candidates'],
    ]);
    sheet['F3'] = { t: 'n', v: 46336 }; // 10 November 2026, no date format
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, sheet, 'Sheet1');
    const bytes = new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer);
    const a = analyse(readExport('titled.xlsx', bytes), AS_OF);
    expectNoRowLost(a, 2);
    expect(rowNumbers(a.applications)).toEqual([3, 4]);
    expect([...a.ignoredRows].sort((x, y) => x - y)).toEqual([1, 5]);
    expect(row(a, 3).statusDate).toBe('2026-11-10');
    expect(row(a, 3).daysInStatus).toBe(20);
    expect(row(a, 3).outcome).toBe('stuck');
    expect(row(a, 4).outcome).toBe('not_yet_stuck');
    expect(a.warnings).toEqual([]);
  });
});

describe('empty and header-only files', () => {
  it('a header-only CSV gives a no_rows warning, zero counts and an office manager report', () => {
    const a = analyse(readCsv(STANDARD_HEADERS.join(',') + '\n'), AS_OF);
    expectNoRowLost(a, 0);
    expect(warningCodes(a)).toEqual(['no_rows']);
    const files = buildOutputFiles(a);
    expect(files.map((f) => f.name)).toEqual(['Office manager.html']);
  });

  it('a header-only workbook gives a no_rows warning', () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([STANDARD_HEADERS]), 'Sheet1');
    const bytes = new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer);
    const a = analyse(readExport('empty.xlsx', bytes), AS_OF);
    expect(warningCodes(a)).toEqual(['no_rows']);
    expect(a.totalRows).toBe(0);
  });

  it('an empty file is rejected with ExportError, not another error', () => {
    expect(() => readExport('export.csv', new TextEncoder().encode(''))).toThrow(ExportError);
    expect(() => readExport('export.csv', new TextEncoder().encode('\n \n\r\n'))).toThrow(ExportError);
  });

  it('a file without a Status column is rejected with ExportError', () => {
    const table = readCsv('Candidate Name,Email\nAna,ana@example.com\n');
    expect(() => analyse(table, AS_OF)).toThrow(ExportError);
  });
});

/** Deterministic pseudo-random numbers, so the large test is repeatable. */
function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

/** What the generator wrote on one line, by column. */
interface GeneratedRow {
  name: string;
  email: string;
  job: string;
  manager: string;
  status: string;
  date: string;
  score: string;
  source: string;
}

/**
 * Checks, independently of the tool's own reading, that every generated line
 * is an application whose values are in the right fields, so that a column
 * shift or a lost line would be caught.
 */
function expectGeneratedContent(a: Analysis, expected: Map<number, GeneratedRow>): void {
  expect(a.ignoredRows).toEqual([]);
  expect(rowNumbers(a.applications)).toEqual([...expected.keys()]);
  for (const app of a.applications) {
    const want = expected.get(app.rowNumber);
    if (want === undefined) continue;
    const label = `row ${app.rowNumber}`;
    expect(app.candidateName, label).toBe(want.name);
    expect(app.email, label).toBe(want.email);
    expect(app.jobTitle, label).toBe(want.job);
    expect(app.hiringManager, label).toBe(want.manager.trim());
    expect(app.statusText.trim(), label).toBe(want.status);
    expect(app.statusDateText.trim(), label).toBe(want.date);
    expect(app.assessmentScore, label).toBe(want.score);
    expect(app.extraColumns, label).toEqual({ Source: want.source });
    expect(issueCodes(app), label).not.toContain('misaligned_row');
  }
}

function generateLargeExport(rowCount: number): { csv: string; expected: Map<number, GeneratedRow> } {
  const expected = new Map<number, GeneratedRow>();
  let previousRow: GeneratedRow | null = null;
  const random = seeded(42);
  const pick = <T,>(items: readonly T[]): T => items[Math.floor(random() * items.length)] as T;
  const statuses = [
    'New candidate',
    'Send Assessment',
    'Assessment Completed',
    'Interview Requested',
    'Interview Scheduled',
    'Offer Sent',
    'Rejected',
    'Hired',
    'Withdrawn',
    'interview  scheduled',
    'On hold',
    '',
  ];
  const managers = Array.from({ length: 25 }, (_, i) => `Manager ${i + 1}`).concat(['', 'manager 1 ']);
  const jobs = ['Plumber', 'Electrician', 'Office Assistant', 'HVAC Technician', ''];
  const lines = ['Candidate Name,Email,Job Title,Hiring Manager,Status,Status Date,Assessment Score,Source'];
  let previous = '';
  for (let i = 0; i < rowCount; i++) {
    if (i > 0 && i % 97 === 0) {
      lines.push(previous); // exact duplicate
      if (previousRow !== null) expected.set(lines.length, previousRow);
      continue;
    }
    if (i % 503 === 0) {
      lines.push(''); // blank line, left out
    }
    const day = 1 + Math.floor(random() * 30);
    const dateFormats = [
      `2026-11-${String(day).padStart(2, '0')}`,
      `${day} Nov 2026`,
      `11/${day}/2026`,
      '',
      'TBD',
      '25/11/2026',
      '2026-12-25',
    ];
    const name = random() < 0.02 ? '' : `Candidate ${i}`;
    const email = random() < 0.02 ? '' : `c${Math.floor(random() * rowCount * 0.9)}@example.com`;
    const score = random() < 0.3 ? '' : String(Math.floor(random() * 100));
    const generated: GeneratedRow = {
      name,
      email,
      job: pick(jobs),
      manager: pick(managers),
      status: pick(statuses),
      date: pick(dateFormats),
      score,
      source: `src, ${i}`,
    };
    const line = [
      `"${generated.name}"`,
      generated.email,
      generated.job,
      generated.manager,
      generated.status,
      generated.date,
      generated.score,
      `"${generated.source}"`,
    ].join(',');
    lines.push(line);
    expected.set(lines.length, generated);
    previous = line;
    previousRow = generated;
  }
  return { csv: lines.join('\r\n') + '\r\n', expected };
}

describe('large files', () => {
  it('reads and analyses 12,000 CSV rows in under 5 seconds without losing a row', () => {
    const { csv, expected } = generateLargeExport(12_000);
    const started = performance.now();
    const table = readCsv(csv);
    const a = analyse(table, AS_OF);
    const files = buildOutputFiles(a);
    const elapsed = performance.now() - started;
    expect(table.rows).toHaveLength(12_000);
    expectNoRowLost(a, 12_000);
    expectGeneratedContent(a, expected);
    expect(a.counts.duplicate).toBeGreaterThan(100);
    expect(files.some((f) => f.name === 'Office manager.html')).toBe(true);
    expect(elapsed).toBeLessThan(5000);
  });

  it('reads and analyses a 10,500-row workbook in under 5 seconds', () => {
    const { csv, expected } = generateLargeExport(10_500);
    const table = readCsv(csv);
    const aoa: string[][] = [table.headers, ...table.rows.map((r) => r.cells)];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'Sheet1');
    const bytes = new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer);

    const started = performance.now();
    const a = analyse(readExport('big.xlsx', bytes), AS_OF);
    const elapsed = performance.now() - started;
    expectNoRowLost(a, 10_500);
    // The worksheet has no blank lines, so its rows are numbered 2, 3, 4, ... in order.
    const renumbered = new Map([...expected.values()].map((generated, i) => [i + 2, generated] as const));
    expectGeneratedContent(a, renumbered);
    expect(elapsed).toBeLessThan(5000);
  });

  it('2,000 different people sharing one placeholder email, job and date: fast, separate and none lost', () => {
    const lines = ['Candidate Name,Email,Job Title,Hiring Manager,Status,Status Date,Assessment Score'];
    for (let i = 0; i < 2000; i++) {
      lines.push(`Person ${i},noemail@company.com,Plumber,Dana Wu,Offer Sent,2026-11-10,80`);
    }
    const csv = lines.join('\n') + '\n';
    const started = performance.now();
    const a = analyse(readCsv(csv), AS_OF);
    const files = buildOutputFiles(a);
    const elapsed = performance.now() - started;
    expectNoRowLost(a, 2000);
    expect(a.counts.stuck).toBe(2000);
    expect(a.counts.superseded).toBe(0);
    expect(a.counts.duplicate).toBe(0);
    expect(a.applications.every((x) => x.conflictsWithRows.length === 0 && x.issues.length === 0)).toBe(true);
    expect(reportFor(a, 'Dana Wu').stuck).toHaveLength(2000);
    expect(new Set(a.applications.map((x) => x.candidateName)).size).toBe(2000);
    expect(files.map((f) => f.name).sort()).toEqual(['Dana Wu.eml', 'Dana Wu.html', 'Office manager.html']);
    expect(elapsed).toBeLessThan(5000);
  });

  it('2,000 copies of one row, differing only in an extra column, are fast duplicates', () => {
    const lines = ['Candidate Name,Email,Job Title,Hiring Manager,Status,Status Date,Assessment Score,Source'];
    for (let i = 0; i < 2000; i++) {
      lines.push(`Ana Kim,ana@company.com,Plumber,Dana Wu,Offer Sent,2026-11-10,80,line ${i}`);
    }
    const started = performance.now();
    const a = analyse(readCsv(lines.join('\n') + '\n'), AS_OF);
    const files = buildOutputFiles(a);
    const elapsed = performance.now() - started;
    // Identical apart from the extra column, so all but the first are duplicates.
    expectNoRowLost(a, 2000);
    expect(a.counts.duplicate).toBe(1999);
    expect(files.length).toBe(3);
    expect(elapsed).toBeLessThan(5000);
  });
});

describe('odd text', () => {
  const longValue = 'Very long job title '.repeat(600); // about 12,000 characters

  const oddRows = [
    person({ candidateName: '<script>alert("x")</script>', status: 'Assessment Completed' }),
    person({ candidateName: 'José Müller-Øster', hiringManager: 'Zoë Ångström', status: 'Interview Requested' }),
    person({ candidateName: '李小龙', jobTitle: '电工', status: 'Assessment Completed' }),
    person({ candidateName: '😀 Smiley', status: 'Assessment Completed', hiringManager: "O'Brien & Sons <HR>" }),
    person({ candidateName: 'Long Job', jobTitle: longValue.trim(), status: 'Assessment Completed' }),
    person({ candidateName: '=HYPERLINK("http://example.com")', status: 'Assessment Completed' }),
    person({ candidateName: 'Multi\nLine', status: 'Assessment Completed' }),
    person({ candidateName: 'Tab\there', status: 'On hold & <b>bold</b>' }),
  ];

  it('analyses odd values without failing and keeps them as written', () => {
    const a = analyse(makeTable(oddRows), AS_OF);
    expectNoRowLost(a, oddRows.length);
    expect(row(a, 2).candidateName).toBe('<script>alert("x")</script>');
    expect(row(a, 3).candidateName).toBe('José Müller-Øster');
    expect(row(a, 3).hiringManager).toBe('Zoë Ångström');
    expect(row(a, 4).candidateName).toBe('李小龙');
    expect(row(a, 5).candidateName).toBe('😀 Smiley');
    expect(row(a, 6).jobTitle).toBe(longValue.trim());
    expect(row(a, 9).statusText).toBe('On hold & <b>bold</b>');
    expect(issueCodes(row(a, 9))).toEqual(['unknown_status']);
    expect(rowsWithOutcome(a, 'stuck')).toEqual([2, 3, 4, 5, 6, 7, 8]);
  });

  it('renders every output for odd values without failing', () => {
    const a = analyse(makeTable(oddRows), AS_OF);
    expect(() => renderOfficeManagerReportHtml(a)).not.toThrow();
    for (const report of a.managerReports) {
      expect(() => renderManagerReportHtml(report, a)).not.toThrow();
      expect(() => renderEmailText(report, a)).not.toThrow();
      expect(() => renderEmailDraft(report, a)).not.toThrow();
    }
    const files = buildOutputFiles(a);
    for (const file of files) {
      expect(file.name).not.toMatch(/[<>:"/\\|?*]/);
      expect(file.content).not.toContain('<script>alert("x")</script>');
    }
  });

  it('reads odd text from a CSV file', () => {
    const csv =
      'Candidate Name,Status,Hiring Manager,Status Date\n' +
      '"<b>Ana</b> & ""Co""",Assessment Completed,Zoë Ångström,2026-11-20\n' +
      `"${'x'.repeat(20_000)}",Hired,,2026-11-20\n`;
    const a = analyse(readExport('odd.csv', new TextEncoder().encode(csv)), AS_OF);
    expect(row(a, 2).candidateName).toBe('<b>Ana</b> & "Co"');
    expect(row(a, 2).hiringManager).toBe('Zoë Ångström');
    expect(row(a, 3).candidateName).toHaveLength(20_000);
    expectNoRowLost(a, 2);
  });
});

describe('malformed tables never throw anything but ExportError', () => {
  // The four required columns, so that the oddities below are what is tested.
  const REQ = ['Candidate Name', 'Hiring Manager', 'Status', 'Status Date'];
  const base = ['Ana Kim', 'Dana Wu', 'Offer Sent', '2026-11-10'];
  const cases: [string, RawTable][] = [
    [
      'rows with more cells than headers',
      { headers: REQ, rows: [{ rowNumber: 2, cells: ['Ana Kim', 'Dana Wu', 'Hired', '2026-11-10', 'extra', 'more'] }] },
    ],
    ['a blank header', { headers: [...REQ, '', 'Email'], rows: [{ rowNumber: 2, cells: [...base, 'x', 'a@b.c'] }] }],
    [
      'a duplicated header',
      { headers: [...REQ, 'Email', 'Email'], rows: [{ rowNumber: 2, cells: [...base, 'a@b.c', 'b@c.d'] }] },
    ],
    [
      'a duplicated required header',
      { headers: [...REQ, 'Status'], rows: [{ rowNumber: 2, cells: [...base, 'Hired'] }] },
    ],
    ['a header with only spaces', { headers: ['  ', ...REQ], rows: [{ rowNumber: 2, cells: ['x', ...base] }] }],
    ['no headers at all', { headers: [], rows: [{ rowNumber: 2, cells: ['x', 'y'] }] }],
  ];

  for (const [label, table] of cases) {
    it(label, () => {
      let a: Analysis | null = null;
      try {
        a = analyse(table, AS_OF);
      } catch (error) {
        expect(error).toBeInstanceOf(ExportError);
      }
      if (a === null) return;
      expectNoRowLost(a, table.rows.length);
      expect(() => buildOutputFiles(a)).not.toThrow();
    });
  }

  it('a blank header and a header with only spaces are processed', () => {
    for (const [, table] of cases.filter(([label]) => label.includes('blank header') || label.includes('only spaces'))) {
      const a = analyse(table, AS_OF);
      expectNoRowLost(a, 1);
      expect(row(a, 2).outcome).toBe('stuck');
    }
  });

  it('rows with no cells are not candidate data: ignored, not counted', () => {
    const table: RawTable = {
      headers: ['Candidate Name', 'Hiring Manager', 'Status', 'Status Date'],
      rows: [{ rowNumber: 2, cells: [] }],
    };
    const a = analyse(table, AS_OF);
    expectNoRowLost(a, 0);
    expect(a.ignoredRows).toEqual([2]);
    expect(() => buildOutputFiles(a)).not.toThrow();
  });
});

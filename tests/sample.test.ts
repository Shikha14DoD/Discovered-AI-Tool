// Acceptance check on the real sample export (docs/definition-of-done.md),
// counted to 30 November 2026. The same checks run on the Excel file and on
// the CSV that Excel would save from it.

import { describe, expect, it } from 'vitest';
import { STATUS_WORDING, analyse, readCsv, readExport, readWorkbook } from '../src/core';
import type { ActiveStatus, Analysis, IssueCode } from '../src/core';
import { sampleAsCsv } from './fixtures/make-fixtures';
import {
  SAMPLE_CSV_PATH,
  SAMPLE_XLSX_PATH,
  issueCodes,
  readBytes,
  readText,
  reportFor,
  row,
  rowNumbers,
  rowsWithOutcome,
  sumCounts,
  warningCodes,
} from './helpers';

const AS_OF = '2026-11-30';

const EXPECTED_ISSUES: Record<number, IssueCode[]> = {
  2: ['missing_assessment_score'],
  3: ['missing_status_date'],
  4: ['missing_status_date', 'missing_assessment_score'],
  7: ['missing_assessment_score'],
  8: ['missing_hiring_manager'],
  10: ['missing_hiring_manager'],
  13: ['missing_assessment_score'],
  18: ['missing_hiring_manager'],
  20: ['missing_status_date'],
  21: ['missing_hiring_manager'],
  22: ['missing_hiring_manager'],
  28: ['missing_hiring_manager'],
  32: ['missing_hiring_manager'],
  35: ['missing_hiring_manager', 'missing_assessment_score'],
  40: ['missing_hiring_manager'],
  45: ['missing_hiring_manager', 'missing_status_date'],
  46: ['missing_status_date'],
};

const sources: [string, () => Analysis][] = [
  ['Excel', () => analyse(readWorkbook(readBytes(SAMPLE_XLSX_PATH)), AS_OF)],
  ['CSV', () => analyse(readExport('sample-export.csv', readBytes(SAMPLE_CSV_PATH)), AS_OF)],
];

for (const [label, load] of sources) {
  describe(`sample export (${label}), counted to 2026-11-30`, () => {
    it('has 47 rows and the agreed counts', () => {
      const a = load();
      expect(a.totalRows).toBe(47);
      expect(a.applications).toHaveLength(47);
      expect(a.counts).toEqual({
        stuck: 26,
        needs_check: 6,
        not_yet_stuck: 8,
        closed: 4,
        duplicate: 1,
        superseded: 2,
      });
      expect(sumCounts(a)).toBe(47);
      expect(a.asOf).toBe(AS_OF);
    });

    it('has no warnings, no ignored lines and no missing or unrecognised columns', () => {
      const a = load();
      expect(a.warnings).toEqual([]);
      expect(a.ignoredRows).toEqual([]);
      expect(a.columns.missing).toEqual([]);
      expect(a.columns.unrecognised).toEqual([]);
      expect(a.columns.headings).toEqual({
        candidateName: 'Candidate Name',
        email: 'Email',
        jobTitle: 'Job Title',
        hiringManager: 'Hiring Manager',
        status: 'Status',
        statusDate: 'Status Date',
        assessmentScore: 'Assessment Score',
      });
    });

    it('has exactly two manager reports: Dana Wu and Mike Torres', () => {
      const a = load();
      expect(a.managerReports.map((r) => r.manager)).toEqual(['Dana Wu', 'Mike Torres']);
    });

    it("Dana Wu's report: 14 stuck, longest wait first, and 1 to check", () => {
      const dana = reportFor(load(), 'Dana Wu');
      expect([...rowNumbers(dana.stuck)].sort((x, y) => x - y)).toEqual([
        2, 9, 14, 15, 20, 33, 34, 36, 37, 39, 41, 42, 43, 44,
      ]);
      // Unknown days first, then most days, then row number.
      expect(rowNumbers(dana.stuck)).toEqual([20, 2, 33, 44, 9, 43, 36, 37, 15, 39, 41, 42, 34, 14]);
      expect(rowNumbers(dana.needsCheck)).toEqual([46]);
    });

    it("Mike Torres's report: 6 stuck, longest wait first, and 1 to check", () => {
      const mike = reportFor(load(), 'Mike Torres');
      expect([...rowNumbers(mike.stuck)].sort((x, y) => x - y)).toEqual([3, 5, 7, 13, 26, 27]);
      expect(rowNumbers(mike.stuck)).toEqual([3, 13, 5, 7, 26, 27]);
      expect(rowNumbers(mike.needsCheck)).toEqual([4]);
    });

    it('superseded rows are on no manager report', () => {
      const a = load();
      for (const report of a.managerReports) {
        const listed = [...rowNumbers(report.stuck), ...rowNumbers(report.needsCheck)];
        expect(listed, report.manager).not.toContain(6);
        expect(listed, report.manager).not.toContain(25);
      }
    });

    it('6 stuck rows have no hiring manager', () => {
      const a = load();
      const noManagerStuck = a.applications.filter((x) => x.outcome === 'stuck' && x.hiringManager === '');
      expect(rowNumbers(noManagerStuck)).toEqual([10, 18, 21, 22, 32, 35]);
    });

    it('stuck rows are the agreed 26', () => {
      const a = load();
      expect(rowsWithOutcome(a, 'stuck')).toEqual([
        2, 3, 5, 7, 9, 10, 13, 14, 15, 18, 20, 21, 22, 26, 27, 32, 33, 34, 35, 36, 37, 39, 41, 42, 43, 44,
      ]);
    });

    it('needs_check, not_yet_stuck, closed, duplicate and superseded rows are the agreed ones', () => {
      const a = load();
      expect(rowsWithOutcome(a, 'needs_check')).toEqual([4, 8, 28, 40, 45, 46]);
      expect(rowsWithOutcome(a, 'not_yet_stuck')).toEqual([12, 16, 17, 19, 23, 24, 30, 48]);
      expect(rowsWithOutcome(a, 'closed')).toEqual([11, 29, 31, 38]);
      expect(rowsWithOutcome(a, 'duplicate')).toEqual([47]);
      expect(row(a, 47).duplicateOfRow).toBe(5);
      expect(row(a, 47).issues).toEqual([]);
      expect(rowsWithOutcome(a, 'superseded')).toEqual([6, 25]);
    });

    it('the office manager Please check list has the agreed 17 rows', () => {
      const a = load();
      expect(rowNumbers(a.needsCheck)).toEqual([
        2, 3, 4, 7, 8, 10, 13, 18, 20, 21, 22, 28, 32, 35, 40, 45, 46,
      ]);
    });

    it('each row has exactly the agreed issues', () => {
      const a = load();
      for (const app of a.applications) {
        const expected = [...(EXPECTED_ISSUES[app.rowNumber] ?? [])].sort();
        expect(issueCodes(app), `row ${app.rowNumber}`).toEqual(expected);
      }
    });

    it('rows 6 and 25 are superseded by the later rows 48 and 24, which are not yet stuck', () => {
      const a = load();
      // Rosa Lopez, Plumber: Interview Scheduled on 17 Nov (row 6), New candidate on 28 Nov (row 48).
      expect(row(a, 6).outcome).toBe('superseded');
      expect(row(a, 6).supersededByRow).toBe(48);
      expect(row(a, 48).outcome).toBe('not_yet_stuck');
      expect(row(a, 48).daysInStatus).toBe(2);
      // Tara Reyes, HVAC Technician: New candidate on 30 Nov (row 24), Offer Sent on 24 Nov (row 25).
      expect(row(a, 25).outcome).toBe('superseded');
      expect(row(a, 25).supersededByRow).toBe(24);
      expect(row(a, 24).outcome).toBe('not_yet_stuck');
      expect(row(a, 24).daysInStatus).toBe(0);
      for (const n of [6, 25]) {
        expect(row(a, n).issues, `row ${n}`).toEqual([]);
        expect(row(a, n).conflictsWithRows, `row ${n}`).toEqual([]);
        expect(row(a, n).reason, `row ${n}`).toBeNull();
        expect(row(a, n).nextAction, `row ${n}`).toBeNull();
      }
    });

    it('no other row is superseded, and no row is in conflict', () => {
      const a = load();
      for (const app of a.applications) {
        if (app.rowNumber !== 6 && app.rowNumber !== 25) {
          expect(app.supersededByRow, `row ${app.rowNumber}`).toBeNull();
        }
        expect(app.conflictsWithRows, `row ${app.rowNumber}`).toEqual([]);
        expect(issueCodes(app), `row ${app.rowNumber}`).not.toContain('conflicting_rows');
      }
      // Same email, different job: separate applications (Rosa Lopez row 7, Lena Lee rows 3, 21, 26).
      expect(row(a, 7).outcome).toBe('stuck');
      expect(row(a, 3).outcome).toBe('stuck');
    });

    it('counts days as agreed', () => {
      const a = load();
      expect(row(a, 2).candidateName).toBe('Kai Lopez');
      expect(row(a, 2).daysInStatus).toBe(20);
      expect(row(a, 3).daysInStatus).toBeNull();
      expect(row(a, 9).candidateName).toBe('Nia Brown');
      expect(row(a, 9).statusDate).toBe('2026-11-12');
      expect(row(a, 9).daysInStatus).toBe(18);
      expect(row(a, 35).candidateName).toBe('Pia Lee');
      expect(row(a, 35).daysInStatus).toBe(0);
      expect(row(a, 35).outcome).toBe('stuck');
      expect(row(a, 13).daysInStatus).toBe(19);
    });

    it('every stuck row has the agreed reason and next action; others have none', () => {
      const a = load();
      for (const app of a.applications) {
        if (app.outcome === 'stuck') {
          const status = app.status as ActiveStatus;
          expect(app.reason, `row ${app.rowNumber}`).toContain(STATUS_WORDING[status].reason(app.daysInStatus));
          expect(app.nextAction, `row ${app.rowNumber}`).toBe(STATUS_WORDING[status].nextAction);
        } else {
          expect(app.reason, `row ${app.rowNumber}`).toBeNull();
          expect(app.nextAction, `row ${app.rowNumber}`).toBeNull();
        }
      }
    });

    it('with asOf 2026-12-12 warns that the export is stale', () => {
      const table =
        label === 'Excel'
          ? readWorkbook(readBytes(SAMPLE_XLSX_PATH))
          : readCsv(readText(SAMPLE_CSV_PATH));
      const a = analyse(table, '2026-12-12');
      expect(warningCodes(a)).toContain('stale_export');
      expect(a.totalRows).toBe(47);
      expect(sumCounts(a)).toBe(47);
    });
  });
}

describe('sample export: Excel and CSV give the same analysis', () => {
  it('the CSV fixture is what Excel would save from the workbook', () => {
    expect(readText(SAMPLE_CSV_PATH).replace(/\r\n/g, '\n')).toBe(sampleAsCsv());
  });

  it('every row has the same outcome, dates, days, issues and lists', () => {
    const fromExcel = analyse(readWorkbook(readBytes(SAMPLE_XLSX_PATH)), AS_OF);
    const fromCsv = analyse(readCsv(readText(SAMPLE_CSV_PATH)), AS_OF);
    const strip = (a: Analysis) =>
      a.applications.map((x) => ({
        rowNumber: x.rowNumber,
        candidateName: x.candidateName,
        email: x.email,
        jobTitle: x.jobTitle,
        hiringManager: x.hiringManager,
        status: x.status,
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
    expect(strip(fromCsv)).toEqual(strip(fromExcel));
    expect(fromCsv.counts).toEqual(fromExcel.counts);
    expect(rowNumbers(fromCsv.needsCheck)).toEqual(rowNumbers(fromExcel.needsCheck));
    expect(fromCsv.managerReports.map((r) => [r.manager, rowNumbers(r.stuck), rowNumbers(r.needsCheck)])).toEqual(
      fromExcel.managerReports.map((r) => [r.manager, rowNumbers(r.stuck), rowNumbers(r.needsCheck)]),
    );
    expect(fromCsv.warnings.map((w) => w.code)).toEqual(fromExcel.warnings.map((w) => w.code));
  });
});

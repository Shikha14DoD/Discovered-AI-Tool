import { describe, expect, it } from 'vitest';
import {
  ACTIVE_STATUSES,
  ALWAYS_STUCK_STATUSES,
  CLOSED_STATUSES,
  ExportError,
  REQUIRED_COLUMNS,
  SCORE_EXPECTED_STATUSES,
  COLUMNS,
  STATUS_WORDING,
  analyse,
  recogniseHeading,
} from '../src/core';
import type { ActiveStatus, Analysis, Application, ColumnKey, RawTable } from '../src/core';
import {
  AS_OF,
  STANDARD_HEADERS,
  daysBefore,
  issueCodes,
  makeTable,
  person,
  reportFor,
  row,
  rowNumbers,
  sumCounts,
  warningCodes,
} from './helpers';
import type { RowSpec } from './helpers';

const TIMED_STATUSES = ACTIVE_STATUSES.filter((s) => !ALWAYS_STUCK_STATUSES.includes(s));

/** Analyses a single row (row 2) and returns its application. */
function one(spec: RowSpec, asOf = AS_OF): { app: Application; analysis: Analysis } {
  const analysis = analyse(makeTable([person(spec)]), asOf);
  return { app: row(analysis, 2), analysis };
}

function expectStuckWording(app: Application): void {
  const status = app.status as ActiveStatus;
  expect(app.outcome).toBe('stuck');
  // The reason is exactly the agreed wording. Unknown days are shown in the
  // reports' "Days in status" column, not added to the reason.
  expect(app.reason).toBe(STATUS_WORDING[status].reason(app.daysInStatus));
  expect(app.nextAction).toBe(STATUS_WORDING[status].nextAction);
}

describe('timed statuses: stuck at 8 or more days', () => {
  for (const status of TIMED_STATUSES) {
    describe(status, () => {
      it('is not stuck at exactly 7 days', () => {
        const { app } = one({ status, statusDate: daysBefore(AS_OF, 7) });
        expect(app.daysInStatus).toBe(7);
        expect(app.outcome).toBe('not_yet_stuck');
        expect(app.reason).toBeNull();
        expect(app.nextAction).toBeNull();
        expect(app.issues).toEqual([]);
      });

      it('is stuck at 8 days, with the agreed reason and next action', () => {
        const { app } = one({ status, statusDate: daysBefore(AS_OF, 8) });
        expect(app.daysInStatus).toBe(8);
        expect(app.reason).toBe(STATUS_WORDING[status].reason(8));
        expectStuckWording(app);
        expect(app.issues).toEqual([]);
      });

      it('is not stuck on the day itself (0 days)', () => {
        const { app } = one({ status, statusDate: AS_OF });
        expect(app.daysInStatus).toBe(0);
        expect(app.outcome).toBe('not_yet_stuck');
      });

      it('is stuck after a long time (120 days)', () => {
        const { app } = one({ status, statusDate: daysBefore(AS_OF, 120) });
        expect(app.daysInStatus).toBe(120);
        expect(app.outcome).toBe('stuck');
      });

      it('goes to Please check, not stuck, when the date is blank', () => {
        const { app } = one({ status, statusDate: '' });
        expect(app.outcome).toBe('needs_check');
        expect(app.daysInStatus).toBeNull();
        expect(app.statusDate).toBeNull();
        expect(issueCodes(app)).toEqual(['missing_status_date']);
      });
    });
  }

  it('reads every agreed date format when counting days', () => {
    const analysis = analyse(
      makeTable([
        person({ status: 'Offer Sent', statusDate: '2026-11-10' }),
        person({ status: 'Offer Sent', statusDate: '10 Nov 2026' }),
        person({ status: 'Offer Sent', statusDate: '10 November 2026' }),
        person({ status: 'Offer Sent', statusDate: '11/10/2026' }),
        person({ status: 'Offer Sent', statusDate: '  2026-11-10 ' }),
        person({ status: 'Offer Sent', statusDate: '2026/11/10' }),
        person({ status: 'Offer Sent', statusDate: '2026.11.10' }),
        person({ status: 'Offer Sent', statusDate: '11-10-2026' }),
        person({ status: 'Offer Sent', statusDate: '11.10.2026' }),
        person({ status: 'Offer Sent', statusDate: '11/10/26' }),
        person({ status: 'Offer Sent', statusDate: '10th November 2026' }),
        person({ status: 'Offer Sent', statusDate: 'Nov 10, 2026' }),
        person({ status: 'Offer Sent', statusDate: '2026-11-10 14:30' }),
      ]),
      AS_OF,
    );
    for (const app of analysis.applications) {
      expect(app.statusDate, `row ${app.rowNumber}`).toBe('2026-11-10');
      expect(app.daysInStatus, `row ${app.rowNumber}`).toBe(20);
      expect(app.outcome).toBe('stuck');
    }
  });

  it('keeps the status date text as written', () => {
    const { app } = one({ status: 'Offer Sent', statusDate: '11/10/2026' });
    expect(app.statusDateText).toBe('11/10/2026');
    expect(app.statusDate).toBe('2026-11-10');
  });

  it('counts calendar days across a month end, a year end and a daylight-saving change', () => {
    expect(one({ status: 'Offer Sent', statusDate: '2026-12-25' }, '2027-01-02').app.daysInStatus).toBe(8);
    expect(one({ status: 'Offer Sent', statusDate: '2026-10-25' }, '2026-11-02').app.daysInStatus).toBe(8);
    expect(one({ status: 'Offer Sent', statusDate: '2026-03-08' }, '2026-03-30').app.daysInStatus).toBe(22);
    expect(one({ status: 'Offer Sent', statusDate: '2026-02-21' }, '2026-03-01').app.daysInStatus).toBe(8);
  });
});

describe('statuses stuck at any age (Assessment Completed, Interview Requested)', () => {
  for (const status of ALWAYS_STUCK_STATUSES) {
    describe(status, () => {
      it('is stuck on the day itself (0 days)', () => {
        const { app } = one({ status, statusDate: AS_OF });
        expect(app.daysInStatus).toBe(0);
        expectStuckWording(app);
        expect(app.issues).toEqual([]);
      });

      it('is stuck at 3 days', () => {
        const { app } = one({ status, statusDate: daysBefore(AS_OF, 3) });
        expect(app.daysInStatus).toBe(3);
        expectStuckWording(app);
      });

      it('is stuck with unknown days and a Please check issue when the date is blank', () => {
        const { app, analysis } = one({ status, statusDate: '' });
        expect(app.daysInStatus).toBeNull();
        expectStuckWording(app);
        expect(issueCodes(app)).toEqual(['missing_status_date']);
        expect(rowNumbers(analysis.needsCheck)).toEqual([2]);
      });

      it('is stuck with unknown days when the date is in the future', () => {
        const { app } = one({ status, statusDate: daysBefore(AS_OF, -1) });
        expect(app.daysInStatus).toBeNull();
        expect(app.statusDate).toBeNull();
        expectStuckWording(app);
        expect(issueCodes(app)).toEqual(['future_status_date']);
      });

      it('reads a date valid only day first (25/11/2026) and counts its days, with no issue', () => {
        const { app } = one({ status, statusDate: '25/11/2026' });
        expect(app.statusDate).toBe('2026-11-25');
        expect(app.daysInStatus).toBe(5);
        expectStuckWording(app);
        expect(app.issues).toEqual([]);
      });

      it('is stuck with unknown days when the date cannot be read', () => {
        const { app } = one({ status, statusDate: 'TBD' });
        expect(app.daysInStatus).toBeNull();
        expect(app.statusDate).toBeNull();
        expectStuckWording(app);
        expect(issueCodes(app)).toEqual(['invalid_status_date']);
      });
    });
  }
});

describe('date problems on timed statuses', () => {
  it('a future date sends the row to Please check', () => {
    const { app } = one({ status: 'Offer Sent', statusDate: daysBefore(AS_OF, -1) });
    expect(app.outcome).toBe('needs_check');
    expect(app.statusDate).toBeNull();
    expect(app.daysInStatus).toBeNull();
    expect(issueCodes(app)).toEqual(['future_status_date']);
  });

  it('a date valid only day first (25/11/2026) is read as 25 November, with no issue', () => {
    const { app, analysis } = one({ status: 'Send Assessment', statusDate: '25/11/2026' });
    expect(app.statusDate).toBe('2026-11-25');
    expect(app.statusDateText).toBe('25/11/2026');
    expect(app.daysInStatus).toBe(5);
    expect(app.outcome).toBe('not_yet_stuck');
    expect(app.issues).toEqual([]);
    expect(analysis.needsCheck).toEqual([]);
  });

  it('a day-first date old enough to be stuck is stuck: 13/11/2026 is 17 days', () => {
    const { app } = one({ status: 'Offer Sent', statusDate: '13/11/2026' });
    expect(app.statusDate).toBe('2026-11-13');
    expect(app.daysInStatus).toBe(17);
    expectStuckWording(app);
  });

  it('an impossible date (02/30/2026) sends the row to Please check', () => {
    const { app } = one({ status: 'New candidate', statusDate: '02/30/2026' });
    expect(app.outcome).toBe('needs_check');
    expect(issueCodes(app)).toEqual(['invalid_status_date']);
  });

  it('a date impossible both ways round (31/02/2026) sends the row to Please check', () => {
    const { app } = one({ status: 'New candidate', statusDate: '31/02/2026' });
    expect(app.outcome).toBe('needs_check');
    expect(app.statusDate).toBeNull();
    expect(issueCodes(app)).toEqual(['invalid_status_date']);
  });

  it('a day-first date after the as-of date is in the future', () => {
    const { app } = one({ status: 'New candidate', statusDate: '15/12/2026' });
    expect(app.statusDate).toBeNull();
    expect(issueCodes(app)).toEqual(['future_status_date']);
  });

  it('reads each date on its own, with no detection across the file', () => {
    const analysis = analyse(
      makeTable([
        person({ status: 'Offer Sent', statusDate: '25/11/2026' }), // day first only
        person({ status: 'Offer Sent', statusDate: '11/12/2026' }), // both ways: month first
        person({ status: 'Offer Sent', statusDate: '13/11/2026' }), // day first only
        person({ status: 'Offer Sent', statusDate: '05/11/2026' }), // both ways: month first
      ]),
      AS_OF,
    );
    expect(analysis.applications.map((a) => a.statusDate)).toEqual([
      '2026-11-25',
      '2026-11-12',
      '2026-11-13',
      '2026-05-11',
    ]);
    expect(analysis.applications.every((a) => a.issues.length === 0)).toBe(true);
  });

  it('a date of today is not in the future', () => {
    const { app } = one({ status: 'New candidate', statusDate: AS_OF });
    expect(app.issues).toEqual([]);
    expect(app.statusDate).toBe(AS_OF);
  });
});

describe('closed statuses', () => {
  for (const status of CLOSED_STATUSES) {
    it(`${status} is closed, has no issues and is listed nowhere, even with missing data`, () => {
      const analysis = analyse(
        makeTable([
          person({ status, statusDate: daysBefore(AS_OF, 100), hiringManager: 'Dana Wu' }),
          person({
            status,
            candidateName: '',
            email: '',
            jobTitle: '',
            hiringManager: '',
            statusDate: 'TBD',
            assessmentScore: '',
          }),
        ]),
        AS_OF,
      );
      for (const app of analysis.applications) {
        expect(app.outcome).toBe('closed');
        expect(app.status).toBe(status);
        expect(app.issues).toEqual([]);
        expect(app.reason).toBeNull();
        expect(app.nextAction).toBeNull();
      }
      expect(analysis.needsCheck).toEqual([]);
      const dana = reportFor(analysis, 'Dana Wu');
      expect(dana.stuck).toEqual([]);
      expect(dana.needsCheck).toEqual([]);
      expect(analysis.counts.closed).toBe(2);
    });
  }

  it('recognises closed statuses whatever the capitalisation', () => {
    const analysis = analyse(
      makeTable([
        person({ status: 'rejected' }),
        person({ status: ' HIRED ' }),
        person({ status: 'withdrawn' }),
      ]),
      AS_OF,
    );
    expect(analysis.applications.map((a) => a.status)).toEqual(['Rejected', 'Hired', 'Withdrawn']);
    expect(analysis.counts.closed).toBe(3);
  });
});

describe('status spelling', () => {
  it('matches statuses ignoring capitalisation and extra spaces, keeping the text as written', () => {
    const analysis = analyse(
      makeTable([
        person({ status: 'interview scheduled', statusDate: daysBefore(AS_OF, 10) }),
        person({ status: '  OFFER   SENT ', statusDate: daysBefore(AS_OF, 10) }),
        person({ status: 'assessment completed', statusDate: AS_OF }),
        person({ status: 'New Candidate', statusDate: daysBefore(AS_OF, 10) }),
      ]),
      AS_OF,
    );
    expect(analysis.applications.map((a) => a.status)).toEqual([
      'Interview Scheduled',
      'Offer Sent',
      'Assessment Completed',
      'New candidate',
    ]);
    expect(row(analysis, 2).statusText).toBe('interview scheduled');
    expect(analysis.applications.every((a) => a.outcome === 'stuck')).toBe(true);
  });

  it('an unknown status is never stuck and goes to Please check', () => {
    const { app } = one({ status: 'On hold', statusDate: daysBefore(AS_OF, 60) });
    expect(app.outcome).toBe('needs_check');
    expect(app.status).toBeNull();
    expect(app.statusText).toBe('On hold');
    expect(app.reason).toBeNull();
    expect(issueCodes(app)).toEqual(['unknown_status']);
  });

  it('"Assessment Complete" is read as Assessment Completed, silently: stuck at any age, text kept, no issue', () => {
    const { app, analysis } = one({ status: 'Assessment Complete', statusDate: AS_OF });
    expect(app.status).toBe('Assessment Completed');
    expect(app.statusText).toBe('Assessment Complete');
    expect(app.daysInStatus).toBe(0);
    expectStuckWording(app);
    expect(app.issues).toEqual([]);
    expect(analysis.needsCheck).toEqual([]);
  });

  it('punctuation and close spellings of active statuses are read silently; closed statuses by exact letters', () => {
    const analysis = analyse(
      makeTable([
        person({ status: 'assessment-completed', statusDate: daysBefore(AS_OF, 1) }), // 2
        person({ status: 'Offer sent.', statusDate: daysBefore(AS_OF, 9) }), // 3
        person({ status: 'Interview Schedule', statusDate: daysBefore(AS_OF, 3) }), // 4
        person({ status: 'REJECTED', statusDate: daysBefore(AS_OF, 3) }), // 5
        person({ status: 'With-drawn', statusDate: daysBefore(AS_OF, 3), hiringManager: '' }), // 6
      ]),
      AS_OF,
    );
    expect(analysis.applications.map((a) => a.status)).toEqual([
      'Assessment Completed',
      'Offer Sent',
      'Interview Scheduled',
      'Rejected',
      'Withdrawn',
    ]);
    expect(analysis.applications.map((a) => a.statusText)).toEqual([
      'assessment-completed',
      'Offer sent.',
      'Interview Schedule',
      'REJECTED',
      'With-drawn',
    ]);
    expect(analysis.applications.map((a) => a.outcome)).toEqual([
      'stuck',
      'stuck',
      'not_yet_stuck',
      'closed',
      'closed',
    ]);
    for (const app of analysis.applications) expect(app.issues, `row ${app.rowNumber}`).toEqual([]);
    expect(analysis.needsCheck).toEqual([]);
  });

  it('"Fired" is not read as Hired: the row stays in Please check and is not counted as closed', () => {
    const { app, analysis } = one({ status: 'Fired', statusDate: daysBefore(AS_OF, 3) });
    expect(app.status).toBeNull();
    expect(app.statusText).toBe('Fired');
    expect(app.outcome).toBe('needs_check');
    expect(issueCodes(app)).toEqual(['unknown_status']);
    expect(analysis.counts.closed).toBe(0);
    expect(analysis.counts.needs_check).toBe(1);
    expect(rowNumbers(analysis.needsCheck)).toEqual([2]);
    expect(rowNumbers(reportFor(analysis, 'Dana Wu').needsCheck)).toEqual([2]);
  });

  it('a typo in a closed status never closes an application', () => {
    const analysis = analyse(
      makeTable([
        person({ status: 'Rejectd', statusDate: daysBefore(AS_OF, 3) }),
        person({ status: 'Withdrew', statusDate: daysBefore(AS_OF, 3) }),
        person({ status: 'Hiredd', statusDate: daysBefore(AS_OF, 3) }),
      ]),
      AS_OF,
    );
    for (const app of analysis.applications) {
      expect(app.status, `row ${app.rowNumber}`).toBeNull();
      expect(app.outcome, `row ${app.rowNumber}`).toBe('needs_check');
      expect(issueCodes(app), `row ${app.rowNumber}`).toEqual(['unknown_status']);
    }
    expect(analysis.counts.closed).toBe(0);
    expect(rowNumbers(analysis.needsCheck)).toEqual([2, 3, 4]);
  });

  it('a "Fired" row is checked for every data problem, unlike a closed row', () => {
    const analysis = analyse(makeTable([person({ status: 'Fired', statusDate: '', hiringManager: '' })]), AS_OF);
    expect(row(analysis, 2).outcome).toBe('needs_check');
    expect(issueCodes(row(analysis, 2))).toEqual(['missing_hiring_manager', 'missing_status_date', 'unknown_status']);
  });

  it('"Interview Invited" is not recognised: unknown_status, never stuck', () => {
    const { app } = one({ status: 'Interview Invited', statusDate: daysBefore(AS_OF, 30) });
    expect(app.status).toBeNull();
    expect(app.statusText).toBe('Interview Invited');
    expect(app.outcome).toBe('needs_check');
    expect(issueCodes(app)).toEqual(['unknown_status']);
  });

  it('"Hire" (fewer than 5 letters) is not recognised: unknown_status', () => {
    const { app } = one({ status: 'Hire', statusDate: daysBefore(AS_OF, 30) });
    expect(app.status).toBeNull();
    expect(app.outcome).toBe('needs_check');
    expect(issueCodes(app)).toEqual(['unknown_status']);
  });

  it('a corrected status that expects a score still needs one', () => {
    const { app } = one({ status: 'Interview Request', statusDate: AS_OF, assessmentScore: '' });
    expect(app.status).toBe('Interview Requested');
    expect(app.outcome).toBe('stuck');
    expect(issueCodes(app)).toEqual(['missing_assessment_score']);
  });

  it('a blank status is never stuck and goes to Please check', () => {
    for (const status of ['', '   ']) {
      const { app } = one({ status, statusDate: daysBefore(AS_OF, 60) });
      expect(app.outcome).toBe('needs_check');
      expect(app.status).toBeNull();
      expect(issueCodes(app)).toEqual(['missing_status']);
    }
  });
});

describe('missing fields', () => {
  const fields = [
    ['candidateName', 'missing_candidate_name'],
    ['email', 'missing_email'],
    ['jobTitle', 'missing_job_title'],
    ['hiringManager', 'missing_hiring_manager'],
  ] as const;

  for (const [field, code] of fields) {
    it(`a blank ${field} on a not-yet-stuck row gives ${code} and Please check`, () => {
      const { app, analysis } = one({ status: 'New candidate', statusDate: AS_OF, [field]: '' });
      expect(app.outcome).toBe('needs_check');
      expect(issueCodes(app)).toEqual([code]);
      expect(rowNumbers(analysis.needsCheck)).toEqual([2]);
    });

    it(`a blank ${field} (spaces only) on a stuck row keeps it stuck and adds ${code}`, () => {
      const { app, analysis } = one({
        status: 'Interview Scheduled',
        statusDate: daysBefore(AS_OF, 9),
        [field]: '   ',
      });
      expect(app.outcome).toBe('stuck');
      expect(issueCodes(app)).toEqual([code]);
      expect(rowNumbers(analysis.needsCheck)).toEqual([2]);
    });
  }

  it('a stuck row with a data problem stays on the manager list, in stuck only', () => {
    const { analysis } = one({
      status: 'Interview Scheduled',
      statusDate: daysBefore(AS_OF, 9),
      email: '',
    });
    const dana = reportFor(analysis, 'Dana Wu');
    expect(rowNumbers(dana.stuck)).toEqual([2]);
    expect(dana.needsCheck).toEqual([]);
  });

  it('a stuck row without a hiring manager is on no manager list but on the Please check list', () => {
    const { app, analysis } = one({
      status: 'Assessment Completed',
      statusDate: daysBefore(AS_OF, 2),
      hiringManager: '',
    });
    expect(app.outcome).toBe('stuck');
    expect(analysis.managerReports).toEqual([]);
    expect(rowNumbers(analysis.needsCheck)).toEqual([2]);
  });

  it('reports every problem on a row, not only the first', () => {
    const { app } = one({
      candidateName: '',
      email: '',
      jobTitle: '',
      hiringManager: '',
      status: 'Interview Scheduled',
      statusDate: '',
      assessmentScore: '',
    });
    expect(app.outcome).toBe('needs_check');
    expect(issueCodes(app)).toEqual(
      [
        'missing_candidate_name',
        'missing_email',
        'missing_job_title',
        'missing_hiring_manager',
        'missing_status_date',
        'missing_assessment_score',
      ].sort(),
    );
  });

  it('gives every issue a plain-English message', () => {
    const { app } = one({ candidateName: '', status: 'On hold', statusDate: 'TBD' });
    expect(app.issues.length).toBeGreaterThan(0);
    for (const issue of app.issues) expect(issue.message.trim().length).toBeGreaterThan(0);
  });

  it('removes surrounding spaces from cell values', () => {
    const { app } = one({
      candidateName: '  Ana Ruiz ',
      email: ' ana@example.com ',
      jobTitle: ' Plumber ',
      hiringManager: ' Dana Wu ',
      assessmentScore: ' 80 ',
    });
    expect(app.candidateName).toBe('Ana Ruiz');
    expect(app.email).toBe('ana@example.com');
    expect(app.jobTitle).toBe('Plumber');
    expect(app.hiringManager).toBe('Dana Wu');
    expect(app.assessmentScore).toBe('80');
  });
});

describe('assessment score', () => {
  for (const status of ACTIVE_STATUSES) {
    const expected = SCORE_EXPECTED_STATUSES.includes(status);
    it(`${status}: a blank score is ${expected ? '' : 'not '}a problem`, () => {
      const { app } = one({ status, statusDate: AS_OF, assessmentScore: '' });
      expect(issueCodes(app)).toEqual(expected ? ['missing_assessment_score'] : []);
    });
  }

  it('a score of 0 counts as present', () => {
    const { app } = one({ status: 'Offer Sent', statusDate: AS_OF, assessmentScore: '0' });
    expect(app.issues).toEqual([]);
  });

  it('an unknown status does not expect a score', () => {
    const { app } = one({ status: 'On hold', statusDate: AS_OF, assessmentScore: '' });
    expect(issueCodes(app)).toEqual(['unknown_status']);
  });
});

describe('duplicates', () => {
  it('an exact copy of an earlier row is a duplicate of that row, with no issues', () => {
    const original = person({ status: 'Send Assessment', statusDate: daysBefore(AS_OF, 10) });
    const analysis = analyse(makeTable([original, { ...original }]), AS_OF);
    expect(row(analysis, 2).outcome).toBe('stuck');
    expect(row(analysis, 2).duplicateOfRow).toBeNull();
    const dup = row(analysis, 3);
    expect(dup.outcome).toBe('duplicate');
    expect(dup.duplicateOfRow).toBe(2);
    expect(dup.issues).toEqual([]);
    expect(dup.conflictsWithRows).toEqual([]);
    expect(rowNumbers(reportFor(analysis, 'Dana Wu').stuck)).toEqual([2]);
    expect(analysis.counts).toEqual({
      stuck: 1,
      needs_check: 0,
      not_yet_stuck: 0,
      closed: 0,
      duplicate: 1,
      superseded: 0,
    });
  });

  it('ignores capitalisation, surrounding spaces and repeated spaces when comparing', () => {
    const original = person({
      candidateName: 'Ana Ruiz',
      email: 'ana@example.com',
      jobTitle: 'Office Assistant',
      hiringManager: 'Dana Wu',
      status: 'Offer Sent',
      statusDate: '2026-11-01',
      assessmentScore: '80',
    });
    const variant: RowSpec = {
      candidateName: ' ana  ruiz ',
      email: 'ANA@EXAMPLE.COM',
      jobTitle: 'office   assistant',
      hiringManager: 'DANA WU',
      status: 'offer sent',
      statusDate: ' 2026-11-01 ',
      assessmentScore: '80 ',
    };
    const analysis = analyse(makeTable([original, variant]), AS_OF);
    expect(row(analysis, 3).outcome).toBe('duplicate');
    expect(row(analysis, 3).duplicateOfRow).toBe(2);
    expect(row(analysis, 2).issues).toEqual([]);
  });

  it('ignores extra columns when comparing', () => {
    const headers = [...STANDARD_HEADERS, 'Source'];
    const original = person({ extra: { Source: 'Indeed' } });
    const copy = { ...original, extra: { Source: 'LinkedIn' } };
    const analysis = analyse(makeTable([original, copy], headers), AS_OF);
    expect(row(analysis, 3).outcome).toBe('duplicate');
  });

  it('every later copy points to the first row', () => {
    const original = person();
    const analysis = analyse(makeTable([original, person(), { ...original }, { ...original }]), AS_OF);
    expect(row(analysis, 4).duplicateOfRow).toBe(2);
    expect(row(analysis, 5).duplicateOfRow).toBe(2);
    expect(analysis.counts.duplicate).toBe(2);
  });

  it('a copy of a closed row is a duplicate', () => {
    const original = person({ status: 'Rejected' });
    const analysis = analyse(makeTable([original, { ...original }]), AS_OF);
    expect(row(analysis, 2).outcome).toBe('closed');
    expect(row(analysis, 3).outcome).toBe('duplicate');
  });

  it('a copy of a row with problems is a duplicate with no issues, and only the first is checked', () => {
    const original = person({ hiringManager: '', candidateName: '' });
    const analysis = analyse(makeTable([original, { ...original }]), AS_OF);
    expect(row(analysis, 2).outcome).toBe('needs_check');
    expect(row(analysis, 3).outcome).toBe('duplicate');
    expect(row(analysis, 3).issues).toEqual([]);
    expect(rowNumbers(analysis.needsCheck)).toEqual([2]);
  });

  it('a row that differs in any known field is not a duplicate', () => {
    const original = person({ status: 'Offer Sent', statusDate: '2026-11-01', assessmentScore: '80' });
    const analysis = analyse(
      makeTable([
        original,
        { ...original, email: 'someone.else@example.com' },
        { ...original, assessmentScore: '81' },
        { ...original, jobTitle: 'Electrician' },
      ]),
      AS_OF,
    );
    expect(analysis.counts.duplicate).toBe(0);
  });
});

/** Fields every superseded row must have, whatever its own data. */
function expectSuperseded(app: Application, byRow: number): void {
  expect(app.outcome, `row ${app.rowNumber}`).toBe('superseded');
  expect(app.supersededByRow, `row ${app.rowNumber}`).toBe(byRow);
  expect(app.issues, `row ${app.rowNumber}`).toEqual([]);
  expect(app.reason, `row ${app.rowNumber}`).toBeNull();
  expect(app.nextAction, `row ${app.rowNumber}`).toBeNull();
  expect(app.conflictsWithRows, `row ${app.rowNumber}`).toEqual([]);
  expect(app.duplicateOfRow, `row ${app.rowNumber}`).toBeNull();
}

/** Every manager report's row numbers, stuck and Please check together. */
function listedRows(analysis: Analysis): number[] {
  return analysis.managerReports.flatMap((r) => [...rowNumbers(r.stuck), ...rowNumbers(r.needsCheck)]);
}

const sorted = (numbers: number[]) => [...numbers].sort((x, y) => x - y);

describe('several rows for the same application: one row has the latest date', () => {
  it('Assessment Completed on 10 November then Rejected on 20 November: superseded and closed, nothing stuck', () => {
    const analysis = analyse(
      makeTable([
        person({ candidateName: 'Ann Same', email: 'sam@example.com', jobTitle: 'Plumber', status: 'Assessment Completed', statusDate: '2026-11-10' }),
        person({ candidateName: 'Ann Same', email: 'sam@example.com', jobTitle: 'Plumber', status: 'Rejected', statusDate: '2026-11-20' }),
      ]),
      AS_OF,
    );
    expectSuperseded(row(analysis, 2), 3);
    const current = row(analysis, 3);
    expect(current.outcome).toBe('closed');
    expect(current.issues).toEqual([]);
    expect(current.supersededByRow).toBeNull();
    expect(current.conflictsWithRows).toEqual([]);
    expect(analysis.counts).toEqual({
      stuck: 0,
      needs_check: 0,
      not_yet_stuck: 0,
      closed: 1,
      duplicate: 0,
      superseded: 1,
    });
    expect(analysis.needsCheck).toEqual([]);
    const dana = reportFor(analysis, 'Dana Wu');
    expect(dana.stuck).toEqual([]);
    expect(dana.needsCheck).toEqual([]);
  });

  it('Send Assessment on 5 November then Offer Sent on 28 November: the first is superseded, the second is judged', () => {
    const analysis = analyse(
      makeTable([
        person({ candidateName: 'Ann Same', email: 'ola@example.com', jobTitle: 'Electrician', status: 'Send Assessment', statusDate: '2026-11-05' }),
        person({ candidateName: 'Ann Same', email: 'ola@example.com', jobTitle: 'Electrician', status: 'Offer Sent', statusDate: '2026-11-28' }),
      ]),
      AS_OF,
    );
    expectSuperseded(row(analysis, 2), 3);
    const current = row(analysis, 3);
    expect(current.outcome).toBe('not_yet_stuck');
    expect(current.daysInStatus).toBe(2);
    expect(current.issues).toEqual([]);
    expect(current.conflictsWithRows).toEqual([]);
    expect(analysis.needsCheck).toEqual([]);
    expect(listedRows(analysis)).toEqual([]);
  });

  it('the latest row is judged normally: stuck when old enough, and listed once', () => {
    const analysis = analyse(
      makeTable([
        person({ candidateName: 'Ann Same', email: 'kit@example.com', jobTitle: 'Plumber', status: 'New candidate', statusDate: '2026-11-01' }),
        person({ candidateName: 'Ann Same', email: 'kit@example.com', jobTitle: 'Plumber', status: 'Interview Scheduled', statusDate: '2026-11-12' }),
      ]),
      AS_OF,
    );
    expectSuperseded(row(analysis, 2), 3);
    const current = row(analysis, 3);
    expect(current.daysInStatus).toBe(18);
    expectStuckWording(current);
    expect(current.issues).toEqual([]);
    expect(rowNumbers(reportFor(analysis, 'Dana Wu').stuck)).toEqual([3]);
    expect(reportFor(analysis, 'Dana Wu').needsCheck).toEqual([]);
  });

  it('the latest row keeps its own data problems, but gets no conflicting_rows issue', () => {
    const analysis = analyse(
      makeTable([
        person({ candidateName: 'Ann Same', email: 'lu@example.com', jobTitle: 'Plumber', status: 'Send Assessment', statusDate: '2026-11-01' }),
        person({
          candidateName: 'Ann Same',
          email: 'lu@example.com',
          jobTitle: 'Plumber',
          status: 'Offer Sent',
          statusDate: '2026-11-27',
          assessmentScore: '',
          hiringManager: '',
        }),
      ]),
      AS_OF,
    );
    expectSuperseded(row(analysis, 2), 3);
    expect(row(analysis, 3).outcome).toBe('needs_check');
    expect(issueCodes(row(analysis, 3))).toEqual(['missing_assessment_score', 'missing_hiring_manager']);
    expect(rowNumbers(analysis.needsCheck)).toEqual([3]);
  });

  it('the latest row can come before the older row in the file', () => {
    const analysis = analyse(
      makeTable([
        person({ candidateName: 'Ann Same', email: 'mo@example.com', jobTitle: 'Plumber', status: 'New candidate', statusDate: '2026-11-28' }),
        person({ candidateName: 'Ann Same', email: 'mo@example.com', jobTitle: 'Plumber', status: 'Assessment Completed', statusDate: '2026-11-03' }),
      ]),
      AS_OF,
    );
    expectSuperseded(row(analysis, 3), 2);
    expect(row(analysis, 2).outcome).toBe('not_yet_stuck');
    expect(row(analysis, 2).supersededByRow).toBeNull();
  });

  it('a closed row can be superseded by a later active row, which is then judged', () => {
    const analysis = analyse(
      makeTable([
        person({ candidateName: 'Ann Same', email: 'ned@example.com', jobTitle: 'Plumber', status: 'Rejected', statusDate: '2026-11-01' }),
        person({ candidateName: 'Ann Same', email: 'ned@example.com', jobTitle: 'Plumber', status: 'New candidate', statusDate: '2026-11-20' }),
      ]),
      AS_OF,
    );
    expectSuperseded(row(analysis, 2), 3);
    expect(row(analysis, 3).daysInStatus).toBe(10);
    expectStuckWording(row(analysis, 3));
    expect(row(analysis, 3).issues).toEqual([]);
    expect(analysis.counts.closed).toBe(0);
  });

  it('a group of only closed rows: the older is superseded and the latest is closed', () => {
    const analysis = analyse(
      makeTable([
        person({ candidateName: 'Ann Same', email: 'oz@example.com', jobTitle: 'Plumber', status: 'Rejected', statusDate: '2026-11-01' }),
        person({ candidateName: 'Ann Same', email: 'oz@example.com', jobTitle: 'Plumber', status: 'Hired', statusDate: '2026-11-20' }),
      ]),
      AS_OF,
    );
    expectSuperseded(row(analysis, 2), 3);
    expect(row(analysis, 3).outcome).toBe('closed');
    expect(row(analysis, 3).issues).toEqual([]);
  });

  it('a group of three rows: both older rows point to the latest, wherever it is in the file', () => {
    const base = { candidateName: 'Ann Same', email: 'pat@example.com', jobTitle: 'HVAC Technician' };
    const analysis = analyse(
      makeTable([
        person({ ...base, status: 'New candidate', statusDate: '2026-11-02' }), // 2
        person({ ...base, status: 'Offer Sent', statusDate: '2026-11-25' }), // 3: latest
        person({ ...base, status: 'Assessment Completed', statusDate: '2026-11-14', assessmentScore: '' }), // 4
      ]),
      AS_OF,
    );
    expectSuperseded(row(analysis, 2), 3);
    expectSuperseded(row(analysis, 4), 3);
    expect(row(analysis, 3).outcome).toBe('not_yet_stuck');
    expect(row(analysis, 3).conflictsWithRows).toEqual([]);
    expect(analysis.counts.superseded).toBe(2);
    expect(analysis.counts.not_yet_stuck).toBe(1);
    expect(sumCounts(analysis)).toBe(3);
    expect(analysis.needsCheck).toEqual([]);
  });

  it('a group of three rows where the latest is closed: nothing is stuck or checked', () => {
    const base = { candidateName: 'Ann Same', email: 'quin@example.com', jobTitle: 'Plumber' };
    const analysis = analyse(
      makeTable([
        person({ ...base, status: 'Send Assessment', statusDate: '2026-10-01' }),
        person({ ...base, status: 'Interview Requested', statusDate: '2026-10-20', assessmentScore: '' }),
        person({ ...base, status: 'Withdrawn', statusDate: '2026-11-02' }),
      ]),
      AS_OF,
    );
    expectSuperseded(row(analysis, 2), 4);
    expectSuperseded(row(analysis, 3), 4);
    expect(row(analysis, 4).outcome).toBe('closed');
    expect(analysis.counts).toEqual({
      stuck: 0,
      needs_check: 0,
      not_yet_stuck: 0,
      closed: 1,
      duplicate: 0,
      superseded: 2,
    });
    expect(analysis.needsCheck).toEqual([]);
    expect(listedRows(analysis)).toEqual([]);
  });

  it('superseded rows are not checked for data problems, and are on no list', () => {
    const analysis = analyse(
      makeTable([
        person({
          candidateName: 'Rae Moss',
          email: 'rae@example.com',
          jobTitle: 'Plumber',
          hiringManager: 'Mike Torres',
          status: 'Assessment Completed',
          statusDate: '2026-11-01',
          assessmentScore: '',
        }),
        person({ candidateName: 'Rae Moss', email: 'rae@example.com', jobTitle: 'Plumber', status: 'New candidate', statusDate: '2026-11-29' }),
      ]),
      AS_OF,
    );
    expectSuperseded(row(analysis, 2), 3);
    expect(analysis.needsCheck).toEqual([]);
    expect(listedRows(analysis)).toEqual([]);
  });

  it('groups by email and job title ignoring capitalisation and extra spaces', () => {
    const analysis = analyse(
      makeTable([
        person({ candidateName: 'Ann Same', email: 'Rosa@Example.com', jobTitle: 'Office Assistant', status: 'Interview Scheduled', statusDate: '2026-11-10' }),
        person({ candidateName: 'Ann Same', email: ' rosa@example.COM ', jobTitle: ' office   assistant ', status: 'New candidate', statusDate: '2026-11-28' }),
      ]),
      AS_OF,
    );
    expectSuperseded(row(analysis, 2), 3);
    expect(row(analysis, 3).outcome).toBe('not_yet_stuck');
  });

  it('separate applications in one file are resolved separately', () => {
    const analysis = analyse(
      makeTable([
        person({ candidateName: 'Ann Same', email: 'a@example.com', jobTitle: 'Plumber', status: 'Send Assessment', statusDate: '2026-11-01' }), // 2
        person({ candidateName: 'Ann Same', email: 'b@example.com', jobTitle: 'Plumber', status: 'Offer Sent', statusDate: '2026-11-25' }), // 3: latest for b
        person({ candidateName: 'Ann Same', email: 'a@example.com', jobTitle: 'Plumber', status: 'Offer Sent', statusDate: '2026-11-15' }), // 4: latest for a
        person({ candidateName: 'Ann Same', email: 'b@example.com', jobTitle: 'Plumber', status: 'New candidate', statusDate: '2026-11-03' }), // 5
        person({ candidateName: 'Ann Same', email: 'a@example.com', jobTitle: 'Electrician', status: 'New candidate', statusDate: '2026-11-29' }), // 6: other job
      ]),
      AS_OF,
    );
    expectSuperseded(row(analysis, 2), 4);
    expectSuperseded(row(analysis, 5), 3);
    expect(row(analysis, 4).outcome).toBe('stuck');
    expect(row(analysis, 3).outcome).toBe('not_yet_stuck');
    expect(row(analysis, 6).outcome).toBe('not_yet_stuck');
    expect(row(analysis, 6).supersededByRow).toBeNull();
    expect(analysis.counts.superseded).toBe(2);
  });

  it('rows that are not superseded have supersededByRow null', () => {
    const analysis = analyse(
      makeTable([
        person({ status: 'Assessment Completed' }),
        person({ status: 'On hold' }),
        person({ status: 'Hired' }),
      ]),
      AS_OF,
    );
    for (const app of analysis.applications) expect(app.supersededByRow, `row ${app.rowNumber}`).toBeNull();
    expect(analysis.counts.superseded).toBe(0);
  });
});

describe('several rows for the same application: the current row cannot be told', () => {
  it('a tie on the latest date: each active row is judged on its own and conflicts with every other row', () => {
    const base = { candidateName: 'Ann Same', email: 'tie@example.com', jobTitle: 'Plumber' };
    const analysis = analyse(
      makeTable([
        person({ ...base, status: 'Interview Scheduled', statusDate: '2026-11-10' }), // 2: older, but not superseded
        person({ ...base, status: 'New candidate', statusDate: '2026-11-25' }), // 3
        person({ ...base, status: 'Offer Sent', statusDate: '2026-11-25' }), // 4
      ]),
      AS_OF,
    );
    expect(row(analysis, 2).outcome).toBe('stuck');
    expect(row(analysis, 3).outcome).toBe('needs_check');
    expect(row(analysis, 4).outcome).toBe('needs_check');
    expect(sorted(row(analysis, 2).conflictsWithRows)).toEqual([3, 4]);
    expect(sorted(row(analysis, 3).conflictsWithRows)).toEqual([2, 4]);
    expect(sorted(row(analysis, 4).conflictsWithRows)).toEqual([2, 3]);
    for (const n of [2, 3, 4]) {
      expect(issueCodes(row(analysis, n)), `row ${n}`).toEqual(['conflicting_rows']);
      expect(row(analysis, n).supersededByRow, `row ${n}`).toBeNull();
    }
    expect(analysis.counts.superseded).toBe(0);
    expect(rowNumbers(analysis.needsCheck)).toEqual([2, 3, 4]);
    const dana = reportFor(analysis, 'Dana Wu');
    expect(rowNumbers(dana.stuck)).toEqual([2]);
    expect(rowNumbers(dana.needsCheck)).toEqual([3, 4]);
  });

  it('a closed row sharing the latest date: the active row conflicts with it; the closed row stays closed with no issues', () => {
    const analysis = analyse(
      makeTable([
        person({ candidateName: 'Ann Same', email: 'z@example.com', jobTitle: 'Plumber', status: 'Rejected', statusDate: '2026-11-20' }),
        person({ candidateName: 'Ann Same', email: 'z@example.com', jobTitle: 'Plumber', status: 'New candidate', statusDate: '2026-11-20' }),
      ]),
      AS_OF,
    );
    expect(row(analysis, 2).outcome).toBe('closed');
    expect(row(analysis, 2).issues).toEqual([]);
    expect(row(analysis, 2).supersededByRow).toBeNull();
    expect(row(analysis, 3).outcome).toBe('stuck');
    expect(issueCodes(row(analysis, 3))).toEqual(['conflicting_rows']);
    expect(row(analysis, 3).conflictsWithRows).toEqual([2]);
    expect(rowNumbers(analysis.needsCheck)).toEqual([3]);
  });

  it('closed rows sharing the latest date only: both stay closed with no issues', () => {
    const analysis = analyse(
      makeTable([
        person({ candidateName: 'Ann Same', email: 'cc@example.com', jobTitle: 'Plumber', status: 'Rejected', statusDate: '2026-11-20' }),
        person({ candidateName: 'Ann Same', email: 'cc@example.com', jobTitle: 'Plumber', status: 'Withdrawn', statusDate: '2026-11-20' }),
      ]),
      AS_OF,
    );
    for (const n of [2, 3]) {
      expect(row(analysis, n).outcome).toBe('closed');
      expect(row(analysis, n).issues).toEqual([]);
    }
    expect(analysis.counts.superseded).toBe(0);
    expect(analysis.needsCheck).toEqual([]);
  });

  it('a blank date in the group: no row is superseded, and every active row conflicts', () => {
    const analysis = analyse(
      makeTable([
        person({ candidateName: 'Ann Same', email: 'bd@example.com', jobTitle: 'Plumber', status: 'Interview Requested', statusDate: '' }),
        person({ candidateName: 'Ann Same', email: 'bd@example.com', jobTitle: 'Plumber', status: 'New candidate', statusDate: '2026-11-28' }),
      ]),
      AS_OF,
    );
    const blank = row(analysis, 2);
    expect(blank.daysInStatus).toBeNull();
    expectStuckWording(blank);
    expect(issueCodes(blank)).toEqual(['conflicting_rows', 'missing_status_date']);
    expect(blank.conflictsWithRows).toEqual([3]);
    const dated = row(analysis, 3);
    expect(dated.outcome).toBe('needs_check');
    expect(issueCodes(dated)).toEqual(['conflicting_rows']);
    expect(dated.conflictsWithRows).toEqual([2]);
    expect(analysis.counts.superseded).toBe(0);
    expect(rowNumbers(analysis.needsCheck)).toEqual([2, 3]);
  });

  it('an unreadable date on an older row also prevents superseding', () => {
    const analysis = analyse(
      makeTable([
        person({ candidateName: 'Ann Same', email: 'ud@example.com', jobTitle: 'Plumber', status: 'Send Assessment', statusDate: 'TBD' }),
        person({ candidateName: 'Ann Same', email: 'ud@example.com', jobTitle: 'Plumber', status: 'Offer Sent', statusDate: '2026-11-10' }),
      ]),
      AS_OF,
    );
    expect(row(analysis, 2).outcome).toBe('needs_check');
    expect(issueCodes(row(analysis, 2))).toEqual(['conflicting_rows', 'invalid_status_date']);
    expect(row(analysis, 3).outcome).toBe('stuck');
    expect(issueCodes(row(analysis, 3))).toEqual(['conflicting_rows']);
    expect(analysis.counts.superseded).toBe(0);
  });

  it('a future date in the group is not usable, so it is not taken as the latest', () => {
    const analysis = analyse(
      makeTable([
        person({ candidateName: 'Ann Same', email: 'fd@example.com', jobTitle: 'Plumber', status: 'New candidate', statusDate: '2026-11-20' }),
        person({ candidateName: 'Ann Same', email: 'fd@example.com', jobTitle: 'Plumber', status: 'Offer Sent', statusDate: '2026-12-05' }),
      ]),
      AS_OF,
    );
    const older = row(analysis, 2);
    expect(older.daysInStatus).toBe(10);
    expectStuckWording(older);
    expect(issueCodes(older)).toEqual(['conflicting_rows']);
    expect(older.conflictsWithRows).toEqual([3]);
    const future = row(analysis, 3);
    expect(future.outcome).toBe('needs_check');
    expect(future.statusDate).toBeNull();
    expect(issueCodes(future)).toEqual(['conflicting_rows', 'future_status_date']);
    expect(future.conflictsWithRows).toEqual([2]);
    expect(analysis.counts.superseded).toBe(0);
  });

  it('a closed row without a usable date also prevents superseding; it stays closed with no issues', () => {
    const analysis = analyse(
      makeTable([
        person({ candidateName: 'Ann Same', email: 'cd@example.com', jobTitle: 'Plumber', status: 'Rejected', statusDate: '' }),
        person({ candidateName: 'Ann Same', email: 'cd@example.com', jobTitle: 'Plumber', status: 'New candidate', statusDate: '2026-11-28' }),
      ]),
      AS_OF,
    );
    expect(row(analysis, 2).outcome).toBe('closed');
    expect(row(analysis, 2).issues).toEqual([]);
    expect(row(analysis, 3).outcome).toBe('needs_check');
    expect(issueCodes(row(analysis, 3))).toEqual(['conflicting_rows']);
    expect(row(analysis, 3).conflictsWithRows).toEqual([2]);
    expect(analysis.counts.superseded).toBe(0);
  });

  it('conflictsWithRows of an active row includes closed rows of the group', () => {
    const base = { candidateName: 'Ann Same', email: 'mix@example.com', jobTitle: 'Plumber' };
    const analysis = analyse(
      makeTable([
        person({ ...base, status: 'Hired', statusDate: '2026-11-01' }), // 2
        person({ ...base, status: 'Offer Sent', statusDate: '' }), // 3: no date
        person({ ...base, status: 'New candidate', statusDate: '2026-11-28' }), // 4
      ]),
      AS_OF,
    );
    expect(row(analysis, 2).outcome).toBe('closed');
    expect(row(analysis, 2).issues).toEqual([]);
    expect(sorted(row(analysis, 3).conflictsWithRows)).toEqual([2, 4]);
    expect(sorted(row(analysis, 4).conflictsWithRows)).toEqual([2, 3]);
    expect(issueCodes(row(analysis, 3))).toEqual(['conflicting_rows', 'missing_status_date']);
    expect(issueCodes(row(analysis, 4))).toEqual(['conflicting_rows']);
  });

  it('three rows on the same day: each conflicts with the other two', () => {
    const base = { candidateName: 'Ann Same', email: 'x@example.com', jobTitle: 'Plumber' };
    const analysis = analyse(
      makeTable([
        person({ ...base, status: 'New candidate' }),
        person({ ...base, status: 'Send Assessment' }),
        person({ ...base, status: 'Offer Sent' }),
      ]),
      AS_OF,
    );
    expect(sorted(row(analysis, 2).conflictsWithRows)).toEqual([3, 4]);
    expect(sorted(row(analysis, 3).conflictsWithRows)).toEqual([2, 4]);
    expect(sorted(row(analysis, 4).conflictsWithRows)).toEqual([2, 3]);
  });
});

describe('several rows for the same application: what is not grouped', () => {
  it('the same person applying for different jobs is neither superseded nor in conflict', () => {
    const analysis = analyse(
      makeTable([
        person({ candidateName: 'Lena Lee', email: 'lena@example.com', jobTitle: 'Plumber', statusDate: '2026-11-25' }),
        person({ candidateName: 'Lena Lee', email: 'lena@example.com', jobTitle: 'Electrician', statusDate: '2026-11-28' }),
      ]),
      AS_OF,
    );
    for (const app of analysis.applications) {
      expect(app.issues).toEqual([]);
      expect(app.conflictsWithRows).toEqual([]);
      expect(app.supersededByRow).toBeNull();
      expect(app.outcome).toBe('not_yet_stuck');
    }
  });

  it('rows with a blank email, job title or candidate name are never grouped', () => {
    const analysis = analyse(
      makeTable([
        person({ candidateName: 'Ann Same', email: '', jobTitle: 'Plumber', status: 'New candidate', statusDate: '2026-11-25' }),
        person({ candidateName: 'Ann Same', email: '', jobTitle: 'Plumber', status: 'Send Assessment', statusDate: '2026-11-28' }),
        person({ candidateName: 'Ann Same', email: 'y@example.com', jobTitle: '', status: 'New candidate', statusDate: '2026-11-25' }),
        person({ candidateName: 'Ann Same', email: 'y@example.com', jobTitle: '', status: 'Send Assessment', statusDate: '2026-11-28' }),
        person({ candidateName: 'Ann Same', email: '  ', jobTitle: 'Plumber', status: 'Rejected', statusDate: '2026-11-29' }),
        person({ candidateName: '', email: 'n@example.com', jobTitle: 'Plumber', status: 'New candidate', statusDate: '2026-11-25' }),
        person({ candidateName: ' ', email: 'n@example.com', jobTitle: 'Plumber', status: 'Send Assessment', statusDate: '2026-11-28' }),
      ]),
      AS_OF,
    );
    for (const app of analysis.applications) {
      expect(app.outcome, `row ${app.rowNumber}`).not.toBe('superseded');
      expect(app.supersededByRow, `row ${app.rowNumber}`).toBeNull();
      expect(app.conflictsWithRows, `row ${app.rowNumber}`).toEqual([]);
      expect(issueCodes(app), `row ${app.rowNumber}`).not.toContain('conflicting_rows');
    }
    expect(analysis.counts.superseded).toBe(0);
  });

  it('identical duplicates are found first and left out of the group', () => {
    const older = person({ candidateName: 'Ann Same', email: 'w@example.com', jobTitle: 'Plumber', status: 'New candidate', statusDate: '2026-11-10' });
    const analysis = analyse(
      makeTable([
        older, // 2
        { ...older }, // 3: duplicate of 2
        person({ candidateName: 'Ann Same', email: 'w@example.com', jobTitle: 'Plumber', status: 'Offer Sent', statusDate: '2026-11-20' }), // 4
      ]),
      AS_OF,
    );
    const dup = row(analysis, 3);
    expect(dup.outcome).toBe('duplicate');
    expect(dup.duplicateOfRow).toBe(2);
    expect(dup.supersededByRow).toBeNull();
    expect(dup.conflictsWithRows).toEqual([]);
    expectSuperseded(row(analysis, 2), 4);
    expect(row(analysis, 4).outcome).toBe('stuck');
    expect(row(analysis, 4).conflictsWithRows).toEqual([]);
    expect(analysis.counts.duplicate).toBe(1);
    expect(analysis.counts.superseded).toBe(1);
  });

  it('a duplicate of the latest row does not create a tie', () => {
    const latest = person({ candidateName: 'Ann Same', email: 'v@example.com', jobTitle: 'Plumber', status: 'Offer Sent', statusDate: '2026-11-20' });
    const analysis = analyse(
      makeTable([
        person({ candidateName: 'Ann Same', email: 'v@example.com', jobTitle: 'Plumber', status: 'New candidate', statusDate: '2026-11-02' }), // 2
        latest, // 3
        { ...latest }, // 4: duplicate of 3
      ]),
      AS_OF,
    );
    expectSuperseded(row(analysis, 2), 3);
    expect(row(analysis, 3).outcome).toBe('stuck');
    expect(row(analysis, 3).issues).toEqual([]);
    expect(row(analysis, 4).outcome).toBe('duplicate');
    expect(row(analysis, 4).duplicateOfRow).toBe(3);
  });

  it('a duplicate pair on the same day as another row still conflicts only with that row', () => {
    const original = person({ candidateName: 'Ann Same', email: 'u@example.com', jobTitle: 'Plumber', status: 'New candidate' });
    const analysis = analyse(
      makeTable([
        original,
        { ...original },
        person({ candidateName: 'Ann Same', email: 'u@example.com', jobTitle: 'Plumber', status: 'Offer Sent' }),
      ]),
      AS_OF,
    );
    expect(row(analysis, 3).outcome).toBe('duplicate');
    expect(row(analysis, 3).conflictsWithRows).toEqual([]);
    expect(row(analysis, 2).conflictsWithRows).toEqual([4]);
    expect(row(analysis, 4).conflictsWithRows).toEqual([2]);
  });
});

/** A table of raw cells under the seven standard headers, rows numbered from 2. */
function rawTable(rows: string[][], headers: string[] = STANDARD_HEADERS): RawTable {
  return { headers: [...headers], rows: rows.map((cells, i) => ({ rowNumber: i + 2, cells })) };
}

/** A well-formed row under the standard headers. */
const goodRow = (name: string, email: string, manager = 'Mike Torres', status = 'New candidate', date = '2026-11-29'): string[] => [
  name,
  email,
  'Plumber',
  manager,
  status,
  date,
  '70',
];

describe('same application only when email, job title and candidate name all match', () => {
  it('different people sharing a placeholder email are separate applications, each judged', () => {
    const shared = { email: 'noemail@company.com', jobTitle: 'Plumber', hiringManager: 'Dana Wu' };
    const analysis = analyse(
      makeTable([
        person({ ...shared, candidateName: 'Ana Kim', status: 'Offer Sent', statusDate: '2026-11-01' }), // 2: 29 days
        person({ ...shared, candidateName: 'Ben Ode', status: 'Interview Requested', statusDate: '2026-11-20' }), // 3
        person({ ...shared, candidateName: 'Cy Diaz', status: 'New candidate', statusDate: '2026-11-28' }), // 4
      ]),
      AS_OF,
    );
    for (const app of analysis.applications) {
      expect(app.outcome, `row ${app.rowNumber}`).not.toBe('superseded');
      expect(app.supersededByRow, `row ${app.rowNumber}`).toBeNull();
      expect(app.conflictsWithRows, `row ${app.rowNumber}`).toEqual([]);
      expect(app.issues, `row ${app.rowNumber}`).toEqual([]);
    }
    expect(row(analysis, 2).outcome).toBe('stuck');
    expect(row(analysis, 3).outcome).toBe('stuck');
    expect(row(analysis, 4).outcome).toBe('not_yet_stuck');
    expect(analysis.counts.superseded).toBe(0);
    expect(rowNumbers(reportFor(analysis, 'Dana Wu').stuck)).toEqual([2, 3]);
    expect(analysis.needsCheck).toEqual([]);
  });

  it('different people sharing an email on the same day are not in conflict', () => {
    const shared = { email: 'noemail@company.com', jobTitle: 'Plumber', statusDate: '2026-11-20' };
    const analysis = analyse(
      makeTable([
        person({ ...shared, candidateName: 'Ana Kim', status: 'Offer Sent' }),
        person({ ...shared, candidateName: 'Ben Ode', status: 'Send Assessment' }),
      ]),
      AS_OF,
    );
    for (const app of analysis.applications) {
      expect(app.conflictsWithRows).toEqual([]);
      expect(app.issues).toEqual([]);
      expect(app.outcome).toBe('stuck');
    }
  });

  it('the same email, job title and name with different dates is still superseded', () => {
    const same = { candidateName: 'Ana Kim', email: 'noemail@company.com', jobTitle: 'Plumber' };
    const analysis = analyse(
      makeTable([
        person({ ...same, status: 'Offer Sent', statusDate: '2026-11-01' }),
        person({ ...same, status: 'Rejected', statusDate: '2026-11-20' }),
        person({ candidateName: 'Ben Ode', email: 'noemail@company.com', jobTitle: 'Plumber', status: 'Offer Sent', statusDate: '2026-11-05' }),
      ]),
      AS_OF,
    );
    expectSuperseded(row(analysis, 2), 3);
    expect(row(analysis, 3).outcome).toBe('closed');
    expect(row(analysis, 4).outcome).toBe('stuck');
    expect(row(analysis, 4).supersededByRow).toBeNull();
  });

  it('names are matched ignoring capitalisation and extra spaces', () => {
    const analysis = analyse(
      makeTable([
        person({ candidateName: 'Ana Kim', email: 'ana@example.com', status: 'Offer Sent', statusDate: '2026-11-01' }),
        person({ candidateName: ' ana   KIM ', email: 'ana@example.com', status: 'New candidate', statusDate: '2026-11-28' }),
      ]),
      AS_OF,
    );
    expectSuperseded(row(analysis, 2), 3);
  });
});

describe('identical duplicates are compared by meaning', () => {
  const base = (): RowSpec =>
    person({
      candidateName: 'Dee Dup',
      email: 'dee@example.com',
      status: 'Offer Sent',
      statusDate: '2026-11-12',
      assessmentScore: '85',
    });

  const pair = (change: RowSpec) => {
    const original = base();
    return analyse(makeTable([original, { ...original, ...change }]), AS_OF);
  };

  it('"2026-11-12" and "11/12/2026" are the same date: duplicate', () => {
    const analysis = pair({ statusDate: '11/12/2026' });
    expect(row(analysis, 3).outcome).toBe('duplicate');
    expect(row(analysis, 3).duplicateOfRow).toBe(2);
    expect(row(analysis, 2).conflictsWithRows).toEqual([]);
    expect(row(analysis, 2).issues).toEqual([]);
  });

  it('"2026-11-12" and "12 Nov 2026" are the same date: duplicate', () => {
    expect(row(pair({ statusDate: '12 Nov 2026' }), 3).outcome).toBe('duplicate');
  });

  it('scores "85" and "85.0" are the same number: duplicate', () => {
    const analysis = pair({ assessmentScore: '85.0' });
    expect(row(analysis, 3).outcome).toBe('duplicate');
    expect(row(analysis, 3).duplicateOfRow).toBe(2);
  });

  it('scores "85" and "85.00" are the same number: duplicate', () => {
    expect(row(pair({ assessmentScore: '85.00' }), 3).outcome).toBe('duplicate');
  });

  it('"Offer Sent" and "offer  sent" are the same status: duplicate', () => {
    expect(row(pair({ status: 'offer  sent' }), 3).outcome).toBe('duplicate');
  });

  it('"Offer Sent" and "Offer sent." are the same recognised status: duplicate', () => {
    expect(row(pair({ status: 'Offer sent.' }), 3).outcome).toBe('duplicate');
  });

  it('unreadable dates "TBD" and "tbd" are compared ignoring capitalisation: duplicate', () => {
    const original = { ...base(), statusDate: 'TBD' };
    const analysis = analyse(makeTable([original, { ...original, statusDate: 'tbd' }]), AS_OF);
    expect(row(analysis, 3).outcome).toBe('duplicate');
    expect(row(analysis, 3).duplicateOfRow).toBe(2);
    expect(issueCodes(row(analysis, 2))).toEqual(['invalid_status_date']);
    expect(row(analysis, 3).issues).toEqual([]);
    expect(rowNumbers(analysis.needsCheck)).toEqual([2]);
  });

  it('different real dates are not a duplicate (the older row is superseded instead)', () => {
    const analysis = pair({ statusDate: '2026-11-13' });
    expect(analysis.counts.duplicate).toBe(0);
    expect(row(analysis, 3).outcome).not.toBe('duplicate');
    expectSuperseded(row(analysis, 2), 3);
  });

  it('different scores are not a duplicate', () => {
    const analysis = pair({ assessmentScore: '85.5' });
    expect(analysis.counts.duplicate).toBe(0);
  });

  it('different statuses are not a duplicate', () => {
    const analysis = pair({ status: 'Send Assessment' });
    expect(analysis.counts.duplicate).toBe(0);
  });
});

describe('rows with more values than headers', () => {
  it('the key example: "Lopez, Rosa" is merged back into one name, judged, and named in the repaired_rows warning', () => {
    const analysis = analyse(
      rawTable([
        ['Lopez', ' Rosa', 'rosa@x.com', 'Plumber', 'Mike Torres', 'Assessment Completed', '2026-11-20', '80'],
        goodRow('Ana Kim', 'ana@x.com'),
      ]),
      AS_OF,
    );
    const rosa = row(analysis, 2);
    expect(rosa.candidateName).toBe('Lopez, Rosa');
    expect(rosa.email).toBe('rosa@x.com');
    expect(rosa.jobTitle).toBe('Plumber');
    expect(rosa.hiringManager).toBe('Mike Torres');
    expect(rosa.status).toBe('Assessment Completed');
    expect(rosa.statusDate).toBe('2026-11-20');
    expect(rosa.assessmentScore).toBe('80');
    expect(rosa.issues).toEqual([]);
    expectStuckWording(rosa);
    expect(analysis.managerReports.map((r) => r.manager)).toEqual(['Mike Torres']);
    expect(rowNumbers(reportFor(analysis, 'Mike Torres').stuck)).toEqual([2]);
    expect(warningCodes(analysis)).toEqual(['repaired_rows']);
    expect(analysis.warnings[0]?.message).toMatch(/\b2\b/);
    expect(analysis.totalRows).toBe(2);
  });

  it('up to 3 extra values can be merged: "Lopez, Rosa, Jr"', () => {
    const analysis = analyse(
      rawTable([
        ['Lopez', ' Rosa', ' Jr', 'rosa@x.com', 'Plumber', 'Mike Torres', 'Interview Requested', '2026-11-20', '80'],
        goodRow('Ana Kim', 'ana@x.com'),
      ]),
      AS_OF,
    );
    expect(row(analysis, 2).candidateName).toBe('Lopez, Rosa, Jr');
    expect(row(analysis, 2).status).toBe('Interview Requested');
    expect(row(analysis, 2).outcome).toBe('stuck');
    expect(warningCodes(analysis)).toContain('repaired_rows');
  });

  it('blank values at the end of a row are ignored: no repair, no issue', () => {
    const analysis = analyse(
      rawTable([
        ['Ana Kim', 'ana@x.com', 'Plumber', 'Mike Torres', 'Offer Sent', '2026-11-10', '80', '', '', ' '],
        goodRow('Ben Ode', 'ben@x.com'),
      ]),
      AS_OF,
    );
    expect(row(analysis, 2).outcome).toBe('stuck');
    expect(row(analysis, 2).issues).toEqual([]);
    expect(row(analysis, 2).extraColumns).toEqual({});
    expect(warningCodes(analysis)).toEqual([]);
  });

  it('blank values at the end do not prevent a merge earlier in the row', () => {
    const analysis = analyse(
      rawTable([
        ['Lopez', ' Rosa', 'rosa@x.com', 'Plumber', 'Mike Torres', 'Assessment Completed', '2026-11-20', '80', '', ''],
        goodRow('Ana Kim', 'ana@x.com'),
      ]),
      AS_OF,
    );
    expect(row(analysis, 2).candidateName).toBe('Lopez, Rosa');
    expect(row(analysis, 2).outcome).toBe('stuck');
    expect(warningCodes(analysis)).toEqual(['repaired_rows']);
  });

  it('two separate unquoted commas that no single merge fixes: misaligned_row, Please check, never stuck', () => {
    // A comma in the name and another in the manager: no single merge lines up email, status and date.
    const analysis = analyse(
      rawTable([
        ['Lopez', ' Rosa', 'rosa@x.com', 'Plumber', 'Torres', ' Mike', 'Assessment Completed', '2026-11-20', '80'],
        goodRow('Ana Kim', 'ana@x.com'),
      ]),
      AS_OF,
    );
    const bad = row(analysis, 2);
    expect(bad.outcome).toBe('needs_check');
    expect(issueCodes(bad)).toContain('misaligned_row');
    expect(bad.reason).toBeNull();
    expect(bad.nextAction).toBeNull();
    expect(rowNumbers(analysis.needsCheck)).toContain(2);
    // Only the well-formed row's manager has a report; the shifted "Plumber" value creates none.
    expect(analysis.managerReports.map((r) => r.manager)).toEqual(['Mike Torres']);
    expect(rowNumbers(reportFor(analysis, 'Mike Torres').stuck)).toEqual([]);
    expect(analysis.counts.stuck).toBe(0);
  });

  it('a comma in the manager name can be merged in several ways, so the row is misaligned', () => {
    // "Torres, Mike": merging email+job, job+manager or manager parts all line up the status.
    const analysis = analyse(
      rawTable([['Ana Kim', 'ana@x.com', 'Plumber', 'Torres', ' Mike', 'Assessment Completed', '2026-11-20', '80']]),
      AS_OF,
    );
    expect(row(analysis, 2).outcome).toBe('needs_check');
    expect(issueCodes(row(analysis, 2))).toContain('misaligned_row');
    expect(analysis.managerReports).toEqual([]);
    expect(rowNumbers(analysis.needsCheck)).toEqual([2]);
  });

  it('a comma in the status value is misaligned: no merge gives a recognised status', () => {
    const analysis = analyse(
      rawTable([['Ana Kim', 'ana@x.com', 'Plumber', 'Mike Torres', 'Offer Sent', ' pending', '2026-11-01', '80']]),
      AS_OF,
    );
    expect(row(analysis, 2).outcome).toBe('needs_check');
    expect(issueCodes(row(analysis, 2))).toContain('misaligned_row');
    expect(analysis.managerReports).toEqual([]);
  });

  it('more than 3 extra values is misaligned, even when the end of the row looks right', () => {
    const analysis = analyse(
      rawTable([['A', ' B', ' C', ' D', ' E', 'e@x.com', 'Plumber', 'Mike Torres', 'Assessment Completed', '2026-11-01', '80']]),
      AS_OF,
    );
    expect(row(analysis, 2).outcome).toBe('needs_check');
    expect(issueCodes(row(analysis, 2))).toContain('misaligned_row');
    expect(analysis.managerReports).toEqual([]);
    expect(warningCodes(analysis)).not.toContain('repaired_rows');
  });

  it('misaligned rows are not duplicates of each other and are not grouped with other rows', () => {
    const misaligned = ['Ana Kim', 'ana@x.com', 'Plumber', 'Torres', ' Mike', 'Assessment Completed', '2026-11-01', '80'];
    const analysis = analyse(
      rawTable([
        misaligned, // 2
        [...misaligned], // 3: identical
        ['Ana Kim', 'ana@x.com', 'Plumber', 'Mike Torres', 'Offer Sent', '2026-11-20', '80'], // 4: same name, email and job, later date
      ]),
      AS_OF,
    );
    for (const n of [2, 3]) {
      expect(row(analysis, n).outcome, `row ${n}`).toBe('needs_check');
      expect(issueCodes(row(analysis, n)), `row ${n}`).toContain('misaligned_row');
      expect(row(analysis, n).duplicateOfRow, `row ${n}`).toBeNull();
      expect(row(analysis, n).supersededByRow, `row ${n}`).toBeNull();
    }
    expect(analysis.counts.duplicate).toBe(0);
    expect(analysis.counts.superseded).toBe(0);
    expect(row(analysis, 4).outcome).toBe('stuck');
    expect(row(analysis, 4).issues).toEqual([]);
    expect(row(analysis, 4).conflictsWithRows).toEqual([]);
    expect(rowNumbers(analysis.needsCheck)).toEqual([2, 3]);
    expect(sumCounts(analysis)).toBe(3);
  });

  it('every misaligned_row issue has a plain-English message', () => {
    const analysis = analyse(
      rawTable([['Ana Kim', 'ana@x.com', 'Plumber', 'Torres', ' Mike', 'Assessment Completed', '2026-11-01', '80']]),
      AS_OF,
    );
    const issue = row(analysis, 2).issues.find((i) => i.code === 'misaligned_row');
    expect(issue?.message.trim().length ?? 0).toBeGreaterThan(0);
  });
});

describe('lines that are not candidate data', () => {
  it('a repeated header in the middle of the file is ignored and listed in ignoredRows', () => {
    const analysis = analyse(
      rawTable([
        goodRow('Ana Kim', 'ana@x.com', 'Dana Wu', 'Offer Sent', '2026-11-10'), // 2
        [...STANDARD_HEADERS], // 3
        goodRow('Ben Ode', 'ben@x.com', 'Dana Wu', 'Assessment Completed', '2026-11-28'), // 4
      ]),
      AS_OF,
    );
    expect(analysis.totalRows).toBe(2);
    expect(rowNumbers(analysis.applications)).toEqual([2, 4]);
    expect(analysis.ignoredRows).toEqual([3]);
    expect(sumCounts(analysis)).toBe(2);
    expect(analysis.needsCheck).toEqual([]);
    expect(analysis.managerReports.map((r) => r.manager)).toEqual(['Dana Wu']);
    expect(rowNumbers(reportFor(analysis, 'Dana Wu').stuck)).toEqual([2, 4]);
    expect(analysis.warnings).toEqual([]);
  });

  it('a totals line at the end is ignored', () => {
    const analysis = analyse(
      rawTable([
        goodRow('Ana Kim', 'ana@x.com', 'Dana Wu', 'Offer Sent', '2026-11-10'),
        ['Total: 1 candidate', '', '', '', '', '', ''],
      ]),
      AS_OF,
    );
    expect(analysis.totalRows).toBe(1);
    expect(rowNumbers(analysis.applications)).toEqual([2]);
    expect(analysis.ignoredRows).toEqual([3]);
    expect(analysis.counts.needs_check).toBe(0);
    expect(analysis.needsCheck).toEqual([]);
  });

  it('title or note lines with a single value in any column are ignored and create no manager', () => {
    const analysis = analyse(
      rawTable([
        ['', '', '', 'Prepared by Dana Wu', '', '', ''], // 2
        goodRow('Ana Kim', 'ana@x.com', 'Mike Torres', 'Offer Sent', '2026-11-10'), // 3
        ['', '', 'Confidential', '', '', '', ''], // 4
        ['', '', '', '', '', '', '47'], // 5
        ['Total: 1 candidate', '', '', '', '', '', ''], // 6
        ['Total: 1 candidate', '', '', '', '', '', ''], // 7: not a duplicate, just ignored
      ]),
      AS_OF,
    );
    expect(rowNumbers(analysis.applications)).toEqual([3]);
    expect([...analysis.ignoredRows].sort((x, y) => x - y)).toEqual([2, 4, 5, 6, 7]);
    expect(analysis.managerReports.map((r) => r.manager)).toEqual(['Mike Torres']);
    expect(analysis.counts.duplicate).toBe(0);
    expect(sumCounts(analysis)).toBe(1);
  });

  it('boundaries: a row with an email, a status or a status date only, or a name and a job title, is a candidate row', () => {
    const analysis = analyse(
      rawTable([
        ['', 'only@x.com', '', '', '', '', ''], // 2: email only
        ['', '', '', '', 'Assessment Completed', '', ''], // 3: status only
        ['', '', '', '', '', '2026-11-10', ''], // 4: status date only
        ['Ana Kim', '', 'Plumber', '', '', '', ''], // 5: two values
      ]),
      AS_OF,
    );
    expect(analysis.ignoredRows).toEqual([]);
    expect(analysis.totalRows).toBe(4);
    expect(rowNumbers(analysis.applications)).toEqual([2, 3, 4, 5]);
    expect(row(analysis, 2).outcome).toBe('needs_check');
    expect(issueCodes(row(analysis, 2))).toContain('missing_status');
    // A status is enough to be judged: Assessment Completed is stuck at any age.
    expect(row(analysis, 3).outcome).toBe('stuck');
    expect(row(analysis, 3).daysInStatus).toBeNull();
    expect(issueCodes(row(analysis, 3))).toContain('missing_status_date');
    expect(row(analysis, 4).outcome).toBe('needs_check');
    expect(row(analysis, 5).outcome).toBe('needs_check');
    expect(issueCodes(row(analysis, 5))).toContain('missing_status');
    expect(rowNumbers(analysis.needsCheck)).toEqual([2, 3, 4, 5]);
  });

  it("the reader's ignoredRows are passed on in Analysis.ignoredRows", () => {
    const table = rawTable([goodRow('Ana Kim', 'ana@x.com')]);
    const analysis = analyse({ ...table, rows: [{ rowNumber: 3, cells: goodRow('Ana Kim', 'ana@x.com') }], ignoredRows: [1] }, AS_OF);
    expect(analysis.ignoredRows).toEqual([1]);
    expect(analysis.totalRows).toBe(1);
  });

  it('ignoredRows is empty for a file of candidate rows only', () => {
    const analysis = analyse(makeTable([person(), person({ status: 'Hired' })]), AS_OF);
    expect(analysis.ignoredRows).toEqual([]);
  });

  it('a header-only file has no ignored rows and the no_rows warning', () => {
    const analysis = analyse(makeTable([]), AS_OF);
    expect(analysis.ignoredRows).toEqual([]);
    expect(warningCodes(analysis)).toEqual(['no_rows']);
  });
});


describe('hiring manager reports', () => {
  it('groups managers ignoring capitalisation and spaces, showing the first spelling', () => {
    const analysis = analyse(
      makeTable([
        person({ hiringManager: 'Dana Wu', status: 'Assessment Completed' }),
        person({ hiringManager: 'DANA WU', status: 'Assessment Completed' }),
        person({ hiringManager: '  dana   wu ', status: 'Assessment Completed' }),
      ]),
      AS_OF,
    );
    expect(analysis.managerReports).toHaveLength(1);
    const dana = reportFor(analysis, 'Dana Wu');
    expect(rowNumbers(dana.stuck)).toEqual([2, 3, 4]);
  });

  it('sorts reports by manager name', () => {
    const analysis = analyse(
      makeTable([
        person({ hiringManager: 'Mike Torres' }),
        person({ hiringManager: 'Bea Stone' }),
        person({ hiringManager: 'Dana Wu' }),
      ]),
      AS_OF,
    );
    expect(analysis.managerReports.map((r) => r.manager)).toEqual(['Bea Stone', 'Dana Wu', 'Mike Torres']);
  });

  it('includes a manager whose rows are all closed or not yet stuck, with empty lists', () => {
    const analysis = analyse(
      makeTable([
        person({ hiringManager: 'Zoe Park', status: 'Hired' }),
        person({ hiringManager: 'Ben Ode', status: 'New candidate', statusDate: AS_OF }),
      ]),
      AS_OF,
    );
    expect(analysis.managerReports.map((r) => r.manager)).toEqual(['Ben Ode', 'Zoe Park']);
    for (const report of analysis.managerReports) {
      expect(report.stuck).toEqual([]);
      expect(report.needsCheck).toEqual([]);
    }
  });

  it('creates no report for a blank manager', () => {
    const analysis = analyse(makeTable([person({ hiringManager: '' }), person({ hiringManager: '  ' })]), AS_OF);
    expect(analysis.managerReports).toEqual([]);
  });

  it('sorts stuck candidates: unknown days first, then most days, then row number', () => {
    const analysis = analyse(
      makeTable([
        person({ status: 'Offer Sent', statusDate: daysBefore(AS_OF, 9) }), // 2
        person({ status: 'Send Assessment', statusDate: daysBefore(AS_OF, 30) }), // 3
        person({ status: 'Interview Requested', statusDate: '' }), // 4: unknown
        person({ status: 'Assessment Completed', statusDate: daysBefore(AS_OF, 1) }), // 5
        person({ status: 'New candidate', statusDate: daysBefore(AS_OF, 30) }), // 6
        person({ status: 'Assessment Completed', statusDate: 'TBD' }), // 7: unknown
        person({ status: 'New candidate', statusDate: AS_OF }), // 8: not stuck
      ]),
      AS_OF,
    );
    expect(rowNumbers(reportFor(analysis, 'Dana Wu').stuck)).toEqual([4, 7, 3, 6, 2, 5]);
  });

  it('lists Please check candidates by row number, and never in both lists', () => {
    const analysis = analyse(
      makeTable([
        person({ status: 'On hold' }), // 2 needs_check
        person({ status: 'Offer Sent', statusDate: daysBefore(AS_OF, 20), assessmentScore: '' }), // 3 stuck + issue
        person({ status: 'New candidate', candidateName: '' }), // 4 needs_check
        person({ status: 'New candidate' }), // 5 not yet stuck
      ]),
      AS_OF,
    );
    const dana = reportFor(analysis, 'Dana Wu');
    expect(rowNumbers(dana.stuck)).toEqual([3]);
    expect(rowNumbers(dana.needsCheck)).toEqual([2, 4]);
    expect(rowNumbers(analysis.needsCheck)).toEqual([2, 3, 4]);
  });

  it('keeps each manager\'s candidates separate', () => {
    const analysis = analyse(
      makeTable([
        person({ hiringManager: 'Dana Wu', status: 'Assessment Completed' }),
        person({ hiringManager: 'Mike Torres', status: 'Assessment Completed' }),
        person({ hiringManager: 'Mike Torres', status: 'On hold' }),
      ]),
      AS_OF,
    );
    expect(rowNumbers(reportFor(analysis, 'Dana Wu').stuck)).toEqual([2]);
    expect(rowNumbers(reportFor(analysis, 'Dana Wu').needsCheck)).toEqual([]);
    expect(rowNumbers(reportFor(analysis, 'Mike Torres').stuck)).toEqual([3]);
    expect(rowNumbers(reportFor(analysis, 'Mike Torres').needsCheck)).toEqual([4]);
  });
});

describe('the Please check list and counts', () => {
  it('contains every non-closed, non-duplicate row with an issue, stuck or not, by row number', () => {
    const dupOf = person({ status: 'Offer Sent', assessmentScore: '' });
    const analysis = analyse(
      makeTable([
        person({ status: 'Assessment Completed', hiringManager: '' }), // 2 stuck + issue
        person({ status: 'New candidate' }), // 3 clean
        dupOf, // 4 needs_check
        { ...dupOf }, // 5 duplicate
        person({ status: 'Rejected', email: '' }), // 6 closed
        person({ status: 'Send Assessment', statusDate: '31/02/2026' }), // 7 needs_check
      ]),
      AS_OF,
    );
    expect(rowNumbers(analysis.needsCheck)).toEqual([2, 4, 7]);
  });

  it('gives every row exactly one outcome and the counts add up', () => {
    const analysis = analyse(
      makeTable([
        person({ status: 'Assessment Completed' }),
        person({ status: 'On hold' }),
        person({ status: 'New candidate' }),
        person({ status: 'Hired' }),
        person({ status: '' }),
      ]),
      AS_OF,
    );
    expect(analysis.totalRows).toBe(5);
    expect(analysis.applications).toHaveLength(5);
    expect(sumCounts(analysis)).toBe(5);
    expect(analysis.counts).toEqual({
      stuck: 1,
      needs_check: 2,
      not_yet_stuck: 1,
      closed: 1,
      duplicate: 0,
      superseded: 0,
    });
    expect(rowNumbers(analysis.applications)).toEqual([2, 3, 4, 5, 6]);
    expect(analysis.asOf).toBe(AS_OF);
  });
});

/** A table built with the standard headings, then given other headings (same column order). */
function withHeadings(rows: RowSpec[], rename: Partial<Record<string, string>>, headers: string[] = STANDARD_HEADERS): RawTable {
  const table = makeTable(rows, headers);
  return { ...table, headers: table.headers.map((h) => rename[h] ?? h) };
}

/** The ExportError message thrown by analyse, or fails the test. */
function exportErrorMessage(table: RawTable): string {
  try {
    analyse(table, AS_OF);
  } catch (error) {
    expect(error).toBeInstanceOf(ExportError);
    return (error as Error).message;
  }
  throw new Error('analyse did not throw ExportError');
}

describe('recogniseHeading', () => {
  const meaning = (heading: string, column: ColumnKey) =>
    expect(recogniseHeading(heading), heading).toEqual({ column, exact: false });
  const none = (heading: string) => expect(recogniseHeading(heading), heading).toBeNull();

  it('the seven standard names are exact matches', () => {
    for (const [column, heading] of Object.entries(COLUMNS) as [ColumnKey, string][]) {
      expect(recogniseHeading(heading), heading).toEqual({ column, exact: true });
    }
  });

  it('exact matches ignore capitalisation, spacing and punctuation', () => {
    expect(recogniseHeading('  STATUS  DATE ')).toEqual({ column: 'statusDate', exact: true });
    expect(recogniseHeading('status_date')).toEqual({ column: 'statusDate', exact: true });
    expect(recogniseHeading('Hiring-Manager')).toEqual({ column: 'hiringManager', exact: true });
    expect(recogniseHeading('candidate name:')).toEqual({ column: 'candidateName', exact: true });
    expect(recogniseHeading('E-mail')).toEqual({ column: 'email', exact: true });
  });

  it('step 1: a heading with "email" or "mail" is Email', () => {
    meaning('Email Address', 'email');
    meaning('E-mail Address', 'email');
    meaning('Candidate Email', 'email');
    meaning('Mail', 'email');
    // "address" is a step-2 word, but step 1 comes first.
    meaning('Applicant E-mail Address', 'email');
  });

  it('step 1: an email heading that mentions a manager, "mgr" or a recruiter is not used', () => {
    none('Hiring Manager Email');
    none('Manager E-mail');
    none('Mgr Email');
    none('Recruiter Email');
  });

  it('step 2: identifiers, numbers, contact details, places, sources, notes and links are not used', () => {
    for (const heading of [
      'Candidate ID',
      'Phone Number',
      'Mobile',
      'Job No',
      'Position ID',
      'Status Notes',
      'Status Note',
      'Comments',
      'Manager Comment',
      'Home Address',
      'Location',
      'City',
      'Country',
      'Source',
      'Candidate Source',
      'Profile Link',
      'Resume URL',
    ]) {
      none(heading);
    }
  });

  it('step 3: "status" or "stage" with a date word is Status Date', () => {
    meaning('Last Status Change', 'statusDate');
    meaning('Status Updated', 'statusDate');
    meaning('Date of Status', 'statusDate');
    meaning('Stage Date', 'statusDate');
    meaning('Status Changed', 'statusDate');
    meaning('Status Since', 'statusDate');
    meaning('Stage Entered', 'statusDate');
    meaning('Status Modified', 'statusDate');
    meaning('Status Update Time', 'statusDate');
  });

  it('step 4: any other heading with "date" is not used', () => {
    none('Applied Date');
    none('Date');
    none('Interview Date');
    none('Date Applied');
  });

  it('a date-like heading that does not mention status or stage is not Status Date', () => {
    none('Last Updated');
    none('Updated');
    none('Last Modified');
    none('Changed');
  });

  it('step 5: "status" or "stage" without a date word is Status', () => {
    meaning('Current Status', 'status');
    meaning('Application Status', 'status');
    meaning('Pipeline Stage', 'status');
    meaning('Stage', 'status');
  });

  it('step 6: "manager", "mgr" or "hiring lead" is Hiring Manager', () => {
    meaning('Manager', 'hiringManager');
    meaning('Hiring Mgr', 'hiringManager');
    meaning('Manager Name', 'hiringManager');
    meaning('Hiring Lead', 'hiringManager');
    meaning('Responsible Manager', 'hiringManager');
  });

  it('step 7: "score", "result", "grade", "rating" or "points" is Assessment Score', () => {
    meaning('Score', 'assessmentScore');
    meaning('Test Score', 'assessmentScore');
    meaning('Assessment Result', 'assessmentScore');
    meaning('Grade', 'assessmentScore');
    meaning('Rating', 'assessmentScore');
    meaning('Points', 'assessmentScore');
  });

  it('step 8: "job", "position", "role", "vacancy", "opening" or "requisition" is Job Title', () => {
    meaning('Job', 'jobTitle');
    meaning('Position', 'jobTitle');
    meaning('Role Applied For', 'jobTitle');
    meaning('Vacancy', 'jobTitle');
    meaning('Opening', 'jobTitle');
    meaning('Requisition', 'jobTitle');
    // Step 8 comes before step 9.
    meaning('Job Name', 'jobTitle');
  });

  it('step 9: "name", "candidate" or "applicant" is Candidate Name', () => {
    meaning('Name', 'candidateName');
    meaning('Full Name', 'candidateName');
    meaning('Applicant', 'candidateName');
    meaning('Candidate', 'candidateName');
    meaning('Applicant Name', 'candidateName');
    meaning('First Name', 'candidateName');
    meaning('Last Name', 'candidateName');
  });

  it('step 10: anything else is not used', () => {
    none('Recruiter');
    none('Referred By');
    none('Assessment');
    none('Lead');
    none('');
    none('   ');
  });

  it('steps apply in order: the first that applies decides', () => {
    meaning('Candidate Email', 'email'); // 1 before 9
    none('Candidate ID'); // 2 before 9
    none('Status Notes'); // 2 before 5
    meaning('Status Date Time', 'statusDate'); // 3 before 4
    none('Applied Date'); // 4
    meaning('Manager Name', 'hiringManager'); // 6 before 9
    meaning('Candidate Score', 'assessmentScore'); // 7 before 9
    meaning('Role Name', 'jobTitle'); // 8 before 9
  });

  it('words are whole words: "score" inside "scorecard" or "id" inside "identifier" does not count', () => {
    none('Scorecard');
    meaning('Candidate Identifier', 'candidateName');
  });

  it('capitals and punctuation are ignored', () => {
    meaning('CURRENT STATUS', 'status');
    meaning('Current Status:', 'status');
    meaning('Test Score (%)', 'assessmentScore');
    meaning('Hiring Mgr.', 'hiringManager');
    meaning('last status change', 'statusDate');
    meaning('E-MAIL ADDRESS', 'email');
    none('Phone #');
  });
});

describe('columns', () => {
  it('throws ExportError when there is no Status column', () => {
    const headers = STANDARD_HEADERS.filter((h) => h !== 'Status');
    expect(() => analyse(makeTable([person()], headers), AS_OF)).toThrow(ExportError);
  });

  it('matches headers ignoring capitalisation, extra spaces and order', () => {
    const headers = [' status ', 'ASSESSMENT SCORE', 'hiring  manager', 'Email', 'candidate name', 'Job title', 'Status  Date'];
    const analysis = analyse(
      makeTable(
        [
          person({ status: 'Offer Sent', statusDate: daysBefore(AS_OF, 9), candidateName: 'Ana Ruiz' }),
          person({ status: 'New candidate', statusDate: AS_OF }),
        ],
        headers,
      ),
      AS_OF,
    );
    expect(analysis.columns.missing).toEqual([]);
    expect(analysis.columns.unrecognised).toEqual([]);
    expect(analysis.warnings).toEqual([]);
    const app = row(analysis, 2);
    expect(app.candidateName).toBe('Ana Ruiz');
    expect(app.outcome).toBe('stuck');
    expect(app.daysInStatus).toBe(9);
  });

  it('the required columns are Status, Status Date, Hiring Manager and Candidate Name', () => {
    expect([...REQUIRED_COLUMNS].sort()).toEqual(['candidateName', 'hiringManager', 'status', 'statusDate']);
  });

  for (const [key, heading] of [
    ['status', 'Status'],
    ['statusDate', 'Status Date'],
    ['hiringManager', 'Hiring Manager'],
    ['candidateName', 'Candidate Name'],
  ] as const) {
    it(`a file without a ${heading} column is not processed: ExportError naming ${heading}`, () => {
      const headers = STANDARD_HEADERS.filter((h) => h !== heading);
      const message = exportErrorMessage(makeTable([person({ status: 'Interview Requested' })], headers));
      expect(message, key).toContain(heading);
    });
  }

  it('names every missing required column at once, and the headings found', () => {
    const headers = STANDARD_HEADERS.filter((h) => h !== 'Hiring Manager' && h !== 'Candidate Name');
    const message = exportErrorMessage(makeTable([person()], headers));
    expect(message).toContain('Hiring Manager');
    expect(message).toContain('Candidate Name');
    // The headings that were found are listed.
    expect(message).toContain('Job Title');
    expect(message).toContain('Assessment Score');
  });

  it('a file with only a Status column is not processed', () => {
    const table: RawTable = { headers: ['Status'], rows: [{ rowNumber: 2, cells: ['Interview Requested'] }] };
    const message = exportErrorMessage(table);
    for (const heading of ['Status Date', 'Hiring Manager', 'Candidate Name']) expect(message).toContain(heading);
  });

  it('a header-only file without a required column is not processed either', () => {
    expect(() => analyse(makeTable([], ['Status', 'Status Date', 'Candidate Name']), AS_OF)).toThrow(ExportError);
  });

  it('treats the missing optional columns (Email, Job Title, Assessment Score) as blank and warns', () => {
    const headers = STANDARD_HEADERS.filter((h) => h !== 'Email' && h !== 'Job Title' && h !== 'Assessment Score');
    const analysis = analyse(
      makeTable(
        [
          person({ status: 'Assessment Completed' }),
          person({ status: 'New candidate', statusDate: daysBefore(AS_OF, 20) }),
        ],
        headers,
      ),
      AS_OF,
    );
    expect([...analysis.columns.missing].sort()).toEqual(['assessmentScore', 'email', 'jobTitle']);
    expect(warningCodes(analysis)).toContain('missing_columns');
    expect(row(analysis, 2).email).toBe('');
    expect(row(analysis, 2).jobTitle).toBe('');
    expect(row(analysis, 2).assessmentScore).toBe('');
    expect(issueCodes(row(analysis, 2))).toEqual(['missing_assessment_score', 'missing_email', 'missing_job_title']);
    expect(issueCodes(row(analysis, 3))).toEqual(['missing_email', 'missing_job_title']);
    expect(row(analysis, 2).outcome).toBe('stuck');
    expect(row(analysis, 3).outcome).toBe('stuck');
    expect(rowNumbers(reportFor(analysis, 'Dana Wu').stuck)).toEqual([3, 2]);
    expect(sumCounts(analysis)).toBe(2);
  });

  it('a single missing optional column is processed with a warning', () => {
    for (const heading of ['Email', 'Job Title', 'Assessment Score']) {
      const headers = STANDARD_HEADERS.filter((h) => h !== heading);
      const analysis = analyse(makeTable([person({ status: 'Offer Sent', statusDate: daysBefore(AS_OF, 9) })], headers), AS_OF);
      expect(analysis.columns.missing, heading).toHaveLength(1);
      expect(warningCodes(analysis), heading).toContain('missing_columns');
      expect(row(analysis, 2).outcome, heading).toBe('stuck');
    }
  });

  it('keeps extra columns in extraColumns and warns about them', () => {
    const headers = [...STANDARD_HEADERS, 'Source', 'Recruiter Notes'];
    const analysis = analyse(
      makeTable([person({ extra: { Source: 'Indeed', 'Recruiter Notes': 'Called twice' } })], headers),
      AS_OF,
    );
    expect(row(analysis, 2).extraColumns).toEqual({ Source: 'Indeed', 'Recruiter Notes': 'Called twice' });
    expect([...analysis.columns.unrecognised].sort()).toEqual(['Recruiter Notes', 'Source']);
    expect(analysis.columns.missing).toEqual([]);
    expect(warningCodes(analysis)).toContain('unrecognised_columns');
    expect(warningCodes(analysis)).not.toContain('missing_columns');
  });

  it('treats a missing cell at the end of a short row as blank', () => {
    const analysis = analyse(
      {
        headers: STANDARD_HEADERS,
        rows: [{ rowNumber: 2, cells: ['Ana Ruiz', 'ana@example.com', 'Plumber', 'Dana Wu', 'Offer Sent'] }],
      },
      AS_OF,
    );
    const app = row(analysis, 2);
    expect(app.statusDateText).toBe('');
    expect(app.assessmentScore).toBe('');
    expect(issueCodes(app)).toEqual(['missing_assessment_score', 'missing_status_date']);
  });

  it('columns.headings shows the standard headings as written', () => {
    const analysis = analyse(makeTable([person()]), AS_OF);
    expect(analysis.columns.headings).toEqual({
      candidateName: 'Candidate Name',
      email: 'Email',
      jobTitle: 'Job Title',
      hiringManager: 'Hiring Manager',
      status: 'Status',
      statusDate: 'Status Date',
      assessmentScore: 'Assessment Score',
    });
  });
});

describe('columns matched by meaning', () => {
  const MEANING: Record<string, string> = {
    'Candidate Name': 'Applicant',
    Email: 'E-mail Address',
    'Job Title': 'Position',
    'Hiring Manager': 'Manager',
    Status: 'Current Status',
    'Status Date': 'Last Status Change',
    'Assessment Score': 'Test Score',
  };

  const rows = (): RowSpec[] => [
    person({ candidateName: 'Ana Ruiz', status: 'Offer Sent', statusDate: daysBefore(AS_OF, 9) }),
    person({ status: 'Assessment Completed', statusDate: daysBefore(AS_OF, 2), assessmentScore: '' }),
    person({ status: 'New candidate', statusDate: daysBefore(AS_OF, 1), hiringManager: 'Mike Torres' }),
    person({ status: 'Rejected', statusDate: daysBefore(AS_OF, 30) }),
  ];

  it('the same rows under headings matched by meaning give the same results, silently', () => {
    const spec = rows();
    const standard = analyse(makeTable(spec), AS_OF);
    const meaning = analyse(withHeadings(spec, MEANING), AS_OF);
    const strip = (a: Analysis) =>
      a.applications.map((x) => [x.rowNumber, x.candidateName, x.email, x.jobTitle, x.hiringManager, x.status, x.statusDate, x.assessmentScore, x.outcome, issueCodes(x)]);
    expect(strip(meaning)).toEqual(strip(standard));
    expect(meaning.counts).toEqual(standard.counts);
    expect(meaning.warnings).toEqual([]);
    expect(meaning.columns.missing).toEqual([]);
    expect(meaning.columns.unrecognised).toEqual([]);
    expect(meaning.columns.headings).toEqual({
      candidateName: 'Applicant',
      email: 'E-mail Address',
      jobTitle: 'Position',
      hiringManager: 'Manager',
      status: 'Current Status',
      statusDate: 'Last Status Change',
      assessmentScore: 'Test Score',
    });
  });

  it('"First Name" + "Last Name" form the candidate name, first name first', () => {
    const headers = ['First Name', 'Last Name', 'Email', 'Job Title', 'Hiring Manager', 'Status', 'Status Date', 'Assessment Score'];
    const table: RawTable = {
      headers,
      rows: [{ rowNumber: 2, cells: ['Rosa', 'Lopez', 'rosa@x.com', 'Plumber', 'Dana Wu', 'Offer Sent', '2026-11-10', '80'] }],
    };
    const analysis = analyse(table, AS_OF);
    expect(row(analysis, 2).candidateName).toBe('Rosa Lopez');
    expect(row(analysis, 2).outcome).toBe('stuck');
    expect(analysis.columns.headings.candidateName).toBe('First Name + Last Name');
    expect(analysis.columns.unrecognised).toEqual([]);
    expect(analysis.columns.missing).toEqual([]);
    // Only the date warning (one row, 20 days old); nothing about the columns.
    expect(warningCodes(analysis)).toEqual(['stale_export']);
  });

  it('first name first even when the last name column comes first', () => {
    const table: RawTable = {
      headers: ['Last Name', 'Status', 'First Name', 'Status Date', 'Hiring Manager'],
      rows: [{ rowNumber: 2, cells: ['Lopez', 'Offer Sent', 'Rosa', '2026-11-10', 'Dana Wu'] }],
    };
    expect(row(analyse(table, AS_OF), 2).candidateName).toBe('Rosa Lopez');
  });

  it('"Given Name" + "Surname", and "Given Name" + "Family Name", work too', () => {
    for (const last of ['Surname', 'Family Name']) {
      const table: RawTable = {
        headers: ['Given Name', last, 'Status', 'Status Date', 'Hiring Manager'],
        rows: [{ rowNumber: 2, cells: ['Rosa', 'Lopez', 'Offer Sent', '2026-11-10', 'Dana Wu'] }],
      };
      const analysis = analyse(table, AS_OF);
      expect(row(analysis, 2).candidateName, last).toBe('Rosa Lopez');
      expect(analysis.columns.headings.candidateName, last).toBe(`Given Name + ${last}`);
    }
  });

  it('an exact heading wins: "Status Date" with "Last Status Change" uses Status Date; the other is unrecognised', () => {
    const table: RawTable = {
      headers: [...STANDARD_HEADERS, 'Last Status Change'],
      rows: [{ rowNumber: 2, cells: ['Ana', 'ana@x.com', 'Plumber', 'Dana Wu', 'Offer Sent', '2026-11-10', '80', '2026-11-28'] }],
    };
    const analysis = analyse(table, AS_OF);
    expect(row(analysis, 2).statusDate).toBe('2026-11-10');
    expect(row(analysis, 2).outcome).toBe('stuck');
    expect(analysis.columns.headings.statusDate).toBe('Status Date');
    expect(analysis.columns.unrecognised).toEqual(['Last Status Change']);
    expect(row(analysis, 2).extraColumns).toEqual({ 'Last Status Change': '2026-11-28' });
    expect(warningCodes(analysis)).not.toContain('ambiguous_columns');
  });

  it('an exact "Status" wins over "Current Status"', () => {
    const table: RawTable = {
      headers: ['Current Status', ...STANDARD_HEADERS],
      rows: [{ rowNumber: 2, cells: ['Hired', 'Ana', 'ana@x.com', 'Plumber', 'Dana Wu', 'Offer Sent', '2026-11-10', '80'] }],
    };
    const analysis = analyse(table, AS_OF);
    expect(row(analysis, 2).status).toBe('Offer Sent');
    expect(analysis.columns.headings.status).toBe('Status');
    expect(analysis.columns.unrecognised).toEqual(['Current Status']);
  });

  it('two meaning matches for a required column and no exact heading: ExportError naming both headings', () => {
    const table: RawTable = {
      headers: ['Candidate Name', 'Hiring Manager', 'Status', 'Status Changed', 'Last Status Change'],
      rows: [{ rowNumber: 2, cells: ['Ana', 'Dana Wu', 'Offer Sent', '2026-11-10', '2026-11-12'] }],
    };
    const message = exportErrorMessage(table);
    expect(message).toContain('Status Changed');
    expect(message).toContain('Last Status Change');
  });

  it('two meaning matches for Status ("Current Status", "Pipeline Stage"): ExportError naming both', () => {
    const table: RawTable = {
      headers: ['Candidate Name', 'Hiring Manager', 'Current Status', 'Pipeline Stage', 'Status Date'],
      rows: [{ rowNumber: 2, cells: ['Ana', 'Dana Wu', 'Offer Sent', 'Offer', '2026-11-10'] }],
    };
    const message = exportErrorMessage(table);
    expect(message).toContain('Current Status');
    expect(message).toContain('Pipeline Stage');
  });

  it('two meaning matches for an optional column: ambiguous_columns warning, value treated as blank', () => {
    const table: RawTable = {
      headers: ['Candidate Name', 'Email', 'Job Title', 'Hiring Manager', 'Status', 'Status Date', 'Test Score', 'Assessment Result'],
      rows: [{ rowNumber: 2, cells: ['Ana', 'ana@x.com', 'Plumber', 'Dana Wu', 'Offer Sent', '2026-11-10', '80', 'Pass'] }],
    };
    const analysis = analyse(table, AS_OF);
    expect(warningCodes(analysis)).toContain('ambiguous_columns');
    const warning = analysis.warnings.find((w) => w.code === 'ambiguous_columns');
    expect(warning?.message).toContain('Test Score');
    expect(warning?.message).toContain('Assessment Result');
    expect(analysis.columns.missing).toContain('assessmentScore');
    expect(analysis.columns.headings.assessmentScore).toBeUndefined();
    expect(row(analysis, 2).assessmentScore).toBe('');
    // A blank score at Offer Sent is a data problem; the row is still judged.
    expect(row(analysis, 2).outcome).toBe('stuck');
    expect(issueCodes(row(analysis, 2))).toEqual(['missing_assessment_score']);
  });

  it('an unrecognised heading keeps its values and is named in the existing warning', () => {
    const table = withHeadings([person({ extra: { 'Candidate ID': 'C-17' } })], {}, [...STANDARD_HEADERS, 'Candidate ID']);
    const analysis = analyse(table, AS_OF);
    expect(analysis.columns.unrecognised).toEqual(['Candidate ID']);
    expect(row(analysis, 2).extraColumns).toEqual({ 'Candidate ID': 'C-17' });
    expect(warningCodes(analysis)).toContain('unrecognised_columns');
  });

  it('"Last Updated" is not a Status Date, so a file with it instead is not processed', () => {
    const message = exportErrorMessage(withHeadings([person()], { 'Status Date': 'Last Updated' }));
    expect(message).toContain('Status Date');
  });
});

describe('warnings', () => {
  it('gives no warnings for a normal file', () => {
    const analysis = analyse(
      makeTable([
        person({ status: 'Offer Sent', statusDate: daysBefore(AS_OF, 20) }),
        person({ status: 'New candidate', statusDate: daysBefore(AS_OF, 1) }),
      ]),
      AS_OF,
    );
    expect(analysis.warnings).toEqual([]);
  });

  it('no_rows: header only', () => {
    const analysis = analyse(makeTable([]), AS_OF);
    expect(warningCodes(analysis)).toEqual(['no_rows']);
    expect(analysis.totalRows).toBe(0);
    expect(analysis.applications).toEqual([]);
    expect(analysis.managerReports).toEqual([]);
    expect(analysis.needsCheck).toEqual([]);
    expect(analysis.counts).toEqual({
      stuck: 0,
      needs_check: 0,
      not_yet_stuck: 0,
      closed: 0,
      duplicate: 0,
      superseded: 0,
    });
  });

  it('stale_export: the newest usable date is more than 7 days before the date counted to', () => {
    const stale = analyse(
      makeTable([
        person({ status: 'Offer Sent', statusDate: daysBefore(AS_OF, 8) }),
        person({ status: 'Offer Sent', statusDate: daysBefore(AS_OF, 30) }),
      ]),
      AS_OF,
    );
    expect(warningCodes(stale)).toEqual(['stale_export']);
  });

  it('no stale_export when the newest usable date is exactly 7 days old', () => {
    const fresh = analyse(
      makeTable([
        person({ status: 'Offer Sent', statusDate: daysBefore(AS_OF, 7) }),
        person({ status: 'Offer Sent', statusDate: daysBefore(AS_OF, 30) }),
      ]),
      AS_OF,
    );
    expect(warningCodes(fresh)).toEqual([]);
  });

  it('short_coverage: no usable date is more than 7 days old', () => {
    const short = analyse(
      makeTable([
        person({ status: 'Offer Sent', statusDate: daysBefore(AS_OF, 7) }),
        person({ status: 'Offer Sent', statusDate: daysBefore(AS_OF, 0) }),
      ]),
      AS_OF,
    );
    expect(warningCodes(short)).toEqual(['short_coverage']);
  });

  it('no short_coverage when one usable date is 8 days old', () => {
    const covered = analyse(
      makeTable([
        person({ status: 'Offer Sent', statusDate: daysBefore(AS_OF, 8) }),
        person({ status: 'Offer Sent', statusDate: daysBefore(AS_OF, 0) }),
      ]),
      AS_OF,
    );
    expect(warningCodes(covered)).toEqual([]);
  });

  it('neither date warning when no date is usable', () => {
    const analysis = analyse(
      makeTable([
        person({ status: 'Offer Sent', statusDate: '' }),
        person({ status: 'Offer Sent', statusDate: 'TBD' }),
        person({ status: 'Offer Sent', statusDate: daysBefore(AS_OF, -3) }),
      ]),
      AS_OF,
    );
    expect(warningCodes(analysis)).toEqual([]);
  });

  it('future and unreadable dates are not used for the date warnings', () => {
    const analysis = analyse(
      makeTable([
        person({ status: 'Offer Sent', statusDate: daysBefore(AS_OF, 20) }),
        person({ status: 'Offer Sent', statusDate: daysBefore(AS_OF, -2) }),
      ]),
      AS_OF,
    );
    // The only usable date is 20 days old, so the export looks stale.
    expect(warningCodes(analysis)).toEqual(['stale_export']);
  });

  it('missing_columns and unrecognised_columns together', () => {
    const headers = ['Candidate Name', 'Hiring Manager', 'Status', 'Status Date', 'Source'];
    const analysis = analyse(makeTable([person({ extra: { Source: 'x' } })], headers), AS_OF);
    expect(warningCodes(analysis)).toEqual(['missing_columns', 'short_coverage', 'unrecognised_columns']);
    expect(analysis.columns.unrecognised).toEqual(['Source']);
  });

  it('repaired_rows: names every row the reader repaired', () => {
    const table = makeTable(
      Array.from({ length: 30 }, (_, i) =>
        person({ status: 'Offer Sent', statusDate: daysBefore(AS_OF, i % 2 === 0 ? 3 : 20) }),
      ),
    );
    const analysis = analyse({ ...table, repairedRows: [13, 27] }, AS_OF);
    expect(warningCodes(analysis)).toEqual(['repaired_rows']);
    const warning = analysis.warnings.find((w) => w.code === 'repaired_rows');
    expect(warning?.message).toMatch(/\b13\b/);
    expect(warning?.message).toMatch(/\b27\b/);
    // The repair is reported, but the rows are judged as usual.
    expect(analysis.totalRows).toBe(30);
    expect(sumCounts(analysis)).toBe(30);
  });

  it('no repaired_rows warning when repairedRows is empty or absent', () => {
    const rows = [
      person({ status: 'Offer Sent', statusDate: daysBefore(AS_OF, 20) }),
      person({ status: 'New candidate', statusDate: daysBefore(AS_OF, 1) }),
    ];
    expect(warningCodes(analyse({ ...makeTable(rows), repairedRows: [] }, AS_OF))).toEqual([]);
    expect(warningCodes(analyse(makeTable(rows), AS_OF))).toEqual([]);
  });

  it('repaired_rows is given alongside other warnings', () => {
    const table = makeTable([person({ extra: { Notes: 'x' } })], [...STANDARD_HEADERS, 'Notes']);
    const analysis = analyse({ ...table, repairedRows: [2] }, AS_OF);
    expect(warningCodes(analysis)).toEqual(['repaired_rows', 'short_coverage', 'unrecognised_columns']);
  });

  it('gives every warning a plain-English message', () => {
    const analysis = analyse(makeTable([], ['Candidate Name', 'Hiring Manager', 'Status', 'Status Date', 'Source']), AS_OF);
    expect(analysis.warnings.length).toBeGreaterThan(0);
    for (const warning of analysis.warnings) expect(warning.message.trim().length).toBeGreaterThan(0);
  });
});

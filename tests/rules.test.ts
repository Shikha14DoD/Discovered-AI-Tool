import { describe, expect, it } from 'vitest';
import {
  ACTIVE_STATUSES,
  ALWAYS_STUCK_STATUSES,
  CLOSED_STATUSES,
  ExportError,
  SCORE_EXPECTED_STATUSES,
  STATUS_WORDING,
  analyse,
} from '../src/core';
import type { ActiveStatus, Analysis, Application } from '../src/core';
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
  // The reason starts from the agreed wording (an implementation may add to it,
  // for example "days unknown", but must not replace it).
  expect(app.reason).toContain(STATUS_WORDING[status].reason(app.daysInStatus));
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

      it('is stuck with unknown days when the date is valid only day first', () => {
        const { app } = one({ status, statusDate: '25/11/2026' });
        expect(app.daysInStatus).toBeNull();
        expect(app.statusDate).toBeNull();
        expectStuckWording(app);
        expect(issueCodes(app)).toEqual(['day_first_status_date']);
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

  it('a day-first date (25/11/2026) is not accepted and sends the row to Please check', () => {
    const { app } = one({ status: 'Send Assessment', statusDate: '25/11/2026' });
    expect(app.outcome).toBe('needs_check');
    expect(app.statusDate).toBeNull();
    expect(issueCodes(app)).toEqual(['day_first_status_date']);
  });

  it('an impossible date (02/30/2026) sends the row to Please check', () => {
    const { app } = one({ status: 'New candidate', statusDate: '02/30/2026' });
    expect(app.outcome).toBe('needs_check');
    expect(issueCodes(app)).toEqual(['invalid_status_date']);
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
    expect(analysis.counts).toEqual({ stuck: 1, needs_check: 0, not_yet_stuck: 0, closed: 0, duplicate: 1 });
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

describe('conflicting rows (same email and job, different details)', () => {
  it('marks both rows and judges each normally', () => {
    const analysis = analyse(
      makeTable([
        person({
          email: 'rosa@example.com',
          jobTitle: 'Plumber',
          status: 'Interview Scheduled',
          statusDate: daysBefore(AS_OF, 13),
        }),
        person({
          email: 'ROSA@example.com',
          jobTitle: 'plumber',
          status: 'New candidate',
          statusDate: daysBefore(AS_OF, 2),
        }),
      ]),
      AS_OF,
    );
    const first = row(analysis, 2);
    const second = row(analysis, 3);
    expect(first.outcome).toBe('stuck');
    expect(issueCodes(first)).toEqual(['conflicting_rows']);
    expect(first.conflictsWithRows).toEqual([3]);
    expect(second.outcome).toBe('needs_check');
    expect(issueCodes(second)).toEqual(['conflicting_rows']);
    expect(second.conflictsWithRows).toEqual([2]);
    expect(rowNumbers(analysis.needsCheck)).toEqual([2, 3]);
    const dana = reportFor(analysis, 'Dana Wu');
    expect(rowNumbers(dana.stuck)).toEqual([2]);
    expect(rowNumbers(dana.needsCheck)).toEqual([3]);
  });

  it('lists every other conflicting row', () => {
    const base = { email: 'x@example.com', jobTitle: 'Plumber' };
    const analysis = analyse(
      makeTable([
        person({ ...base, status: 'New candidate' }),
        person({ ...base, status: 'Send Assessment' }),
        person({ ...base, status: 'Offer Sent' }),
      ]),
      AS_OF,
    );
    expect([...row(analysis, 2).conflictsWithRows].sort()).toEqual([3, 4]);
    expect([...row(analysis, 3).conflictsWithRows].sort()).toEqual([2, 4]);
    expect([...row(analysis, 4).conflictsWithRows].sort()).toEqual([2, 3]);
  });

  it('the same person applying for different jobs is not a conflict', () => {
    const analysis = analyse(
      makeTable([
        person({ email: 'lena@example.com', jobTitle: 'Plumber', candidateName: 'Lena Lee' }),
        person({ email: 'lena@example.com', jobTitle: 'Electrician', candidateName: 'Lena Lee' }),
      ]),
      AS_OF,
    );
    for (const app of analysis.applications) {
      expect(app.issues).toEqual([]);
      expect(app.conflictsWithRows).toEqual([]);
      expect(app.outcome).toBe('not_yet_stuck');
    }
  });

  it('rows with a blank email or blank job title are never in conflict', () => {
    const analysis = analyse(
      makeTable([
        person({ email: '', jobTitle: 'Plumber', status: 'New candidate' }),
        person({ email: '', jobTitle: 'Plumber', status: 'Send Assessment' }),
        person({ email: 'y@example.com', jobTitle: '', status: 'New candidate' }),
        person({ email: 'y@example.com', jobTitle: '', status: 'Send Assessment' }),
      ]),
      AS_OF,
    );
    for (const app of analysis.applications) {
      expect(app.conflictsWithRows).toEqual([]);
      expect(issueCodes(app)).not.toContain('conflicting_rows');
    }
  });

  it('a closed row does not conflict with an active row', () => {
    const analysis = analyse(
      makeTable([
        person({ email: 'z@example.com', jobTitle: 'Plumber', status: 'Rejected' }),
        person({ email: 'z@example.com', jobTitle: 'Plumber', status: 'New candidate' }),
      ]),
      AS_OF,
    );
    expect(row(analysis, 2).conflictsWithRows).toEqual([]);
    expect(row(analysis, 3).conflictsWithRows).toEqual([]);
    expect(row(analysis, 3).outcome).toBe('not_yet_stuck');
  });

  it('a duplicate row is not counted as a conflict', () => {
    const original = person({ email: 'w@example.com', jobTitle: 'Plumber', status: 'New candidate' });
    const analysis = analyse(
      makeTable([
        original,
        { ...original },
        person({ email: 'w@example.com', jobTitle: 'Plumber', status: 'Offer Sent' }),
      ]),
      AS_OF,
    );
    expect(row(analysis, 3).outcome).toBe('duplicate');
    expect(row(analysis, 3).conflictsWithRows).toEqual([]);
    expect(row(analysis, 2).conflictsWithRows).toEqual([4]);
    expect(row(analysis, 4).conflictsWithRows).toEqual([2]);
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
        person({ status: 'Send Assessment', statusDate: '25/11/2026' }), // 7 needs_check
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
    expect(analysis.counts).toEqual({ stuck: 1, needs_check: 2, not_yet_stuck: 1, closed: 1, duplicate: 0 });
    expect(rowNumbers(analysis.applications)).toEqual([2, 3, 4, 5, 6]);
    expect(analysis.asOf).toBe(AS_OF);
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

  it('treats a missing optional column as blank on every row and warns', () => {
    const headers = STANDARD_HEADERS.filter((h) => h !== 'Hiring Manager' && h !== 'Assessment Score');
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
    expect([...analysis.columns.missing].sort()).toEqual(['assessmentScore', 'hiringManager']);
    expect(warningCodes(analysis)).toContain('missing_columns');
    expect(issueCodes(row(analysis, 2))).toEqual(['missing_assessment_score', 'missing_hiring_manager']);
    expect(issueCodes(row(analysis, 3))).toEqual(['missing_hiring_manager']);
    expect(row(analysis, 2).outcome).toBe('stuck');
    expect(row(analysis, 3).outcome).toBe('stuck');
    expect(analysis.managerReports).toEqual([]);
    expect(row(analysis, 2).hiringManager).toBe('');
  });

  it('without a Status Date column, always-stuck rows are stuck with unknown days and others need checking', () => {
    const headers = STANDARD_HEADERS.filter((h) => h !== 'Status Date');
    const analysis = analyse(
      makeTable([person({ status: 'Interview Requested' }), person({ status: 'Offer Sent' })], headers),
      AS_OF,
    );
    expect(analysis.columns.missing).toEqual(['statusDate']);
    expect(row(analysis, 2).outcome).toBe('stuck');
    expect(row(analysis, 2).daysInStatus).toBeNull();
    expect(row(analysis, 3).outcome).toBe('needs_check');
    expect(issueCodes(row(analysis, 3))).toEqual(['missing_status_date']);
  });

  it('a file with only a Status column still works', () => {
    const analysis = analyse(
      { headers: ['Status'], rows: [{ rowNumber: 2, cells: ['Interview Requested'] }, { rowNumber: 3, cells: ['Hired'] }] },
      AS_OF,
    );
    expect(analysis.columns.missing).toHaveLength(6);
    expect(row(analysis, 2).outcome).toBe('stuck');
    expect(row(analysis, 3).outcome).toBe('closed');
    expect(sumCounts(analysis)).toBe(2);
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
    expect(analysis.counts).toEqual({ stuck: 0, needs_check: 0, not_yet_stuck: 0, closed: 0, duplicate: 0 });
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
    const headers = ['Status', 'Status Date', 'Source'];
    const analysis = analyse(makeTable([person({ extra: { Source: 'x' } })], headers), AS_OF);
    expect(warningCodes(analysis)).toEqual(['missing_columns', 'short_coverage', 'unrecognised_columns']);
    expect(analysis.columns.unrecognised).toEqual(['Source']);
  });

  it('gives every warning a plain-English message', () => {
    const analysis = analyse(makeTable([], ['Status', 'Source']), AS_OF);
    expect(analysis.warnings.length).toBeGreaterThan(0);
    for (const warning of analysis.warnings) expect(warning.message.trim().length).toBeGreaterThan(0);
  });
});

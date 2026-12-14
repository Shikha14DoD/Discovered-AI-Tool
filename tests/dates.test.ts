import { describe, expect, it } from 'vitest';
import { normaliseStatus, parseStatusDate } from '../src/core';

describe('parseStatusDate: accepted formats', () => {
  it('reads ISO dates', () => {
    expect(parseStatusDate('2026-11-10')).toEqual({ kind: 'valid', date: '2026-11-10' });
    expect(parseStatusDate('2026-01-05')).toEqual({ kind: 'valid', date: '2026-01-05' });
  });

  it('reads "12 Nov 2026" (short month name)', () => {
    expect(parseStatusDate('12 Nov 2026')).toEqual({ kind: 'valid', date: '2026-11-12' });
    expect(parseStatusDate('1 Feb 2026')).toEqual({ kind: 'valid', date: '2026-02-01' });
  });

  it('reads "12 November 2026" (full month name)', () => {
    expect(parseStatusDate('12 November 2026')).toEqual({ kind: 'valid', date: '2026-11-12' });
    expect(parseStatusDate('3 September 2026')).toEqual({ kind: 'valid', date: '2026-09-03' });
  });

  it('reads slashed dates month first (US): 11/12/2026 is 12 November', () => {
    expect(parseStatusDate('11/12/2026')).toEqual({ kind: 'valid', date: '2026-11-12' });
    expect(parseStatusDate('11/30/2026')).toEqual({ kind: 'valid', date: '2026-11-30' });
    expect(parseStatusDate('01/02/2026')).toEqual({ kind: 'valid', date: '2026-01-02' });
  });

  it('reads slashed dates without leading zeros', () => {
    expect(parseStatusDate('2/3/2026')).toEqual({ kind: 'valid', date: '2026-02-03' });
  });

  it('accepts 29 February only in a leap year', () => {
    expect(parseStatusDate('2028-02-29')).toEqual({ kind: 'valid', date: '2028-02-29' });
    expect(parseStatusDate('2027-02-29').kind).toBe('invalid');
    expect(parseStatusDate('02/29/2028')).toEqual({ kind: 'valid', date: '2028-02-29' });
  });

  it('ignores surrounding spaces', () => {
    expect(parseStatusDate('  2026-11-10  ')).toEqual({ kind: 'valid', date: '2026-11-10' });
    expect(parseStatusDate(' 12 Nov 2026\t')).toEqual({ kind: 'valid', date: '2026-11-12' });
    expect(parseStatusDate(' 11/12/2026 ')).toEqual({ kind: 'valid', date: '2026-11-12' });
  });
});

describe('parseStatusDate: numeric dates with "/", "-" or "." separators', () => {
  it('reads year-first dates with each separator', () => {
    expect(parseStatusDate('2026/11/10')).toEqual({ kind: 'valid', date: '2026-11-10' });
    expect(parseStatusDate('2026.11.10')).toEqual({ kind: 'valid', date: '2026-11-10' });
    expect(parseStatusDate('2026-11-10')).toEqual({ kind: 'valid', date: '2026-11-10' });
    expect(parseStatusDate('2026/2/3')).toEqual({ kind: 'valid', date: '2026-02-03' });
  });

  it('reads year-last dates month first with each separator: 11/02/2026, 11-02-2026, 11.02.2026', () => {
    expect(parseStatusDate('11/02/2026')).toEqual({ kind: 'valid', date: '2026-11-02' });
    expect(parseStatusDate('11-02-2026')).toEqual({ kind: 'valid', date: '2026-11-02' });
    expect(parseStatusDate('11.02.2026')).toEqual({ kind: 'valid', date: '2026-11-02' });
  });

  it('reads a two-digit year as 2000 + yy: 11/02/26 is 2 November 2026', () => {
    expect(parseStatusDate('11/02/26')).toEqual({ kind: 'valid', date: '2026-11-02' });
    expect(parseStatusDate('11-02-26')).toEqual({ kind: 'valid', date: '2026-11-02' });
    expect(parseStatusDate('11.02.26')).toEqual({ kind: 'valid', date: '2026-11-02' });
    expect(parseStatusDate('1/2/26')).toEqual({ kind: 'valid', date: '2026-01-02' });
    expect(parseStatusDate('12/31/27')).toEqual({ kind: 'valid', date: '2027-12-31' });
  });

  it('reads a date that is valid both ways month first: 05/11/2026 is 11 May', () => {
    expect(parseStatusDate('05/11/2026')).toEqual({ kind: 'valid', date: '2026-05-11' });
    expect(parseStatusDate('05/06/2026')).toEqual({ kind: 'valid', date: '2026-05-06' });
    expect(parseStatusDate('12/12/2026')).toEqual({ kind: 'valid', date: '2026-12-12' });
  });
});

describe('parseStatusDate: dates valid only day first', () => {
  it('reads 25/11/2026 as 25 November 2026 (valid, no longer Please check)', () => {
    expect(parseStatusDate('25/11/2026')).toEqual({ kind: 'valid', date: '2026-11-25' });
  });

  it('reads day-first dates with "-" and "." separators and two-digit years', () => {
    expect(parseStatusDate('25-11-2026')).toEqual({ kind: 'valid', date: '2026-11-25' });
    expect(parseStatusDate('25.11.2026')).toEqual({ kind: 'valid', date: '2026-11-25' });
    expect(parseStatusDate('25/11/26')).toEqual({ kind: 'valid', date: '2026-11-25' });
    expect(parseStatusDate('13/01/2026')).toEqual({ kind: 'valid', date: '2026-01-13' });
    expect(parseStatusDate('31/12/2026')).toEqual({ kind: 'valid', date: '2026-12-31' });
  });

  it('reads 29/02 day first only in a leap year', () => {
    expect(parseStatusDate('29/02/2028')).toEqual({ kind: 'valid', date: '2028-02-29' });
    expect(parseStatusDate('29/02/2027').kind).toBe('invalid');
  });

  it('reads each date on its own: a day-first date does not change how the next date is read', () => {
    expect(parseStatusDate('25/11/2026')).toEqual({ kind: 'valid', date: '2026-11-25' });
    expect(parseStatusDate('11/12/2026')).toEqual({ kind: 'valid', date: '2026-11-12' });
    expect(parseStatusDate('13/01/2026')).toEqual({ kind: 'valid', date: '2026-01-13' });
    expect(parseStatusDate('01/02/2026')).toEqual({ kind: 'valid', date: '2026-01-02' });
  });
});

describe('parseStatusDate: month names, ordinals and times', () => {
  it('reads ordinal day numbers: "12th November 2026", "1st Feb 2026", "22nd Nov 2026", "23rd November 2026"', () => {
    expect(parseStatusDate('12th November 2026')).toEqual({ kind: 'valid', date: '2026-11-12' });
    expect(parseStatusDate('1st Feb 2026')).toEqual({ kind: 'valid', date: '2026-02-01' });
    expect(parseStatusDate('22nd Nov 2026')).toEqual({ kind: 'valid', date: '2026-11-22' });
    expect(parseStatusDate('23rd November 2026')).toEqual({ kind: 'valid', date: '2026-11-23' });
  });

  it('reads the month before the day: "Nov 12, 2026" and "December 1, 2026"', () => {
    expect(parseStatusDate('Nov 12, 2026')).toEqual({ kind: 'valid', date: '2026-11-12' });
    expect(parseStatusDate('December 1, 2026')).toEqual({ kind: 'valid', date: '2026-12-01' });
  });

  it('ignores a time after the date', () => {
    expect(parseStatusDate('2026-11-10 09:30')).toEqual({ kind: 'valid', date: '2026-11-10' });
    expect(parseStatusDate('11/10/2026 2:05 PM')).toEqual({ kind: 'valid', date: '2026-11-10' });
    expect(parseStatusDate('12 Nov 2026 09:30:15')).toEqual({ kind: 'valid', date: '2026-11-12' });
    expect(parseStatusDate('25/11/2026 10:00')).toEqual({ kind: 'valid', date: '2026-11-25' });
    expect(parseStatusDate('11.02.2026 08:00')).toEqual({ kind: 'valid', date: '2026-11-02' });
  });
});

describe('parseStatusDate: invalid dates', () => {
  it('reports 02/30/2026 as invalid (no 30 February either way round)', () => {
    expect(parseStatusDate('02/30/2026')).toEqual({ kind: 'invalid', text: '02/30/2026' });
  });

  it('reports 31/02/2026 as invalid (neither month first nor day first is real)', () => {
    expect(parseStatusDate('31/02/2026')).toEqual({ kind: 'invalid', text: '31/02/2026' });
    expect(parseStatusDate('31-02-2026').kind).toBe('invalid');
    expect(parseStatusDate('31.02.2026').kind).toBe('invalid');
  });

  it('reports numeric dates that are real neither way round as invalid', () => {
    for (const text of ['13/13/2026', '00/10/2026', '10/00/2026', '32/01/2026', '02/30/26', '2026/13/01', '2026.02.30']) {
      expect(parseStatusDate(text).kind, text).toBe('invalid');
    }
  });

  it('never returns a result other than valid, blank or invalid', () => {
    for (const text of ['25/11/2026', '13/01/2026', '11/02/26', 'TBD', '', '31/02/2026']) {
      expect(['valid', 'blank', 'invalid'], text).toContain(parseStatusDate(text).kind);
    }
  });

  it('reports TBD as invalid and keeps the text', () => {
    expect(parseStatusDate('TBD')).toEqual({ kind: 'invalid', text: 'TBD' });
  });

  it('reports impossible ISO and named-month dates as invalid', () => {
    expect(parseStatusDate('2026-02-30').kind).toBe('invalid');
    expect(parseStatusDate('2026-13-01').kind).toBe('invalid');
    expect(parseStatusDate('31 Nov 2026').kind).toBe('invalid');
    expect(parseStatusDate('13/13/2026').kind).toBe('invalid');
  });

  it('reports other text as invalid', () => {
    for (const text of ['n/a', 'last week', '2026', 'Nov 2026', '12 Foo 2026', '-']) {
      expect(parseStatusDate(text).kind, text).toBe('invalid');
    }
  });
});

describe('parseStatusDate: blank cells', () => {
  it('reports an empty cell as blank', () => {
    expect(parseStatusDate('')).toEqual({ kind: 'blank' });
  });

  it('reports a cell of spaces as blank', () => {
    expect(parseStatusDate('   ')).toEqual({ kind: 'blank' });
    expect(parseStatusDate(' \t ')).toEqual({ kind: 'blank' });
  });
});

describe('normaliseStatus', () => {
  it('recognises every canonical status', () => {
    for (const status of [
      'New candidate',
      'Send Assessment',
      'Assessment Completed',
      'Interview Requested',
      'Interview Scheduled',
      'Offer Sent',
      'Rejected',
      'Hired',
      'Withdrawn',
    ] as const) {
      expect(normaliseStatus(status)).toBe(status);
    }
  });

  it('ignores capitalisation and extra spaces', () => {
    expect(normaliseStatus('  interview   scheduled ')).toBe('Interview Scheduled');
    expect(normaliseStatus('NEW CANDIDATE')).toBe('New candidate');
    expect(normaliseStatus('New Candidate')).toBe('New candidate');
    expect(normaliseStatus('offer sent')).toBe('Offer Sent');
    expect(normaliseStatus('hired')).toBe('Hired');
    expect(normaliseStatus('WITHDRAWN')).toBe('Withdrawn');
  });

  it('returns null for blank or unknown statuses', () => {
    expect(normaliseStatus('')).toBeNull();
    expect(normaliseStatus('   ')).toBeNull();
    expect(normaliseStatus('On hold')).toBeNull();
    expect(normaliseStatus('Interview')).toBeNull();
  });

  it('ignores punctuation and anything else that is not a letter', () => {
    expect(normaliseStatus('assessment-completed')).toBe('Assessment Completed');
    expect(normaliseStatus('Offer sent.')).toBe('Offer Sent');
    expect(normaliseStatus('Interview_Requested')).toBe('Interview Requested');
    expect(normaliseStatus('NewCandidate')).toBe('New candidate');
    expect(normaliseStatus('Send-Assessment!')).toBe('Send Assessment');
    expect(normaliseStatus('H.i.r.e.d')).toBe('Hired');
    expect(normaliseStatus('Offer Sent 2')).toBe('Offer Sent');
  });
});

describe('normaliseStatus: close spellings of active statuses (Levenshtein distance up to 2, input of 5 or more letters)', () => {
  it('reads "Assessment Complete" as Assessment Completed', () => {
    expect(normaliseStatus('Assessment Complete')).toBe('Assessment Completed');
  });

  it('reads one-character slips as the known status', () => {
    expect(normaliseStatus('Assesment Completed')).toBe('Assessment Completed');
    expect(normaliseStatus('Send Assesment')).toBe('Send Assessment');
    expect(normaliseStatus('Sent Assessment')).toBe('Send Assessment');
    expect(normaliseStatus('Interview Schedule')).toBe('Interview Scheduled');
    expect(normaliseStatus('Offer Sen')).toBe('Offer Sent');
    expect(normaliseStatus('New candidates')).toBe('New candidate');
  });

  it('reads two-character slips as the known status', () => {
    expect(normaliseStatus('Interview Request')).toBe('Interview Requested');
    expect(normaliseStatus('Asessment Complete')).toBe('Assessment Completed');
    expect(normaliseStatus('Interview Requsted')).toBe('Interview Requested');
  });

  it('combines punctuation, capitalisation and a slip', () => {
    expect(normaliseStatus('assessment-complete.')).toBe('Assessment Completed');
    expect(normaliseStatus('  INTERVIEW  SCHEDULE ')).toBe('Interview Scheduled');
  });

  it('does not read a status three or more characters away', () => {
    expect(normaliseStatus('Rejection')).toBeNull(); // 3 from "rejected"
    expect(normaliseStatus('Asessment Complte')).toBeNull(); // 3 from "assessmentcompleted"
    expect(normaliseStatus('Interview Reque')).toBeNull(); // 4 from "interviewrequested"
    expect(normaliseStatus('Offer')).toBeNull(); // 4 from "offersent"
  });

  it('does not read "Interview Invited" as any status', () => {
    expect(normaliseStatus('Interview Invited')).toBeNull();
  });

  it('never corrects to a closed status: Rejected, Hired and Withdrawn must match exactly', () => {
    expect(normaliseStatus('Fired')).toBeNull(); // 1 from "hired"
    expect(normaliseStatus('Rejectd')).toBeNull(); // 1 from "rejected"
    expect(normaliseStatus('Rejeted')).toBeNull();
    expect(normaliseStatus('Hiredd')).toBeNull();
    expect(normaliseStatus('Hried')).toBeNull();
    expect(normaliseStatus('Withdraw')).toBeNull();
    expect(normaliseStatus('Withdrew')).toBeNull();
    expect(normaliseStatus('Withdrawl')).toBeNull();
  });

  it('reads closed statuses on an exact match after removing capitals, spaces and punctuation', () => {
    expect(normaliseStatus('hired')).toBe('Hired');
    expect(normaliseStatus('With-drawn')).toBe('Withdrawn');
    expect(normaliseStatus(' REJECTED. ')).toBe('Rejected');
    expect(normaliseStatus('H i r e d')).toBe('Hired');
    expect(normaliseStatus('with drawn')).toBe('Withdrawn');
  });

  it('a close spelling of an active status is still read: "Assessment Complete"', () => {
    expect(normaliseStatus('Assessment Complete')).toBe('Assessment Completed');
  });

  it('does not correct an input of fewer than 5 letters', () => {
    expect(normaliseStatus('Hire')).toBeNull();
    expect(normaliseStatus('Hird')).toBeNull();
    expect(normaliseStatus('H-i-r-e')).toBeNull();
    expect(normaliseStatus('Sent')).toBeNull();
  });
});

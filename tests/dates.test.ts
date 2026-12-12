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

describe('parseStatusDate: day-first dates', () => {
  it('reports 25/11/2026 as day_first, not as a valid date', () => {
    expect(parseStatusDate('25/11/2026')).toEqual({ kind: 'day_first', text: '25/11/2026' });
  });

  it('reports 13/01/2026 as day_first', () => {
    expect(parseStatusDate('13/01/2026')).toEqual({ kind: 'day_first', text: '13/01/2026' });
  });

  it('never turns an ambiguous slashed date into day_first', () => {
    // Valid both ways: read month first and accepted.
    expect(parseStatusDate('05/06/2026')).toEqual({ kind: 'valid', date: '2026-05-06' });
  });
});

describe('parseStatusDate: invalid dates', () => {
  it('reports 02/30/2026 as invalid (no 30 February either way round)', () => {
    expect(parseStatusDate('02/30/2026')).toEqual({ kind: 'invalid', text: '02/30/2026' });
  });

  it('reports 31/02/2026 as invalid (neither month first nor day first is real)', () => {
    expect(parseStatusDate('31/02/2026').kind).toBe('invalid');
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
});

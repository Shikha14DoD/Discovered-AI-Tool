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
  SAMPLE_XLSX_PATH,
  STANDARD_HEADERS,
  issueCodes,
  makeTable,
  person,
  readBytes,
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
    const shouldBeListed =
      (app.outcome === 'stuck' || app.outcome === 'needs_check') && app.hiringManager.trim() !== '';
    expect(listed.get(app.rowNumber) ?? 0, `row ${app.rowNumber}`).toBe(shouldBeListed ? 1 : 0);
  }

  // The Please check list is exactly the active, non-duplicate rows with issues.
  const expectedCheck = a.applications
    .filter((x) => x.outcome !== 'closed' && x.outcome !== 'duplicate' && x.issues.length > 0)
    .map((x) => x.rowNumber);
  expect(rowNumbers(a.needsCheck)).toEqual(expectedCheck);
  for (const app of a.applications) {
    if (app.outcome === 'needs_check') expect(app.issues.length).toBeGreaterThan(0);
    if (app.outcome === 'not_yet_stuck') expect(app.issues).toEqual([]);
    if (app.outcome === 'closed' || app.outcome === 'duplicate') expect(app.issues).toEqual([]);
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

describe('the messy CSV fixture', () => {
  const load = () => analyse(readExport('messy-export.csv', readBytes(MESSY_CSV_PATH)), AS_OF);

  it('accounts for every row', () => {
    const a = load();
    expectNoRowLost(a, 13);
    expect(a.counts).toEqual({ stuck: 4, needs_check: 5, not_yet_stuck: 1, closed: 2, duplicate: 1 });
  });

  it('gives each row the expected outcome and issues', () => {
    const a = load();
    expect(rowsWithOutcome(a, 'stuck')).toEqual([2, 5, 11, 12]);
    expect(rowsWithOutcome(a, 'needs_check')).toEqual([6, 7, 10, 13, 16]);
    expect(rowsWithOutcome(a, 'not_yet_stuck')).toEqual([3]);
    expect(rowsWithOutcome(a, 'closed')).toEqual([8, 15]);
    expect(rowsWithOutcome(a, 'duplicate')).toEqual([9]);
    expect(row(a, 9).duplicateOfRow).toBe(2);

    const expected: Record<number, string[]> = {
      5: ['day_first_status_date'],
      6: ['invalid_status_date'],
      7: ['unknown_status'],
      10: ['future_status_date', 'missing_hiring_manager'],
      11: ['missing_assessment_score', 'missing_email'],
      12: ['conflicting_rows'],
      13: ['conflicting_rows'],
      16: ['missing_status'],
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
    expect(row(a, 5).daysInStatus).toBeNull();
    expect(row(a, 6).candidateName).toBe('Dev "DJ" Patel');
    expect(row(a, 6).status).toBe('Offer Sent');
    expect(row(a, 12).daysInStatus).toBe(20);
    expect(row(a, 2).extraColumns).toEqual({ Notes: 'Called, no answer' });
    expect(row(a, 3).extraColumns).toEqual({ Notes: 'Line one\nLine two' });
  });

  it('groups managers and orders their lists', () => {
    const a = load();
    expect(a.managerReports.map((r) => r.manager)).toEqual(['Dana Wu', 'Mike Torres', 'Zoe Park']);
    expect(rowNumbers(reportFor(a, 'Dana Wu').stuck)).toEqual([2, 11]);
    expect(rowNumbers(reportFor(a, 'Dana Wu').needsCheck)).toEqual([16]);
    expect(rowNumbers(reportFor(a, 'Mike Torres').stuck)).toEqual([5, 12]);
    expect(rowNumbers(reportFor(a, 'Mike Torres').needsCheck)).toEqual([6, 7, 13]);
    expect(reportFor(a, 'Zoe Park').stuck).toEqual([]);
    expect(reportFor(a, 'Zoe Park').needsCheck).toEqual([]);
    expect(rowNumbers(a.needsCheck)).toEqual([5, 6, 7, 10, 11, 12, 13, 16]);
  });

  it('warns only about the unrecognised Notes column', () => {
    const a = load();
    expect(a.columns).toEqual({ missing: [], unrecognised: ['Notes'] });
    expect(warningCodes(a)).toEqual(['unrecognised_columns']);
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

function generateLargeCsv(rowCount: number): string {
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
    const line = [
      `"${name}"`,
      email,
      pick(jobs),
      pick(managers),
      pick(statuses),
      pick(dateFormats),
      score,
      `"src, ${i}"`,
    ].join(',');
    lines.push(line);
    previous = line;
  }
  return lines.join('\r\n') + '\r\n';
}

describe('large files', () => {
  it('reads and analyses 12,000 CSV rows in under 5 seconds without losing a row', () => {
    const csv = generateLargeCsv(12_000);
    const started = performance.now();
    const table = readCsv(csv);
    const a = analyse(table, AS_OF);
    const files = buildOutputFiles(a);
    const elapsed = performance.now() - started;
    expect(table.rows).toHaveLength(12_000);
    expectNoRowLost(a, 12_000);
    expect(a.counts.duplicate).toBeGreaterThan(100);
    expect(files.some((f) => f.name === 'Office manager.html')).toBe(true);
    expect(elapsed).toBeLessThan(5000);
  });

  it('reads and analyses a 10,500-row workbook in under 5 seconds', () => {
    const table = readCsv(generateLargeCsv(10_500));
    const aoa: string[][] = [table.headers, ...table.rows.map((r) => r.cells)];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'Sheet1');
    const bytes = new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer);

    const started = performance.now();
    const a = analyse(readExport('big.xlsx', bytes), AS_OF);
    const elapsed = performance.now() - started;
    expectNoRowLost(a, 10_500);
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
      'Candidate Name,Status,Hiring Manager\n' +
      '"<b>Ana</b> & ""Co""",Assessment Completed,Zoë Ångström\n' +
      `"${'x'.repeat(20_000)}",Hired,\n`;
    const a = analyse(readExport('odd.csv', new TextEncoder().encode(csv)), AS_OF);
    expect(row(a, 2).candidateName).toBe('<b>Ana</b> & "Co"');
    expect(row(a, 2).hiringManager).toBe('Zoë Ångström');
    expect(row(a, 3).candidateName).toHaveLength(20_000);
    expectNoRowLost(a, 2);
  });
});

describe('malformed tables never throw anything but ExportError', () => {
  const cases: [string, RawTable][] = [
    [
      'rows with more cells than headers',
      { headers: ['Status'], rows: [{ rowNumber: 2, cells: ['Hired', 'extra', 'more'] }] },
    ],
    ['rows with no cells', { headers: ['Status', 'Email'], rows: [{ rowNumber: 2, cells: [] }] }],
    [
      'a blank header',
      { headers: ['Status', '', 'Email'], rows: [{ rowNumber: 2, cells: ['Offer Sent', 'x', 'a@b.c'] }] },
    ],
    [
      'a duplicated header',
      {
        headers: ['Status', 'Email', 'Email'],
        rows: [{ rowNumber: 2, cells: ['Offer Sent', 'a@b.c', 'b@c.d'] }],
      },
    ],
    [
      'a header with only spaces',
      { headers: ['  ', 'Status'], rows: [{ rowNumber: 2, cells: ['x', 'Interview Requested'] }] },
    ],
  ];

  for (const [label, table] of cases) {
    it(label, () => {
      const a = analyse(table, AS_OF);
      expectNoRowLost(a, table.rows.length);
      expect(() => buildOutputFiles(a)).not.toThrow();
    });
  }
});

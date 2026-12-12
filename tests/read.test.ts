import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { ExportError, readCsv, readExport, readWorkbook } from '../src/core';
import type { RawTable } from '../src/core';
import {
  MESSY_CSV_PATH,
  SAMPLE_CSV_PATH,
  SAMPLE_XLSX_PATH,
  STANDARD_HEADERS,
  readBytes,
  readText,
} from './helpers';

const utf8 = (text: string) => new TextEncoder().encode(text);

function cell(table: RawTable, rowNumber: number, header: string): string {
  const index = table.headers.indexOf(header);
  const found = table.rows.find((r) => r.rowNumber === rowNumber);
  if (index < 0 || found === undefined) throw new Error(`No cell ${header} in row ${rowNumber}`);
  return found.cells[index] ?? '';
}

/** Builds an .xlsx (or other book type) in memory from cell objects. */
function workbookBytes(
  sheets: Record<string, XLSX.WorkSheet>,
  bookType: XLSX.BookType = 'xlsx',
): Uint8Array {
  const wb = XLSX.utils.book_new();
  for (const [name, sheet] of Object.entries(sheets)) XLSX.utils.book_append_sheet(wb, sheet, name);
  const out = XLSX.write(wb, { type: 'array', bookType }) as ArrayBuffer;
  return new Uint8Array(out);
}

describe('readCsv', () => {
  it('reads headers and rows, numbering rows as Excel does (header is row 1)', () => {
    const table = readCsv('Status,Status Date\nOffer Sent,2026-11-10\nHired,2026-11-11\n');
    expect(table.headers).toEqual(['Status', 'Status Date']);
    expect(table.rows).toEqual([
      { rowNumber: 2, cells: ['Offer Sent', '2026-11-10'] },
      { rowNumber: 3, cells: ['Hired', '2026-11-11'] },
    ]);
  });

  it('removes a leading byte order mark', () => {
    const table = readCsv('﻿Candidate Name,Status\nAna,Hired\n');
    expect(table.headers).toEqual(['Candidate Name', 'Status']);
  });

  it('reads quoted fields containing commas and doubled quotes', () => {
    const table = readCsv('Name,Status\n"Smith, Jo",Hired\n"Dev ""DJ"" Patel",Rejected\n');
    expect(table.rows.map((r) => r.cells[0])).toEqual(['Smith, Jo', 'Dev "DJ" Patel']);
  });

  it('reads line breaks inside quotes as part of the cell, as one Excel row', () => {
    const table = readCsv('Notes,Status\n"Line one\nLine two",Hired\nplain,Rejected\n');
    expect(table.rows).toHaveLength(2);
    expect(table.rows[0]?.cells[0]).toBe('Line one\nLine two');
    expect(table.rows[0]?.rowNumber).toBe(2);
    // Excel shows the multi-line cell as one row, so the next row is row 3.
    expect(table.rows[1]?.rowNumber).toBe(3);
    expect(table.rows[1]?.cells).toEqual(['plain', 'Rejected']);
  });

  it('reads Windows (CRLF) line endings without leaving \\r in cells', () => {
    const table = readCsv('Name,Status\r\nAna,Hired\r\nBen,Offer Sent\r\n');
    expect(table.headers).toEqual(['Name', 'Status']);
    expect(table.rows.map((r) => r.cells)).toEqual([
      ['Ana', 'Hired'],
      ['Ben', 'Offer Sent'],
    ]);
  });

  it('reads a CRLF line break inside quotes as part of the cell', () => {
    const table = readCsv('Notes,Status\r\n"a\r\nb",Hired\r\n');
    expect(table.rows).toHaveLength(1);
    expect(table.rows[0]?.cells[0]).toMatch(/^a\r?\nb$/);
    expect(table.rows[0]?.cells[1]).toBe('Hired');
  });

  it('reads a file without a final line break', () => {
    const table = readCsv('Name,Status\nAna,"Hired"');
    expect(table.rows).toEqual([{ rowNumber: 2, cells: ['Ana', 'Hired'] }]);
  });

  it('leaves out blank lines but keeps the row numbers of the other rows', () => {
    const table = readCsv('Name,Status\n\nAna,Hired\n\n\nBen,Rejected\n\n');
    expect(table.rows.map((r) => r.rowNumber)).toEqual([3, 6]);
    expect(table.rows.map((r) => r.cells[0])).toEqual(['Ana', 'Ben']);
  });

  it('leaves out rows that contain only empty cells (",,,")', () => {
    const table = readCsv('Name,Status,Score\nAna,Hired,1\n,,\nBen,Rejected,2\n');
    expect(table.rows.map((r) => r.rowNumber)).toEqual([2, 4]);
  });

  it('leaves out blank CRLF lines and keeps row numbers', () => {
    const table = readCsv('Name,Status\r\n\r\nAna,Hired\r\n');
    expect(table.rows.map((r) => r.rowNumber)).toEqual([3]);
  });

  it('reads a header-only file as a table with no rows', () => {
    const table = readCsv('Candidate Name,Status\n');
    expect(table.headers).toEqual(['Candidate Name', 'Status']);
    expect(table.rows).toEqual([]);
  });

  it('keeps rows that have fewer cells than headers', () => {
    const table = readCsv('Name,Status,Score\nAna,Hired\n');
    expect(table.rows).toHaveLength(1);
    expect(table.rows[0]?.cells.slice(0, 2)).toEqual(['Ana', 'Hired']);
  });

  it('throws ExportError for empty text', () => {
    expect(() => readCsv('')).toThrow(ExportError);
  });

  it('throws ExportError for text with only blank lines', () => {
    expect(() => readCsv('\n\n\n')).toThrow(ExportError);
    expect(() => readCsv('\r\n\r\n')).toThrow(ExportError);
    expect(() => readCsv('﻿')).toThrow(ExportError);
  });

  it('reads the sample CSV fixture: 47 rows numbered 2 to 48', () => {
    const table = readCsv(readText(SAMPLE_CSV_PATH));
    expect(table.headers).toEqual(STANDARD_HEADERS);
    expect(table.rows.map((r) => r.rowNumber)).toEqual(
      Array.from({ length: 47 }, (_, i) => i + 2),
    );
    expect(cell(table, 9, 'Status Date')).toBe('11/12/2026');
    expect(cell(table, 5, 'Status Date')).toBe('12 Nov 2026');
    expect(cell(table, 2, 'Status Date')).toBe('2026-11-10');
  });
});

describe('readWorkbook', () => {
  it('reads the sample workbook: 7 headers, 47 rows numbered 2 to 48', () => {
    const table = readWorkbook(readBytes(SAMPLE_XLSX_PATH));
    expect(table.headers).toEqual(STANDARD_HEADERS);
    expect(table.rows).toHaveLength(47);
    expect(table.rows.map((r) => r.rowNumber)).toEqual(
      Array.from({ length: 47 }, (_, i) => i + 2),
    );
  });

  it('converts sample date cells to ISO text from the stored value, whatever the display format', () => {
    const table = readWorkbook(readBytes(SAMPLE_XLSX_PATH));
    expect(cell(table, 2, 'Status Date')).toBe('2026-11-10'); // displayed 2026-11-10
    expect(cell(table, 5, 'Status Date')).toBe('2026-11-12'); // displayed 12 Nov 2026
    expect(cell(table, 9, 'Status Date')).toBe('2026-11-12'); // displayed 11/12/2026
    expect(cell(table, 13, 'Status Date')).toBe('2026-11-11'); // displayed 11/11/2026
    expect(cell(table, 35, 'Status Date')).toBe('2026-11-30'); // displayed 11/30/2026
    expect(cell(table, 3, 'Status Date')).toBe(''); // blank
  });

  it('gives every non-blank sample Status Date as ISO text', () => {
    const table = readWorkbook(readBytes(SAMPLE_XLSX_PATH));
    const index = table.headers.indexOf('Status Date');
    for (const r of table.rows) {
      const value = r.cells[index] ?? '';
      if (value !== '') expect(value, `row ${r.rowNumber}`).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it('converts sample numbers to plain text and other cells as written', () => {
    const table = readWorkbook(readBytes(SAMPLE_XLSX_PATH));
    expect(cell(table, 6, 'Assessment Score')).toBe('85');
    expect(cell(table, 2, 'Assessment Score')).toBe('');
    expect(cell(table, 2, 'Candidate Name')).toBe('Kai Lopez');
    expect(cell(table, 8, 'Hiring Manager')).toBe('');
    expect(cell(table, 48, 'Status')).toBe('New candidate');
  });

  it('writes numbers displayed as "85.0" as "85"', () => {
    const sheet = XLSX.utils.aoa_to_sheet([['Status', 'Assessment Score'], ['Offer Sent', 85]]);
    const score = sheet['B2'] as XLSX.CellObject;
    score.z = '0.0';
    delete score.w;
    const table = readWorkbook(workbookBytes({ Sheet1: sheet }));
    expect(cell(table, 2, 'Assessment Score')).toBe('85');
  });

  it('keeps decimals that are really there', () => {
    const sheet = XLSX.utils.aoa_to_sheet([['Status', 'Assessment Score'], ['Offer Sent', 85.5]]);
    const table = readWorkbook(workbookBytes({ Sheet1: sheet }));
    expect(cell(table, 2, 'Assessment Score')).toBe('85.5');
  });

  it('converts date cells to ISO text whatever their display format, including a time of day', () => {
    const sheet = XLSX.utils.aoa_to_sheet([
      ['Status', 'Status Date'],
      ['Offer Sent', 0],
      ['Offer Sent', 0],
      ['Offer Sent', 0],
      ['Offer Sent', 0],
    ]);
    // 46348 is 22 November 2026 in Excel's 1900 date system.
    sheet['B2'] = { t: 'n', v: 46348, z: 'dd/mm/yyyy' };
    sheet['B3'] = { t: 'n', v: 46348, z: 'm/d/yyyy' };
    sheet['B4'] = { t: 'n', v: 46348.99, z: 'yyyy-mm-dd hh:mm' };
    sheet['B5'] = { t: 'n', v: 46348.01, z: 'd mmm yyyy' };
    const table = readWorkbook(workbookBytes({ Sheet1: sheet }));
    for (const rowNumber of [2, 3, 4, 5]) {
      expect(cell(table, rowNumber, 'Status Date'), `row ${rowNumber}`).toBe('2026-11-22');
    }
  });

  it('keeps a date typed as text in Excel as that text', () => {
    const sheet = XLSX.utils.aoa_to_sheet([['Status', 'Status Date'], ['Offer Sent', '25/11/2026']]);
    const table = readWorkbook(workbookBytes({ Sheet1: sheet }));
    expect(cell(table, 2, 'Status Date')).toBe('25/11/2026');
  });

  it('leaves out blank rows and keeps Excel row numbers', () => {
    const sheet = XLSX.utils.aoa_to_sheet([
      ['Status', 'Candidate Name'],
      ['Hired', 'Ana'],
      [],
      ['Rejected', 'Ben'],
    ]);
    const table = readWorkbook(workbookBytes({ Sheet1: sheet }));
    expect(table.rows.map((r) => r.rowNumber)).toEqual([2, 4]);
  });

  it('reads only the first sheet', () => {
    const first = XLSX.utils.aoa_to_sheet([['Status'], ['Hired']]);
    const second = XLSX.utils.aoa_to_sheet([['Other'], ['x'], ['y']]);
    const table = readWorkbook(workbookBytes({ First: first, Second: second }));
    expect(table.headers).toEqual(['Status']);
    expect(table.rows).toHaveLength(1);
  });

  it('accepts an ArrayBuffer as well as a Uint8Array', () => {
    const bytes = readBytes(SAMPLE_XLSX_PATH);
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    expect(readWorkbook(buffer).rows).toHaveLength(47);
  });

  it('throws ExportError for a workbook with no header row', () => {
    const empty = XLSX.utils.aoa_to_sheet([]);
    expect(() => readWorkbook(workbookBytes({ Sheet1: empty }))).toThrow(ExportError);
  });
});

describe('readExport', () => {
  it('reads .xlsx files as Excel', () => {
    const table = readExport('applicants-2026-11-30.xlsx', readBytes(SAMPLE_XLSX_PATH));
    expect(table.rows).toHaveLength(47);
    expect(cell(table, 9, 'Status Date')).toBe('2026-11-12');
  });

  it('reads .xls files as Excel', () => {
    const sheet = XLSX.utils.aoa_to_sheet([['Status', 'Candidate Name'], ['Hired', 'Ana']]);
    const table = readExport('old.xls', workbookBytes({ Sheet1: sheet }, 'biff8'));
    expect(table.headers).toEqual(['Status', 'Candidate Name']);
    expect(table.rows).toEqual([{ rowNumber: 2, cells: ['Hired', 'Ana'] }]);
  });

  it('reads .csv files as UTF-8 text, with a byte order mark', () => {
    const table = readExport('export.csv', utf8('﻿Candidate Name,Status\nJosé Müller,Hired\n'));
    expect(table.headers).toEqual(['Candidate Name', 'Status']);
    expect(table.rows[0]?.cells).toEqual(['José Müller', 'Hired']);
  });

  it('reads the sample CSV fixture', () => {
    const table = readExport('sample-export.csv', readBytes(SAMPLE_CSV_PATH));
    expect(table.rows).toHaveLength(47);
  });

  it('accepts upper-case extensions (Windows file names)', () => {
    expect(readExport('EXPORT.CSV', utf8('Status\nHired\n')).rows).toHaveLength(1);
    expect(readExport('EXPORT.XLSX', readBytes(SAMPLE_XLSX_PATH)).rows).toHaveLength(47);
  });

  it('rejects other file types with ExportError', () => {
    const bytes = utf8('Status\nHired\n');
    for (const name of ['export.txt', 'export.pdf', 'export', 'export.csv.exe', 'export.json']) {
      expect(() => readExport(name, bytes), name).toThrow(ExportError);
    }
  });

  it('rejects an empty file with ExportError', () => {
    expect(() => readExport('export.csv', new Uint8Array(0))).toThrow(ExportError);
    expect(() => readExport('export.xlsx', new Uint8Array(0))).toThrow(ExportError);
  });

  it('either reads or rejects with ExportError a file that is not really a workbook (never another error)', () => {
    let thrown: unknown = null;
    try {
      readExport('export.xlsx', new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00, 0x01, 0x02]));
    } catch (error) {
      thrown = error;
    }
    if (thrown !== null) expect(thrown).toBeInstanceOf(ExportError);
  });

  it('reads the messy CSV fixture: quoted cells, line breaks, accents, blank rows skipped', () => {
    const table = readExport('messy-export.csv', readBytes(MESSY_CSV_PATH));
    expect(table.headers).toHaveLength(8);
    expect(table.rows.map((r) => r.rowNumber)).toEqual([2, 3, 5, 6, 7, 8, 9, 10, 11, 12, 13, 15, 16]);
    expect(cell(table, 2, 'Notes')).toBe('Called, no answer');
    expect(cell(table, 3, 'Notes')).toBe('Line one\nLine two');
    expect(cell(table, 5, 'CANDIDATE NAME')).toBe('Cara Öz');
    expect(cell(table, 6, 'CANDIDATE NAME')).toBe('Dev "DJ" Patel');
  });
});

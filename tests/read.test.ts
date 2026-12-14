import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { ExportError, analyse, readCsv, readExport, readWorkbook } from '../src/core';
import type { RawTable } from '../src/core';
import {
  MESSY_CSV_PATH,
  SAMPLE_CSV_PATH,
  SAMPLE_XLSX_PATH,
  STANDARD_HEADERS,
  readBytes,
  readText,
} from './helpers';
import { MESSY_CSV } from './fixtures/make-fixtures';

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

/** The repaired row numbers, treating an absent list as empty. */
const repaired = (table: RawTable): number[] => [...(table.repairedRows ?? [])].sort((x, y) => x - y);

describe('readCsv: repairing malformed rows', () => {
  it('the key example: an inch mark in an unquoted Notes cell swallows no rows', () => {
    const csv = [
      'Candidate Name,Status,Status Date,Notes',
      'Ana Ruiz,Assessment Completed,2026-11-20,Knows 3/4" copper',
      'Ben Ode,Offer Sent,2026-11-10,"Asked about pay, twice"',
      'Cara Oz,New candidate,2026-11-28,',
      'Dev Patel,Rejected,2026-11-01,"Said ""no"" politely"',
    ].join('\n') + '\n';
    const table = readCsv(csv);
    expect(table.rows.map((r) => r.rowNumber)).toEqual([2, 3, 4, 5]);
    expect(table.rows.map((r) => r.cells)).toEqual([
      ['Ana Ruiz', 'Assessment Completed', '2026-11-20', 'Knows 3/4" copper'],
      ['Ben Ode', 'Offer Sent', '2026-11-10', 'Asked about pay, twice'],
      ['Cara Oz', 'New candidate', '2026-11-28', ''],
      ['Dev Patel', 'Rejected', '2026-11-01', 'Said "no" politely'],
    ]);
    // The inch mark makes row 2 a repaired row; rows 3 to 5 are well formed.
    expect(repaired(table)).toEqual([2]);
  });

  it('a quote that does not start a field is an ordinary character, wherever it is, and the row is repaired', () => {
    const table = readCsv('A,B,C\na"b,c",d\n12" pipe,x,"y"\nok,fine,"z"\n');
    expect(table.rows.map((r) => r.cells)).toEqual([
      ['a"b', 'c"', 'd'],
      ['12" pipe', 'x', 'y'],
      ['ok', 'fine', 'z'],
    ]);
    expect(table.rows.map((r) => r.rowNumber)).toEqual([2, 3, 4]);
    expect(repaired(table)).toEqual([2, 3]);
  });

  it('a quote after leading spaces still starts a quoted field', () => {
    const table = readCsv('A,B,C\nAna,  "Smith, Jo",Hired\n');
    expect(table.rows).toHaveLength(1);
    const cells = table.rows[0]?.cells ?? [];
    expect(cells).toHaveLength(3);
    expect(cells[0]).toBe('Ana');
    expect(cells[1]?.trim()).toBe('Smith, Jo');
    expect(cells[2]).toBe('Hired');
    expect(repaired(table)).toEqual([]);
  });

  it('spaces between a closing quote and the comma are allowed and are not a repair', () => {
    const table = readCsv('A,B\n"Smith, Jo"  ,Hired\n"Ana"   \nBen,Rejected\n');
    expect(table.rows).toHaveLength(3);
    expect(table.rows[0]?.cells[0]?.trim()).toBe('Smith, Jo');
    expect(table.rows[0]?.cells[1]).toBe('Hired');
    expect(table.rows[1]?.cells[0]?.trim()).toBe('Ana');
    expect(table.rows[2]?.cells).toEqual(['Ben', 'Rejected']);
    expect(repaired(table)).toEqual([]);
  });

  it('a quote followed by other text inside a quoted field is kept, up to the next comma, and the row is repaired', () => {
    const table = readCsv('Notes,Status\n"Knows 3/4" copper",Hired\nplain,Rejected\n');
    expect(table.rows.map((r) => r.rowNumber)).toEqual([2, 3]);
    expect(table.rows[0]?.cells).toEqual(['Knows 3/4" copper"', 'Hired']);
    expect(table.rows[1]?.cells).toEqual(['plain', 'Rejected']);
    expect(repaired(table)).toEqual([2]);
  });

  it('a quote followed by other text up to the end of the line ends the field at the line break', () => {
    const table = readCsv('Status,Notes\nHired,"He said "hi"\nRejected,ok\n');
    expect(table.rows.map((r) => r.rowNumber)).toEqual([2, 3]);
    expect(table.rows[0]?.cells).toEqual(['Hired', 'He said "hi"']);
    expect(table.rows[1]?.cells).toEqual(['Rejected', 'ok']);
    expect(repaired(table)).toEqual([2]);
  });

  it('a quote never closed before the end of the text is re-read as ordinary text, and the next lines are rows again', () => {
    const table = readCsv('Name,Notes,Status\nAna,"oops,Hired\nBen,fine,Rejected\nCara,,Offer Sent\n');
    expect(table.rows.map((r) => r.rowNumber)).toEqual([2, 3, 4]);
    expect(table.rows.map((r) => r.cells)).toEqual([
      ['Ana', '"oops', 'Hired'],
      ['Ben', 'fine', 'Rejected'],
      ['Cara', '', 'Offer Sent'],
    ]);
    expect(repaired(table)).toEqual([2]);
  });

  it('a quote never closed on the last line, without a final line break, is repaired', () => {
    const table = readCsv('Name,Status\nAna,Hired\nBen,"Rejected');
    expect(table.rows.map((r) => r.cells)).toEqual([
      ['Ana', 'Hired'],
      ['Ben', '"Rejected'],
    ]);
    expect(repaired(table)).toEqual([3]);
  });

  it('a never-closed quote keeps the row numbers of the lines after it, including blank lines', () => {
    const table = readCsv('Name,Status\r\n"Ana,Hired\r\n\r\nBen,Rejected\r\n');
    expect(table.rows.map((r) => r.rowNumber)).toEqual([2, 4]);
    expect(table.rows.map((r) => r.cells)).toEqual([
      ['"Ana', 'Hired'],
      ['Ben', 'Rejected'],
    ]);
    expect(repaired(table)).toEqual([2]);
  });

  it('the agreed example: a stray quote opening a field cannot swallow the next row, even when that row has a quoted field', () => {
    const table = readCsv('Name,Notes,Status\nA,"abc,New\nB,"Smith, J",Hired\n');
    expect(table.rows.map((r) => r.rowNumber)).toEqual([2, 3]);
    expect(table.rows.map((r) => r.cells)).toEqual([
      ['A', '"abc', 'New'],
      ['B', 'Smith, J', 'Hired'],
    ]);
    expect(repaired(table)).toEqual([2]);
  });

  it('the same with Windows line endings and more rows after it', () => {
    const table = readCsv(
      'Name,Notes,Status\r\nA,"abc,New\r\nB,"Smith, J",Hired\r\nC,"Line one\r\nLine two",Rejected\r\nD,plain,Offer Sent\r\n',
    );
    // The multi-line cell of row 4 is one row, as Excel shows it, so D is row 5.
    expect(table.rows.map((r) => r.rowNumber)).toEqual([2, 3, 4, 5]);
    expect(table.rows[0]?.cells).toEqual(['A', '"abc', 'New']);
    expect(table.rows[1]?.cells).toEqual(['B', 'Smith, J', 'Hired']);
    expect(table.rows[2]?.cells[0]).toBe('C');
    expect(table.rows[2]?.cells[1]).toMatch(/^Line one\r?\nLine two$/);
    expect(table.rows[2]?.cells[2]).toBe('Rejected');
    expect(table.rows[3]?.cells).toEqual(['D', 'plain', 'Offer Sent']);
    expect(repaired(table)).toEqual([2]);
  });

  it('a stray opening quote is caught even when the bad closing quote is several lines later', () => {
    const table = readCsv('Name,Notes,Status\nA,"abc,New\nB,x,Hired\nC,y,Rejected\nD,"Smith, J",Offer Sent\n');
    expect(table.rows.map((r) => r.rowNumber)).toEqual([2, 3, 4, 5]);
    expect(table.rows.map((r) => r.cells)).toEqual([
      ['A', '"abc', 'New'],
      ['B', 'x', 'Hired'],
      ['C', 'y', 'Rejected'],
      ['D', 'Smith, J', 'Offer Sent'],
    ]);
    expect(repaired(table)).toEqual([2]);
  });

  it('a properly quoted multi-line field followed by a quoted field on the next row is unchanged', () => {
    const table = readCsv('Name,Notes,Status\nA,"one\ntwo",New\nB,"Smith, J",Hired\nC,"x\ny"  ,Rejected\n');
    expect(table.rows.map((r) => r.rowNumber)).toEqual([2, 3, 4]);
    expect(table.rows.slice(0, 2).map((r) => r.cells)).toEqual([
      ['A', 'one\ntwo', 'New'],
      ['B', 'Smith, J', 'Hired'],
    ]);
    // Spaces between a closing quote and the comma are allowed; whether they are kept is not specified.
    expect(table.rows[2]?.cells.map((c) => c.trim())).toEqual(['C', 'x\ny', 'Rejected']);
    expect(repaired(table)).toEqual([]);
  });

  it('readExport passes the repaired rows on', () => {
    const table = readExport('broken.csv', utf8('Name,Status\nAna,"Hired\nBen,Rejected\n'));
    expect(table.rows).toHaveLength(2);
    expect(repaired(table)).toEqual([2]);
  });
});

describe('readCsv: well-formed CSV is read exactly as before', () => {
  it('quoted commas, doubled quotes, empty quoted fields and quoted line breaks: nothing repaired', () => {
    const csv =
      'Name,Notes,Status\r\n' +
      '"Smith, Jo","Line one\r\nLine two",Hired\r\n' +
      '"Dev ""DJ"" Patel","",Rejected\r\n' +
      'Ana,"a\nb\nc",Offer Sent\r\n' +
      'Ben,"He said ""3/4"""" pipe""",New candidate\r\n';
    const table = readCsv(csv);
    expect(table.headers).toEqual(['Name', 'Notes', 'Status']);
    expect(table.rows.map((r) => r.rowNumber)).toEqual([2, 3, 4, 5]);
    expect(table.rows[0]?.cells[0]).toBe('Smith, Jo');
    expect(table.rows[0]?.cells[1]).toMatch(/^Line one\r?\nLine two$/);
    expect(table.rows[1]?.cells).toEqual(['Dev "DJ" Patel', '', 'Rejected']);
    expect(table.rows[2]?.cells).toEqual(['Ana', 'a\nb\nc', 'Offer Sent']);
    expect(table.rows[3]?.cells).toEqual(['Ben', 'He said "3/4"" pipe"', 'New candidate']);
    expect(repaired(table)).toEqual([]);
  });

  it('the sample CSV fixture needs no repair', () => {
    expect(repaired(readCsv(readText(SAMPLE_CSV_PATH)))).toEqual([]);
  });

  it('a quoted field holding a line break and a comma keeps the next row number as Excel shows it', () => {
    const table = readCsv('Notes,Status\n"one,\ntwo",Hired\nplain,Rejected\n');
    expect(table.rows.map((r) => [r.rowNumber, ...r.cells])).toEqual([
      [2, 'one,\ntwo', 'Hired'],
      [3, 'plain', 'Rejected'],
    ]);
    expect(repaired(table)).toEqual([]);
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

/** Ignored line numbers, treating an absent list as empty. */
const ignored = (table: RawTable): number[] => [...(table.ignoredRows ?? [])].sort((x, y) => x - y);

const HEADER_LINE = 'Candidate Name,Email,Job Title,Hiring Manager,Status,Status Date,Assessment Score';
const ANA_LINE = 'Ana Kim,ana@x.com,Plumber,Dana Wu,Offer Sent,2026-11-10,80';

describe('readCsv: lines above the header', () => {
  it('a title line above the header is left out and listed in ignoredRows; row numbers stay as in the file', () => {
    const table = readCsv(`Discovered applicant export - generated 30 Nov 2026\n${HEADER_LINE}\n${ANA_LINE}\n`);
    expect(table.headers).toEqual(STANDARD_HEADERS);
    expect(table.rows).toEqual([
      { rowNumber: 3, cells: ['Ana Kim', 'ana@x.com', 'Plumber', 'Dana Wu', 'Offer Sent', '2026-11-10', '80'] },
    ]);
    expect(ignored(table)).toEqual([1]);
  });

  it('several title and note lines, with a blank line, are all left out', () => {
    const table = readCsv(`Discovered applicant export\nNote: confidential,,\n\n${HEADER_LINE}\n${ANA_LINE}\n`);
    expect(table.headers).toEqual(STANDARD_HEADERS);
    expect(table.rows.map((r) => r.rowNumber)).toEqual([5]);
    const lines = ignored(table);
    expect(lines).toContain(1);
    expect(lines).toContain(2);
    expect(lines.every((n) => n < 4)).toBe(true);
  });

  it('a title that only mentions the word Status is not the header: a cell must be the Status heading', () => {
    const table = readCsv(`"Status report, November 2026"\n${HEADER_LINE}\n${ANA_LINE}\n`);
    expect(table.headers).toEqual(STANDARD_HEADERS);
    expect(ignored(table)).toEqual([1]);
  });

  it('finds the Status heading ignoring capitalisation and spacing', () => {
    const table = readCsv('Weekly export\nName,  STATUS ,Status Date\nAna,Offer Sent,2026-11-10\n');
    expect(table.headers.map((h) => h.trim().toUpperCase())).toEqual(['NAME', 'STATUS', 'STATUS DATE']);
    expect(table.rows.map((r) => r.rowNumber)).toEqual([3]);
    expect(ignored(table)).toEqual([1]);
  });

  it('"Application status report" above the header is a title, not the header', () => {
    const table = readCsv(`Application status report\n${HEADER_LINE}\n${ANA_LINE}\n`);
    expect(table.headers).toEqual(STANDARD_HEADERS);
    expect(table.rows.map((r) => r.rowNumber)).toEqual([3]);
    expect(ignored(table)).toEqual([1]);
    expect(analyse(table, '2026-11-30').ignoredRows).toEqual([1]);
  });

  it('a line with a Status heading but no other recognised heading is not the header', () => {
    const table = readCsv(`Status,,\n${HEADER_LINE}\n${ANA_LINE}\n`);
    expect(table.headers).toEqual(STANDARD_HEADERS);
    expect(ignored(table)).toEqual([1]);
  });

  it('a header of headings matched only by meaning is found after a title line', () => {
    const table = readCsv(
      'Weekly applicant export\nApplicant,Manager,Current Status,Last Status Change\nAna Kim,Dana Wu,Offer Sent,2026-11-10\n',
    );
    expect(table.headers).toEqual(['Applicant', 'Manager', 'Current Status', 'Last Status Change']);
    expect(table.rows.map((r) => r.rowNumber)).toEqual([3]);
    expect(ignored(table)).toEqual([1]);
    const analysis = analyse(table, '2026-11-30');
    expect(analysis.totalRows).toBe(1);
    expect(analysis.applications[0]?.candidateName).toBe('Ana Kim');
    expect(analysis.applications[0]?.daysInStatus).toBe(20);
    expect(analysis.applications[0]?.outcome).toBe('stuck');
  });

  it('when no line qualifies, the first non-blank line is the header', () => {
    const table = readCsv('\nNotes,Comments\nx,y\n');
    expect(table.headers).toEqual(['Notes', 'Comments']);
    expect(table.rows.map((r) => r.rowNumber)).toEqual([3]);
    expect(ignored(table)).toEqual([]);
  });

  it('nothing is ignored when the header is the first line', () => {
    expect(ignored(readCsv(`${HEADER_LINE}\n${ANA_LINE}\n`))).toEqual([]);
    expect(ignored(readCsv(readText(SAMPLE_CSV_PATH)))).toEqual([]);
  });

  it('without any Status heading the first line is the header, and analyse raises ExportError', () => {
    const table = readCsv('Candidate Name,Email\nAna,ana@x.com\n');
    expect(table.headers).toEqual(['Candidate Name', 'Email']);
    expect(() => analyse(table, '2026-11-30')).toThrow(ExportError);
    const titled = readCsv('Discovered applicant export\nCandidate Name,Email\nAna,ana@x.com\n');
    expect(() => analyse(titled, '2026-11-30')).toThrow(ExportError);
  });
});

describe('readWorkbook: lines above the header', () => {
  it('a title row above the header is left out and listed in ignoredRows', () => {
    const sheet = XLSX.utils.aoa_to_sheet([
      ['Discovered applicant export - generated 30 Nov 2026'],
      STANDARD_HEADERS,
      ['Ana Kim', 'ana@x.com', 'Plumber', 'Dana Wu', 'Offer Sent', '2026-11-10', 80],
    ]);
    const table = readWorkbook(workbookBytes({ Sheet1: sheet }));
    expect(table.headers).toEqual(STANDARD_HEADERS);
    expect(table.rows.map((r) => r.rowNumber)).toEqual([3]);
    expect(cell(table, 3, 'Candidate Name')).toBe('Ana Kim');
    expect(cell(table, 3, 'Assessment Score')).toBe('80');
    expect(ignored(table)).toEqual([1]);
  });

  it('a header of headings matched only by meaning is found after a title row', () => {
    const sheet = XLSX.utils.aoa_to_sheet([
      ['Application status report'],
      ['Applicant', 'Manager', 'Current Status', 'Last Status Change'],
      ['Ana Kim', 'Dana Wu', 'Offer Sent', '2026-11-10'],
    ]);
    const table = readWorkbook(workbookBytes({ Sheet1: sheet }));
    expect(table.headers).toEqual(['Applicant', 'Manager', 'Current Status', 'Last Status Change']);
    expect(table.rows.map((r) => r.rowNumber)).toEqual([3]);
    expect(ignored(table)).toEqual([1]);
    const analysis = analyse(table, '2026-11-30');
    expect(analysis.applications[0]?.outcome).toBe('stuck');
    expect(analysis.applications[0]?.daysInStatus).toBe(20);
  });

  it('the sample workbook has no ignored rows', () => {
    expect(ignored(readWorkbook(readBytes(SAMPLE_XLSX_PATH)))).toEqual([]);
  });

  it('a workbook without any Status heading is rejected by analyse with ExportError', () => {
    const sheet = XLSX.utils.aoa_to_sheet([['Report'], ['Candidate Name', 'Email'], ['Ana', 'ana@x.com']]);
    const table = readWorkbook(workbookBytes({ Sheet1: sheet }));
    expect(() => analyse(table, '2026-11-30')).toThrow(ExportError);
  });
});

describe('readWorkbook: plain numbers in the Status Date column', () => {
  const book = (statusDate: number, score: number = 85) => {
    const sheet = XLSX.utils.aoa_to_sheet([
      ['Candidate Name', 'Hiring Manager', 'Status', 'Status Date', 'Assessment Score'],
      ['Ana Kim', 'Dana Wu', 'Offer Sent', 0, 0],
    ]);
    // Plain numbers, with no date format.
    sheet['D2'] = { t: 'n', v: statusDate };
    sheet['E2'] = { t: 'n', v: score };
    return readWorkbook(workbookBytes({ Sheet1: sheet }));
  };

  it('46336 with no date format is read as 2026-11-10', () => {
    expect(cell(book(46336), 2, 'Status Date')).toBe('2026-11-10');
  });

  it('a time of day in the number is ignored', () => {
    expect(cell(book(46336.75), 2, 'Status Date')).toBe('2026-11-10');
    expect(cell(book(46336.01), 2, 'Status Date')).toBe('2026-11-10');
  });

  it('numbers outside 20000 to 80000 are left unchanged', () => {
    expect(cell(book(12345), 2, 'Status Date')).toBe('12345');
    expect(cell(book(19999), 2, 'Status Date')).toBe('19999');
    expect(cell(book(80001), 2, 'Status Date')).toBe('80001');
    expect(cell(book(5), 2, 'Status Date')).toBe('5');
  });

  it('a number in another column, such as the score, is unchanged', () => {
    const table = book(46336, 46336);
    expect(cell(table, 2, 'Assessment Score')).toBe('46336');
    expect(cell(book(46336, 85), 2, 'Assessment Score')).toBe('85');
  });

  it('analysed: 46336 counts 20 days; 12345 goes to Please check as an unreadable date', () => {
    const good = analyse(book(46336), '2026-11-30');
    expect(good.applications[0]?.statusDate).toBe('2026-11-10');
    expect(good.applications[0]?.daysInStatus).toBe(20);
    const bad = analyse(book(12345), '2026-11-30');
    expect(bad.applications[0]?.statusDate).toBeNull();
    expect(bad.applications[0]?.outcome).toBe('needs_check');
    expect(bad.applications[0]?.issues.map((i) => i.code)).toContain('invalid_status_date');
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

  it('reads the messy CSV fixture: quoted cells, line breaks, accents, blank rows skipped, stray quotes repaired', () => {
    const table = readExport('messy-export.csv', readBytes(MESSY_CSV_PATH));
    expect(table.headers).toHaveLength(8);
    expect(table.rows.map((r) => r.rowNumber)).toEqual([2, 3, 5, 6, 7, 8, 9, 10, 11, 12, 13, 15, 16, 17, 18, 19]);
    expect(cell(table, 2, 'Notes')).toBe('Called, no answer');
    expect(cell(table, 3, 'Notes')).toBe('Line one\nLine two');
    expect(cell(table, 5, 'CANDIDATE NAME')).toBe('Cara Öz');
    expect(cell(table, 6, 'CANDIDATE NAME')).toBe('Dev "DJ" Patel');
    expect(cell(table, 17, 'Notes')).toBe('Knows 3/4" copper');
    expect(cell(table, 17, 'CANDIDATE NAME')).toBe('Lou Fox');
    expect(cell(table, 18, 'Notes')).toBe('"Prefers mornings');
    expect(cell(table, 18, 'CANDIDATE NAME')).toBe('Max Roy');
    expect(cell(table, 18, 'Assessment Score')).toBe('60');
    expect(cell(table, 19, 'CANDIDATE NAME')).toBe('Nel Ash');
    // Row 17 has an inch mark in an unquoted value; row 18 opens a quote that never closes.
    expect(repaired(table)).toEqual([17, 18]);
  });

  it('the messy CSV fixture is the text written by make-fixtures.ts', () => {
    expect(readText(MESSY_CSV_PATH).replace(/\r\n/g, '\n')).toBe(MESSY_CSV);
  });
});

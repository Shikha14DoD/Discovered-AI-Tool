// Recreates the CSV fixtures in this folder.
//
//   node tests/fixtures/make-fixtures.ts
//
// (Node 22.18 or later runs TypeScript files directly.)
//
// sample-export.csv is the sample workbook as Excel would save it as CSV:
// every cell is written as it is displayed, so the Status Date column mixes
// "2026-11-10", "12 Nov 2026" and "11/12/2026". SheetJS's sheet_to_csv uses
// the displayed text, which is exactly what Excel writes.
//
// messy-export.csv is a small hand-written export with shuffled and oddly
// spelled headers, an extra column, quoted commas and line breaks, blank
// lines, status spelling variants and a misspelled status, mixed and broken
// dates, a duplicate, an older row superseded by a later row for the same
// application, a stray inch mark in an unquoted value and a quote that is
// never closed. Its expected results are in tests/read.test.ts and
// tests/robustness.test.ts.

import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as XLSX from 'xlsx';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');

export const SAMPLE_XLSX = path.join(
  root,
  'data',
  'Forward Deployed AI Engineer - Practical Exercise Sample Export.xlsx',
);

/** The sample workbook's first sheet as CSV, using each cell's displayed text. */
export function sampleAsCsv(): string {
  const workbook = XLSX.read(fs.readFileSync(SAMPLE_XLSX));
  const firstSheetName = workbook.SheetNames[0];
  if (firstSheetName === undefined) throw new Error('The sample workbook has no sheets.');
  const sheet = workbook.Sheets[firstSheetName];
  if (sheet === undefined) throw new Error('The sample workbook has no first sheet.');
  return XLSX.utils.sheet_to_csv(sheet) + '\n';
}

// Row numbers (as Excel shows them) are noted on the right. Row 3's Notes
// cell contains a line break, row 4 is blank and row 14 contains only commas.
// Row 17's Notes cell contains an inch mark (an ordinary character, because
// it does not start the field). Row 18's Notes cell opens a quote that is
// never closed, so it must be re-read as ordinary text and row 19 must stay
// a row of its own.
export const MESSY_CSV = [
  'Status,  email ,Notes,CANDIDATE NAME,Hiring  Manager,Status Date,Job Title,Assessment Score', // 1
  'Interview Scheduled,ana@example.com,"Called, no answer",Ana Ruiz,Dana Wu,11/20/2026,Plumber,80', // 2
  'NEW  CANDIDATE,ben@example.com,"Line one\nLine two",Ben Ode,DANA WU ,2026-11-23,Plumber,', // 3
  '', // 4
  'Assessment Completed,cara@example.com,,Cara Öz,Mike Torres,25/11/2026,Electrician,90', // 5
  'offer sent,dev@example.com,,"Dev ""DJ"" Patel",Mike Torres,TBD,Electrician,70', // 6
  'On hold,eve@example.com,,Eve Lam,Mike Torres,2026-11-01,Plumber,', // 7
  'Rejected,fay@example.com,,Fay Lo,Zoe Park,2026-11-01,Plumber,', // 8
  'interview scheduled,ANA@example.com,"called, no answer",ana ruiz,dana  wu,11/20/2026,plumber,80', // 9
  'Send Assessment,gus@example.com,,Gus Moe,,2026-12-05,Plumber,', // 10
  'Interview Requested,,,Hal Ito,Dana Wu,2026-11-29,Electrician,', // 11
  'Send Assessment,ivy@example.com,,Ivy Chu,Mike Torres,2026-11-10,Electrician,', // 12
  'Offer Sent,ivy@example.com,,Ivy Chu,Mike Torres,2026-11-28,electrician,88', // 13
  ',,,,,,,', // 14
  'Hired,jo@example.com,,Jo Day,,2026-11-01,Plumber,', // 15
  ',kim@example.com,,Kim Ng,Dana Wu,2026-11-01,Plumber,', // 16
  'Assessment Complete,lou@example.com,Knows 3/4" copper,Lou Fox,Mike Torres,11.02.2026,Plumber,75', // 17
  'Offer Sent,max@example.com,"Prefers mornings,Max Roy,Zoe Park,11/02/26,Electrician,60', // 18
  'Interview Requested,nel@example.com,,Nel Ash,Zoe Park,2026-11-27,Plumber,', // 19
].join('\n') + '\n';

function main(): void {
  fs.writeFileSync(path.join(here, 'sample-export.csv'), sampleAsCsv(), 'utf8');
  fs.writeFileSync(path.join(here, 'messy-export.csv'), MESSY_CSV, 'utf8');
  console.log('Wrote sample-export.csv and messy-export.csv');
}

// Run only when executed directly, not when imported by a test.
if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}

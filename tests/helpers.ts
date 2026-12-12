// Small helpers shared by the tests. Not a test file itself.

import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { COLUMNS } from '../src/core';
import type { Analysis, Application, ColumnKey, IssueCode, RawTable } from '../src/core';

const here = path.dirname(fileURLToPath(import.meta.url));

export const ROOT = path.resolve(here, '..');
export const FIXTURES = path.join(here, 'fixtures');
export const SAMPLE_XLSX_PATH = path.join(
  ROOT,
  'data',
  'Forward Deployed AI Engineer - Practical Exercise Sample Export.xlsx',
);
export const SAMPLE_CSV_PATH = path.join(FIXTURES, 'sample-export.csv');
export const MESSY_CSV_PATH = path.join(FIXTURES, 'messy-export.csv');

export function readBytes(filePath: string): Uint8Array {
  return new Uint8Array(fs.readFileSync(filePath));
}

export function readText(filePath: string): string {
  return fs.readFileSync(filePath, 'utf8');
}

/** The default date counted to in the hand-built tables. */
export const AS_OF = '2026-11-30';

/** ISO date `days` calendar days before `iso` (negative for after). */
export function daysBefore(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  const t = Date.UTC(y, m - 1, d) - days * 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
}

/** The seven known headers in their usual order. */
export const STANDARD_HEADERS: string[] = Object.values(COLUMNS);

export type RowSpec = Partial<Record<ColumnKey, string>> & {
  /** Values for extra headers, keyed by header. */
  extra?: Record<string, string>;
};

let personCounter = 0;

/**
 * A complete, valid active row for a unique person. Override any field;
 * use '' for a blank cell.
 */
export function person(spec: RowSpec = {}): RowSpec {
  personCounter += 1;
  const n = personCounter;
  return {
    candidateName: `Person ${n}`,
    email: `person${n}@example.com`,
    jobTitle: 'Plumber',
    hiringManager: 'Dana Wu',
    status: 'New candidate',
    statusDate: AS_OF,
    assessmentScore: '80',
    ...spec,
  };
}

/**
 * Builds a RawTable. Rows are numbered from 2 (the header is row 1).
 * `headers` defaults to the seven known headers; a header that is not a
 * known column takes its value from `extra`.
 */
export function makeTable(rows: RowSpec[], headers: string[] = STANDARD_HEADERS): RawTable {
  const keyByHeader = new Map<string, ColumnKey>();
  for (const [key, header] of Object.entries(COLUMNS) as [ColumnKey, string][]) {
    keyByHeader.set(header.toLowerCase().replace(/\s+/g, ' ').trim(), key);
  }
  return {
    headers: [...headers],
    rows: rows.map((row, index) => ({
      rowNumber: index + 2,
      cells: headers.map((header) => {
        const key = keyByHeader.get(header.toLowerCase().replace(/\s+/g, ' ').trim());
        if (key !== undefined) return row[key] ?? '';
        return row.extra?.[header] ?? '';
      }),
    })),
  };
}

/** The application for a row number; fails the test if there is none. */
export function row(analysis: Analysis, rowNumber: number): Application {
  const found = analysis.applications.find((a) => a.rowNumber === rowNumber);
  if (found === undefined) throw new Error(`No application for row ${rowNumber}`);
  return found;
}

export function rowNumbers(applications: Application[]): number[] {
  return applications.map((a) => a.rowNumber);
}

export function issueCodes(application: Application): IssueCode[] {
  return application.issues.map((i) => i.code).sort();
}

export function rowsWithOutcome(analysis: Analysis, outcome: Application['outcome']): number[] {
  return rowNumbers(analysis.applications.filter((a) => a.outcome === outcome));
}

export function reportFor(analysis: Analysis, manager: string) {
  const found = analysis.managerReports.find((r) => r.manager === manager);
  if (found === undefined) {
    throw new Error(
      `No report for ${manager}; reports: ${analysis.managerReports.map((r) => r.manager).join(', ')}`,
    );
  }
  return found;
}

export function sumCounts(analysis: Analysis): number {
  return Object.values(analysis.counts).reduce((a, b) => a + b, 0);
}

export function warningCodes(analysis: Analysis): string[] {
  return analysis.warnings.map((w) => w.code).sort();
}

/** HTML-escaped form of a text, as any correct escaper would write < > &. */
export function escapeHtmlMinimal(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * True when the HTML contains the text, either as written or with HTML
 * special characters escaped (quotes may be written as &quot; / &#34; /
 * &#39; / &#x27;).
 */
export function htmlContainsText(html: string, text: string): boolean {
  if (html.includes(text)) return true;
  const base = escapeHtmlMinimal(text);
  const variants = [
    base,
    base.replace(/"/g, '&quot;').replace(/'/g, '&#39;'),
    base.replace(/"/g, '&#34;').replace(/'/g, '&#39;'),
    base.replace(/"/g, '&quot;').replace(/'/g, '&#x27;'),
    base.replace(/"/g, '&#x22;').replace(/'/g, '&#x27;'),
    base.replace(/'/g, '&apos;').replace(/"/g, '&quot;'),
  ];
  return variants.some((v) => html.includes(v));
}

/** Splits an .eml into its header block and body at the first blank line. */
export function splitEml(eml: string): { headers: string; body: string } {
  const crlf = eml.indexOf('\r\n\r\n');
  const lf = eml.indexOf('\n\n');
  const at = crlf >= 0 ? crlf : lf;
  if (at < 0) return { headers: eml, body: '' };
  return { headers: eml.slice(0, at), body: eml.slice(at + (crlf >= 0 ? 4 : 2)) };
}

/** Unfolded header lines of an .eml header block. */
export function headerLines(headers: string): string[] {
  return headers.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/);
}

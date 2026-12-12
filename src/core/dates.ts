// Reading Status Date cells and counting calendar days.
//
// All calculations use UTC calendar dates, so the computer's time zone and
// daylight saving changes can never shift a date or a day count.

import type { DateParseResult } from './types';

const MS_PER_DAY = 86_400_000;

const MONTHS: Record<string, number> = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/** True when year, month (1-12) and day form a real calendar date. */
export function isRealDate(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (year < 1000 || year > 9999 || month < 1 || month > 12 || day < 1) return false;
  return day <= daysInMonth(year, month);
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** ISO text ("2026-11-10") for a calendar date. */
export function toIso(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Splits ISO text into its parts, or returns null when it is not a real date. */
export function parseIso(iso: string): { year: number; month: number; day: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  return isRealDate(year, month, day) ? { year, month, day } : null;
}

/** True when the text is a real date written as "YYYY-MM-DD". */
export function isIsoDate(text: string): boolean {
  return parseIso(text) !== null;
}

function isoToUtcMs(iso: string): number {
  const p = parseIso(iso);
  if (!p) throw new Error(`"${iso}" is not a valid date.`);
  return Date.UTC(p.year, p.month - 1, p.day);
}

/** Whole calendar days from one ISO date to another (negative when `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  return Math.round((isoToUtcMs(to) - isoToUtcMs(from)) / MS_PER_DAY);
}

/** "30 November 2026". */
export function formatLongDate(iso: string): string {
  const p = parseIso(iso);
  if (!p) return iso;
  return `${p.day} ${MONTH_NAMES[p.month - 1]} ${p.year}`;
}

/**
 * Converts an Excel date serial number to ISO text. Any time of day is
 * ignored. Returns null when the number cannot be a date.
 */
export function excelSerialToIso(serial: number, date1904 = false): string | null {
  if (!Number.isFinite(serial) || serial < 1) return null;
  const base = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  const d = new Date(base + Math.floor(serial) * MS_PER_DAY);
  const year = d.getUTCFullYear();
  if (year < 1000 || year > 9999) return null;
  return toIso(year, d.getUTCMonth() + 1, d.getUTCDate());
}

/** Today's date on the computer's own calendar, as ISO text. */
export function localToday(now: Date = new Date()): string {
  return toIso(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

// An optional time of day after a date, for example "09:30" or "T09:30:00Z".
const TIME_SUFFIX = String.raw`(?:[T\s]+\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?\s*(?:[AaPp][Mm])?\s*(?:Z|[+-]\d{2}:?\d{2})?)?`;

const ISO_RE = new RegExp(String.raw`^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})${TIME_SUFFIX}$`);
const SLASHED_RE = new RegExp(String.raw`^(\d{1,2})/(\d{1,2})/(\d{4})${TIME_SUFFIX}$`);
const DAY_MONTH_NAME_RE = /^(\d{1,2})(?:st|nd|rd|th)?[\s-]+([A-Za-z]+)\.?,?[\s-]+(\d{4})$/;
const MONTH_NAME_DAY_RE = /^([A-Za-z]+)\.?[\s-]+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/;

function fromParts(year: number, month: number, day: number, text: string): DateParseResult {
  return isRealDate(year, month, day)
    ? { kind: 'valid', date: toIso(year, month, day) }
    : { kind: 'invalid', text };
}

/**
 * Reads one Status Date cell.
 *
 * Accepts "2026-11-10", "12 Nov 2026" (full month names too) and
 * "11/12/2026", which is read month first (US). A slashed date that is
 * valid only day first, such as "25/11/2026", is reported as day_first.
 * Impossible dates, such as "02/30/2026", are invalid. Surrounding spaces
 * are ignored.
 */
export function parseStatusDate(text: string): DateParseResult {
  const trimmed = text.replace(/[\s ​﻿]+/g, ' ').trim();
  if (trimmed === '') return { kind: 'blank' };

  let m = ISO_RE.exec(trimmed);
  if (m) return fromParts(Number(m[1]), Number(m[2]), Number(m[3]), trimmed);

  m = SLASHED_RE.exec(trimmed);
  if (m) {
    const first = Number(m[1]);
    const second = Number(m[2]);
    const year = Number(m[3]);
    if (isRealDate(year, first, second)) return { kind: 'valid', date: toIso(year, first, second) };
    if (isRealDate(year, second, first)) return { kind: 'day_first', text: trimmed };
    return { kind: 'invalid', text: trimmed };
  }

  m = DAY_MONTH_NAME_RE.exec(trimmed);
  if (m) {
    const month = MONTHS[(m[2] ?? '').toLowerCase()];
    if (month !== undefined) return fromParts(Number(m[3]), month, Number(m[1]), trimmed);
    return { kind: 'invalid', text: trimmed };
  }

  m = MONTH_NAME_DAY_RE.exec(trimmed);
  if (m) {
    const month = MONTHS[(m[1] ?? '').toLowerCase()];
    if (month !== undefined) return fromParts(Number(m[3]), month, Number(m[2]), trimmed);
    return { kind: 'invalid', text: trimmed };
  }

  return { kind: 'invalid', text: trimmed };
}

// Small text helpers shared by the reader, the rules and the reports.

/** Trims and collapses runs of white space (including non-breaking spaces) to one space. */
export function collapseSpaces(text: string): string {
  return text.replace(/[\s ​﻿]+/g, ' ').trim();
}

/** Text used to compare values while ignoring capitalisation and extra spaces. */
export function comparisonKey(text: string): string {
  return collapseSpaces(text).toLowerCase();
}

/** True when the text is empty or contains only white space. */
export function isBlank(text: string): boolean {
  return collapseSpaces(text) === '';
}

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/** Escapes text for safe use in HTML element content and quoted attributes. */
export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch] ?? ch);
}

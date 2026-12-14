// The manager reports, the office manager report and the email drafts.
//
// Every value taken from the export is escaped before it is placed in HTML,
// because names and other cells may contain characters such as < and &.
// Styles are written inline so that the files are self-contained, print
// cleanly and keep their layout when pasted into an email program.

import { formatLongDate } from './dates';
import { escapeHtml } from './text';
import type { Analysis, Application, ManagerReport, Outcome } from './types';
import { formatDays } from './wording';

const NO_HIRING_MANAGER = 'No hiring manager';

/** Row count labels, in the order they are shown. */
export const OUTCOME_LABELS: Record<Outcome, string> = {
  stuck: 'Stuck',
  needs_check: 'Please check (not stuck)',
  not_yet_stuck: 'Not yet stuck',
  closed: 'Closed (Rejected, Hired or Withdrawn)',
  duplicate: 'Identical duplicate (counted once)',
  superseded: 'Superseded by a later row',
};

export const OUTCOME_ORDER: Outcome[] = ['stuck', 'needs_check', 'not_yet_stuck', 'closed', 'duplicate', 'superseded'];

// ---------------------------------------------------------------- shared pieces

const FONT = 'font-family: Calibri, Arial, Helvetica, sans-serif;';
const TABLE = 'border-collapse: collapse; width: 100%; margin: 0 0 16px 0; font-size: 14px;';
const TH = 'border: 1px solid #8a8a8a; background: #e8ecf0; padding: 6px 8px; text-align: left; vertical-align: top;';
const TD = 'border: 1px solid #8a8a8a; padding: 6px 8px; text-align: left; vertical-align: top;';
const TD_NUM = 'border: 1px solid #8a8a8a; padding: 6px 8px; text-align: right; vertical-align: top;';
const H1 = 'font-size: 22px; margin: 0 0 8px 0;';
const H2 = 'font-size: 17px; margin: 20px 0 8px 0;';
const P = 'margin: 0 0 10px 0; font-size: 14px;';

const e = escapeHtml;

/** Turns text into HTML, escaping it; blank values become a dash. */
function cell(text: string | null | undefined): string {
  const value = (text ?? '').trim();
  return value === '' ? '&mdash;' : e(value);
}

function table(headings: string[], rows: string[][], numericColumns: number[] = []): string {
  const head = headings.map((h) => `<th scope="col" style="${TH}">${e(h)}</th>`).join('');
  const body = rows
    .map((r) => `<tr>${r.map((c, i) => `<td style="${numericColumns.includes(i) ? TD_NUM : TD}">${c}</td>`).join('')}</tr>`)
    .join('\n');
  return `<table style="${TABLE}">\n<thead><tr>${head}</tr></thead>\n<tbody>\n${body}\n</tbody>\n</table>`;
}

function issuesHtml(app: Application): string {
  if (app.issues.length === 0) return '&mdash;';
  if (app.issues.length === 1) return e(app.issues[0]!.message);
  return `<ul style="margin: 0; padding-left: 18px;">${app.issues.map((i) => `<li>${e(i.message)}</li>`).join('')}</ul>`;
}

function candidateHtml(app: Application): string {
  const name = cell(app.candidateName);
  const email = app.email.trim() === '' ? '' : `<br><span style="color: #444;">${e(app.email.trim())}</span>`;
  return `${name}${email}`;
}

function statusHtml(app: Application): string {
  return cell(app.status ?? app.statusText);
}

/** The hiring manager, or why none is shown. A misaligned row's manager is not known. */
function managerHtml(app: Application): string {
  if (app.issues.some((i) => i.code === 'misaligned_row')) return '&mdash;';
  return app.hiringManager.trim() === '' ? e(NO_HIRING_MANAGER) : e(app.hiringManager.trim());
}

function daysText(app: Application): string {
  return formatDays(app.daysInStatus);
}

function document(title: string, body: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${e(title)}</title>
<style>
  body { ${FONT} color: #1a1a1a; background: #ffffff; margin: 24px; line-height: 1.4; }
  table { page-break-inside: auto; }
  tr { page-break-inside: avoid; }
  thead { display: table-header-group; }
  @media print { body { margin: 0; } a { color: inherit; } }
</style>
</head>
<body>
${body}
</body>
</html>
`;
}

// ---------------------------------------------------------------- manager report

export function managerTitle(report: ManagerReport, analysis: Analysis): string {
  return `Candidates needing attention — ${report.manager.trim()} — week of ${formatLongDate(analysis.asOf)}`;
}

function stuckTableHtml(apps: Application[]): string {
  return table(
    ['Candidate (contact)', 'Job', 'Status', 'Days in status', 'Reason', 'Suggested next action', 'Data problem noted'],
    apps.map((a) => [
      candidateHtml(a),
      cell(a.jobTitle),
      statusHtml(a),
      e(daysText(a)),
      cell(a.reason),
      cell(a.nextAction),
      issuesHtml(a),
    ]),
  );
}

function checkTableHtml(apps: Application[]): string {
  return table(
    ['Candidate (contact)', 'Job', 'Status', 'Status date', 'What to check'],
    apps.map((a) => [candidateHtml(a), cell(a.jobTitle), statusHtml(a), cell(a.statusDateText), issuesHtml(a)]),
  );
}

function managerBodyHtml(report: ManagerReport, analysis: Analysis, asEmail: boolean): string {
  const asOf = formatLongDate(analysis.asOf);
  const parts: string[] = [];
  if (asEmail) parts.push(`<p style="${P}">Dear ${e(report.manager.trim())},</p>`);
  else parts.push(`<h1 style="${H1}">${e(managerTitle(report, analysis))}</h1>`);

  if (report.stuck.length === 0 && report.needsCheck.length === 0) {
    parts.push(
      `<p style="${P}">No candidates need attention this week. The weekly review of the applicant export as of ${e(asOf)} found no stuck candidates and no records to check for you.</p>`,
    );
  } else {
    parts.push(
      `<p style="${P}">This is the weekly review of the applicant export as of ${e(asOf)}. The status shown is the last step recorded in Discovered.</p>`,
    );
    parts.push(`<h2 style="${H2}">Stuck candidates (${report.stuck.length})</h2>`);
    if (report.stuck.length === 0) parts.push(`<p style="${P}">There are no stuck candidates this week.</p>`);
    else {
      parts.push(`<p style="${P}">The longest wait is listed first. Email addresses are included as contact information only.</p>`);
      parts.push(stuckTableHtml(report.stuck));
    }
    if (report.needsCheck.length > 0) {
      parts.push(`<h2 style="${H2}">Candidates to check (${report.needsCheck.length})</h2>`);
      parts.push(
        `<p style="${P}">These candidates are not stuck, but their records have a problem. Please check them in Discovered.</p>`,
      );
      parts.push(checkTableHtml(report.needsCheck));
    }
  }
  if (asEmail) parts.push(`<p style="${P}">Kind regards,</p>`);
  return `<div style="${FONT} color: #1a1a1a;">\n${parts.join('\n')}\n</div>`;
}

/** The manager report as a complete, self-contained HTML document. */
export function renderManagerReportHtml(report: ManagerReport, analysis: Analysis): string {
  return document(managerTitle(report, analysis), managerBodyHtml(report, analysis, false));
}

// ---------------------------------------------------------------- office manager report

export function officeManagerTitle(analysis: Analysis): string {
  return `Office manager report — week of ${formatLongDate(analysis.asOf)}`;
}

/** Stuck rows for each hiring manager, and for rows with no hiring manager. */
export function stuckByManager(analysis: Analysis): { manager: string; stuck: number }[] {
  const rows = analysis.managerReports.map((r) => ({ manager: r.manager.trim(), stuck: r.stuck.length }));
  const unassigned = analysis.applications.filter((a) => a.outcome === 'stuck' && a.hiringManager.trim() === '').length;
  rows.push({ manager: NO_HIRING_MANAGER, stuck: unassigned });
  return rows;
}

/** The office manager report as a complete, self-contained HTML document. */
export function renderOfficeManagerReportHtml(analysis: Analysis): string {
  const asOf = formatLongDate(analysis.asOf);
  const parts: string[] = [];
  parts.push(`<h1 style="${H1}">${e(officeManagerTitle(analysis))}</h1>`);
  parts.push(`<p style="${P}">Days in status are calculated as of ${e(asOf)}. The file contains ${analysis.totalRows} applicant ${analysis.totalRows === 1 ? 'row' : 'rows'}.</p>`);

  parts.push(`<h2 style="${H2}">Warnings about the file</h2>`);
  if (analysis.warnings.length === 0) parts.push(`<p style="${P}">There are no warnings about the file.</p>`);
  else parts.push(`<ul style="${P}">${analysis.warnings.map((w) => `<li>${e(w.message)}</li>`).join('')}</ul>`);

  parts.push(`<h2 style="${H2}">Row count</h2>`);
  parts.push(`<p style="${P}">Every row in the file is counted exactly once.</p>`);
  const countRows = OUTCOME_ORDER.map((o) => [e(OUTCOME_LABELS[o]), String(analysis.counts[o])]);
  countRows.push(['<strong>Total</strong>', `<strong>${analysis.totalRows}</strong>`]);
  parts.push(table(['Outcome', 'Rows'], countRows, [1]));

  parts.push(`<h3 style="font-size: 15px; margin: 12px 0 8px 0;">Stuck candidates by hiring manager</h3>`);
  parts.push(table(['Hiring manager', 'Stuck'], stuckByManager(analysis).map((r) => [e(r.manager), String(r.stuck)]), [1]));

  parts.push(`<h2 style="${H2}">Please check (${analysis.needsCheck.length})</h2>`);
  if (analysis.needsCheck.length === 0) {
    parts.push(`<p style="${P}">No rows need checking this week.</p>`);
  } else {
    parts.push(
      `<p style="${P}">Each of these rows has a data problem. Rows that are also stuck still appear on their hiring manager's list. Rows with no hiring manager appear only here, so please follow them up or pass them on.</p>`,
    );
    parts.push(
      table(
        ['Row', 'Candidate (contact)', 'Job', 'Hiring manager', 'Status', 'Status date', 'What to check', 'Stuck: reason, days and next action'],
        analysis.needsCheck.map((a) => [
          String(a.rowNumber),
          candidateHtml(a),
          cell(a.jobTitle),
          managerHtml(a),
          statusHtml(a),
          cell(a.statusDateText),
          issuesHtml(a),
          a.outcome === 'stuck'
            ? `${cell(a.reason)}<br>${e(daysText(a))} in status<br><em>${cell(a.nextAction)}</em>`
            : 'Not stuck',
        ]),
        [0],
      ),
    );
  }

  const duplicates = analysis.applications.filter((a) => a.outcome === 'duplicate');
  if (duplicates.length > 0) {
    parts.push(`<h2 style="${H2}">Identical duplicate rows (${duplicates.length})</h2>`);
    parts.push(`<p style="${P}">These rows repeat an earlier row exactly, so each candidate is counted once.</p>`);
    parts.push(
      table(
        ['Row', 'Candidate', 'Job', 'Same as row'],
        duplicates.map((a) => [String(a.rowNumber), cell(a.candidateName), cell(a.jobTitle), String(a.duplicateOfRow ?? '')]),
        [0, 3],
      ),
    );
  }

  const superseded = analysis.applications.filter((a) => a.outcome === 'superseded');
  if (superseded.length > 0) {
    const byRow = new Map(analysis.applications.map((a) => [a.rowNumber, a]));
    parts.push(`<h2 style="${H2}">Rows replaced by a later row (${superseded.length})</h2>`);
    parts.push(
      `<p style="${P}">Each of these rows is an older row for the same email address and job title. A row with a later status date replaced it, so only the later row is assessed.</p>`,
    );
    parts.push(
      table(
        ['Row', 'Candidate', 'Job', 'Status', 'Status date', 'Replaced by row', 'Status of that row'],
        superseded.map((a) => {
          const replacement = a.supersededByRow === null ? undefined : byRow.get(a.supersededByRow);
          return [
            String(a.rowNumber),
            cell(a.candidateName),
            cell(a.jobTitle),
            statusHtml(a),
            cell(a.statusDateText),
            String(a.supersededByRow ?? ''),
            replacement ? statusHtml(replacement) : '&mdash;',
          ];
        }),
        [0, 5],
      ),
    );
  }

  return document(officeManagerTitle(analysis), `<div>\n${parts.join('\n')}\n</div>`);
}

// ---------------------------------------------------------------- email text

function textLine(label: string, value: string): string {
  return `   ${label}: ${value.trim() === '' ? '(blank)' : value.trim()}`;
}

/** The email body as plain text, for the Copy button. */
export function renderEmailText(report: ManagerReport, analysis: Analysis): string {
  const asOf = formatLongDate(analysis.asOf);
  const lines: string[] = [];
  lines.push(`Dear ${report.manager.trim()},`, '');

  if (report.stuck.length === 0 && report.needsCheck.length === 0) {
    lines.push(
      `No candidates need attention this week. The weekly review of the applicant export as of ${asOf} found no stuck candidates and no records to check for you.`,
      '',
    );
  } else {
    lines.push(
      `This is the weekly review of the applicant export as of ${asOf}. The status shown is the last step recorded in Discovered.`,
      '',
    );
    lines.push(`STUCK CANDIDATES (${report.stuck.length})`);
    if (report.stuck.length === 0) lines.push('There are no stuck candidates this week.');
    else lines.push('The longest wait is listed first. Email addresses are included as contact information only.');
    lines.push('');
    report.stuck.forEach((a, i) => {
      lines.push(`${i + 1}. ${a.candidateName.trim() || '(name missing)'} — ${a.jobTitle.trim() || '(job title missing)'}`);
      lines.push(textLine('Contact', a.email));
      lines.push(textLine('Status', a.status ?? a.statusText));
      lines.push(textLine('Days in status', a.daysInStatus === null ? 'unknown' : daysText(a)));
      lines.push(textLine('Reason', a.reason ?? ''));
      lines.push(textLine('Suggested next action', a.nextAction ?? ''));
      for (const issue of a.issues) lines.push(textLine('Data problem', issue.message));
      lines.push('');
    });
    if (report.needsCheck.length > 0) {
      lines.push(`CANDIDATES TO CHECK (${report.needsCheck.length})`);
      lines.push('These candidates are not stuck, but their records have a problem. Please check them in Discovered.', '');
      report.needsCheck.forEach((a, i) => {
        lines.push(`${i + 1}. ${a.candidateName.trim() || '(name missing)'} — ${a.jobTitle.trim() || '(job title missing)'}`);
        lines.push(textLine('Contact', a.email));
        lines.push(textLine('Status', a.status ?? a.statusText));
        for (const issue of a.issues) lines.push(textLine('To check', issue.message));
        lines.push('');
      });
    }
  }
  lines.push('Kind regards,');
  return lines.join('\n') + '\n';
}

// ---------------------------------------------------------------- .eml

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Base64 of bytes, without line breaks. Works the same in the browser and in Node. */
export function base64(bytes: Uint8Array): string {
  let out = '';
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8) | bytes[i + 2]!;
    out += BASE64_ALPHABET[(n >> 18) & 63]! + BASE64_ALPHABET[(n >> 12) & 63]! + BASE64_ALPHABET[(n >> 6) & 63]! + BASE64_ALPHABET[n & 63]!;
  }
  const rest = bytes.length - i;
  if (rest === 1) {
    const n = bytes[i]! << 16;
    out += BASE64_ALPHABET[(n >> 18) & 63]! + BASE64_ALPHABET[(n >> 12) & 63]! + '==';
  } else if (rest === 2) {
    const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8);
    out += BASE64_ALPHABET[(n >> 18) & 63]! + BASE64_ALPHABET[(n >> 12) & 63]! + BASE64_ALPHABET[(n >> 6) & 63]! + '=';
  }
  return out;
}

const utf8 = new TextEncoder();

/**
 * Encodes a header value for an email (RFC 2047) when it is not plain
 * ASCII. Long values are split into several encoded words, each no longer
 * than 75 characters, on character boundaries, and folded onto new lines.
 */
export function encodeHeaderValue(value: string): string {
  const clean = value.replace(/[\r\n]+/g, ' ');
  if (/^[\x20-\x7e]*$/.test(clean)) return clean;
  const words: string[] = [];
  let chunk = '';
  // 45 bytes of UTF-8 encode to 60 characters, so each word stays within 75.
  for (const ch of clean) {
    if (utf8.encode(chunk + ch).length > 45) {
      words.push(chunk);
      chunk = '';
    }
    chunk += ch;
  }
  if (chunk !== '') words.push(chunk);
  return words.map((w) => `=?UTF-8?B?${base64(utf8.encode(w))}?=`).join('\r\n ');
}

function emailHtml(report: ManagerReport, analysis: Analysis): string {
  return document(managerTitle(report, analysis), managerBodyHtml(report, analysis, true));
}

/**
 * The email draft as an .eml file: an HTML message with an empty To line
 * and the header "X-Unsent: 1", so it opens as an unsent message in Outlook.
 * Never addressed to a candidate.
 */
export function renderEmailDraft(report: ManagerReport, analysis: Analysis): string {
  const body = base64(utf8.encode(emailHtml(report, analysis).replace(/\r?\n/g, '\r\n')));
  const bodyLines: string[] = [];
  for (let i = 0; i < body.length; i += 76) bodyLines.push(body.slice(i, i + 76));
  const headers = [
    'X-Unsent: 1',
    'To:',
    `Subject: ${encodeHeaderValue(managerTitle(report, analysis))}`,
    'MIME-Version: 1.0',
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
  ];
  return `${headers.join('\r\n')}\r\n\r\n${bodyLines.join('\r\n')}\r\n`;
}

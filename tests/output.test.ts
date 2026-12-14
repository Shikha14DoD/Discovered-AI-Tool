import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import {
  analyse,
  buildOutputFiles,
  buildZip,
  formatDays,
  readExport,
  readWorkbook,
  renderEmailDraft,
  renderEmailText,
  renderManagerReportHtml,
  renderOfficeManagerReportHtml,
  zipFileName,
} from '../src/core';
import type { Analysis, Application, OutputFile } from '../src/core';
import {
  AS_OF,
  SAMPLE_XLSX_PATH,
  headerLines,
  htmlContainsText,
  makeTable,
  person,
  readBytes,
  reportFor,
  rowNumbers,
  splitEml,
} from './helpers';

const sample = (asOf = '2026-11-30'): Analysis => analyse(readWorkbook(readBytes(SAMPLE_XLSX_PATH)), asOf);

const CLOSED_SAMPLE_NAMES = ['Jade Lee', 'Eli Santos', 'Quinn Brown', 'Fay Lopez'];
const MIKE_ONLY_NAMES = ['Hana Lee', 'Rosa Lopez', 'Kai Brown', 'Pia Kim', 'Carla Nguyen', 'Tara Reyes', 'Lena Lee'];

function file(files: OutputFile[], name: string): OutputFile {
  const found = files.find((f) => f.name === name);
  if (found === undefined) throw new Error(`No file ${name}; files: ${files.map((f) => f.name).join(', ')}`);
  return found;
}

function decodePart(headers: string, body: string): string {
  const encoding = /^content-transfer-encoding:\s*([^\s;]+)/im.exec(headers.replace(/\r?\n[ \t]+/g, ' '))?.[1];
  if (encoding?.toLowerCase() === 'base64') {
    return Buffer.from(body.replace(/\s+/g, ''), 'base64').toString('utf8');
  }
  if (encoding?.toLowerCase() === 'quoted-printable') {
    const softBreaksRemoved = body.replace(/=\r?\n/g, '');
    return softBreaksRemoved.replace(/(?:=[0-9A-F]{2})+/gi, (m) =>
      Buffer.from(m.replace(/=/g, ''), 'hex').toString('utf8'),
    );
  }
  return body;
}

/** The decoded body of an .eml (every part, if it is multipart). */
function emlBody(eml: string): string {
  const { headers, body } = splitEml(eml);
  const unfolded = headers.replace(/\r?\n[ \t]+/g, ' ');
  const boundary = /boundary="?([^";\r\n]+)"?/i.exec(unfolded)?.[1];
  if (/^content-type:\s*multipart\//im.test(unfolded) && boundary !== undefined) {
    return body
      .split(`--${boundary}`)
      .map((part) => {
        const p = splitEml(part.replace(/^\r?\n/, ''));
        return decodePart(p.headers, p.body);
      })
      .join('\n');
  }
  return decodePart(headers, body);
}

/** The visible text of an HTML document: tags removed, entities for spaces and & decoded, spaces collapsed. */
function visibleText(html: string): string {
  return html
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ');
}

/** The text from 200 characters before to 300 characters after the last mention of `needle`. */
function textNear(text: string, needle: string): string {
  const at = text.lastIndexOf(needle);
  if (at < 0) return '';
  return text.slice(Math.max(0, at - 200), at + needle.length + 300);
}

function expectDaysShown(html: string, app: Application): void {
  const days = app.daysInStatus;
  const shown =
    htmlContainsText(html, formatDays(days)) ||
    (days !== null && new RegExp(`>\\s*${days}\\s*<`).test(html));
  expect(shown, `days for row ${app.rowNumber}`).toBe(true);
}

describe('buildOutputFiles', () => {
  it('produces one HTML report and one email draft per manager, plus the office manager report', () => {
    const files = buildOutputFiles(sample());
    expect(files.map((f) => f.name).sort()).toEqual(
      ['Dana Wu.eml', 'Dana Wu.html', 'Mike Torres.eml', 'Mike Torres.html', 'Office manager.html'].sort(),
    );
  });

  it('gives every file content and a MIME type; HTML files are text/html', () => {
    for (const f of buildOutputFiles(sample())) {
      expect(f.content.length, f.name).toBeGreaterThan(0);
      expect(f.mimeType.length, f.name).toBeGreaterThan(0);
      if (f.name.endsWith('.html')) expect(f.mimeType, f.name).toMatch(/^text\/html/);
    }
  });

  it('uses the same content as the render functions', () => {
    const a = sample();
    const files = buildOutputFiles(a);
    const dana = reportFor(a, 'Dana Wu');
    expect(file(files, 'Dana Wu.html').content).toBe(renderManagerReportHtml(dana, a));
    expect(file(files, 'Dana Wu.eml').content).toBe(renderEmailDraft(dana, a));
    expect(file(files, 'Office manager.html').content).toBe(renderOfficeManagerReportHtml(a));
  });

  it('includes a report and a draft for a manager with nothing to report', () => {
    const a = analyse(
      makeTable([
        person({ hiringManager: 'Dana Wu', status: 'Assessment Completed', candidateName: 'Ana Ruiz' }),
        person({ hiringManager: 'Zoe Park', status: 'Hired', candidateName: 'Fay Lo' }),
      ]),
      AS_OF,
    );
    const files = buildOutputFiles(a);
    expect(files.map((f) => f.name).sort()).toEqual(
      ['Dana Wu.eml', 'Dana Wu.html', 'Office manager.html', 'Zoe Park.eml', 'Zoe Park.html'].sort(),
    );
    const zoe = reportFor(a, 'Zoe Park');
    const html = renderManagerReportHtml(zoe, a);
    expect(htmlContainsText(html, 'Zoe Park')).toBe(true);
    expect(html).not.toContain('Ana Ruiz');
    expect(html).not.toContain('Fay Lo');
    const text = renderEmailText(zoe, a);
    expect(text.trim().length).toBeGreaterThan(0);
    expect(text).not.toContain('Ana Ruiz');
    expect(text).not.toContain('Fay Lo');
  });

  it('removes characters that Windows does not allow in file names', () => {
    const a = analyse(
      makeTable([person({ hiringManager: 'A/B: "Boss"? <HR>|*\\', status: 'Assessment Completed' })]),
      AS_OF,
    );
    const files = buildOutputFiles(a);
    expect(files).toHaveLength(3);
    for (const f of files) {
      expect(f.name).not.toMatch(/[<>:"/\\|?*]/);
      expect(f.name).toMatch(/\.(html|eml)$/);
    }
    expect(files.filter((f) => f.name.endsWith('.eml'))).toHaveLength(1);
  });
});

describe('manager report HTML', () => {
  it('is a complete HTML document', () => {
    const a = sample();
    const html = renderManagerReportHtml(reportFor(a, 'Dana Wu'), a);
    expect(html).toMatch(/^\s*<!doctype html>/i);
    expect(html).toMatch(/<\/html>\s*$/i);
  });

  it("lists every stuck candidate with reason, days and next action, and the Please check candidates", () => {
    const a = sample();
    const dana = reportFor(a, 'Dana Wu');
    const html = renderManagerReportHtml(dana, a);
    expect(htmlContainsText(html, 'Dana Wu')).toBe(true);
    for (const app of dana.stuck) {
      expect(htmlContainsText(html, app.candidateName), `name row ${app.rowNumber}`).toBe(true);
      expect(htmlContainsText(html, app.reason ?? '<missing reason>'), `reason row ${app.rowNumber}`).toBe(true);
      expect(htmlContainsText(html, app.nextAction ?? '<missing action>'), `action row ${app.rowNumber}`).toBe(true);
      expectDaysShown(html, app);
    }
    for (const app of dana.needsCheck) {
      expect(htmlContainsText(html, app.candidateName), `name row ${app.rowNumber}`).toBe(true);
    }
  });

  it("does not show another manager's candidates or closed candidates", () => {
    const a = sample();
    const html = renderManagerReportHtml(reportFor(a, 'Dana Wu'), a);
    for (const name of [...MIKE_ONLY_NAMES, ...CLOSED_SAMPLE_NAMES]) expect(html, name).not.toContain(name);
  });

  it('lists the longest wait first', () => {
    const a = sample();
    const html = renderManagerReportHtml(reportFor(a, 'Mike Torres'), a);
    // Row 13 Kai Brown (19 days) comes before row 27 Pia Kim (2 days).
    expect(html.indexOf('Kai Brown')).toBeGreaterThan(-1);
    expect(html.indexOf('Kai Brown')).toBeLessThan(html.indexOf('Pia Kim'));
  });
});

describe('office manager report HTML', () => {
  it('is a complete HTML document with the row count', () => {
    const html = renderOfficeManagerReportHtml(sample());
    expect(html).toMatch(/^\s*<!doctype html>/i);
    expect(html).toMatch(/<\/html>\s*$/i);
    expect(html).toMatch(/\b47\b/);
  });

  it('lists every Please check row with its problems, including rows without a manager', () => {
    const a = sample();
    const html = renderOfficeManagerReportHtml(a);
    expect(a.needsCheck).toHaveLength(17);
    for (const app of a.needsCheck) {
      expect(htmlContainsText(html, app.candidateName), `row ${app.rowNumber}`).toBe(true);
      for (const issue of app.issues) {
        expect(htmlContainsText(html, issue.message), `row ${app.rowNumber} ${issue.code}`).toBe(true);
      }
    }
  });

  it('does not list closed candidates', () => {
    const html = renderOfficeManagerReportHtml(sample());
    for (const name of CLOSED_SAMPLE_NAMES) expect(html, name).not.toContain(name);
  });

  it('shows the warnings about the file', () => {
    const a = sample('2026-12-12');
    expect(a.warnings.length).toBeGreaterThan(0);
    const html = renderOfficeManagerReportHtml(a);
    for (const warning of a.warnings) expect(htmlContainsText(html, warning.message), warning.code).toBe(true);
  });

  it('shows the repaired_rows warning', () => {
    const table = makeTable([person({ status: 'Assessment Completed' })]);
    const a = analyse({ ...table, repairedRows: [2] }, AS_OF);
    const warning = a.warnings.find((w) => w.code === 'repaired_rows');
    expect(warning).toBeDefined();
    expect(htmlContainsText(renderOfficeManagerReportHtml(a), warning?.message ?? '<missing>')).toBe(true);
  });

  it('lists the sample superseded rows with the rows that replaced them', () => {
    const a = sample();
    const text = visibleText(renderOfficeManagerReportHtml(a));
    // Tara Reyes appears only as superseded row 25, replaced by row 24 (not yet stuck, no issue).
    expect(textNear(text, 'Tara Reyes')).toMatch(/\b25\b/);
    expect(textNear(text, 'Tara Reyes')).toMatch(/\b24\b/);
    expect(text).toMatch(/superseded|replaced/i);
  });
});

describe('office manager report: superseded rows', () => {
  // Rows 2 to 26. Sam Old's row 3 is replaced by row 26; Uma Prior's rows 4 and 5
  // are replaced by row 6. The other rows are separate, not-yet-stuck candidates.
  const build = (): Analysis => {
    const rows = [
      person({ candidateName: 'Fill Er', statusDate: '2026-11-29' }), // 2
      person({
        candidateName: 'Sam Old',
        email: 'sam.old@example.com',
        status: 'Assessment Completed',
        statusDate: '2026-11-10',
      }), // 3
      person({ candidateName: 'Uma Prior', email: 'uma@example.com', status: 'New candidate', statusDate: '2026-11-01' }), // 4
      person({ candidateName: 'Uma Prior', email: 'uma@example.com', status: 'Send Assessment', statusDate: '2026-11-05' }), // 5
      person({ candidateName: 'Uma Prior', email: 'uma@example.com', status: 'Hired', statusDate: '2026-11-21' }), // 6
    ];
    while (rows.length < 24) rows.push(person({ statusDate: '2026-11-29' }));
    rows.push(person({ candidateName: 'Sam Old', email: 'sam.old@example.com', status: 'Rejected', statusDate: '2026-11-20' })); // 26
    return analyse(makeTable(rows), AS_OF);
  };

  it('the analysis is as the rules say: rows 3, 4 and 5 superseded', () => {
    const a = build();
    expect(a.totalRows).toBe(25);
    expect(a.counts.superseded).toBe(3);
    expect(a.applications.filter((x) => x.outcome === 'superseded').map((x) => [x.rowNumber, x.supersededByRow])).toEqual([
      [3, 26],
      [4, 6],
      [5, 6],
    ]);
  });

  it('lists each superseded row with the row that replaced it', () => {
    const a = build();
    const text = visibleText(renderOfficeManagerReportHtml(a));
    expect(text).toMatch(/superseded|replaced/i);
    expect(textNear(text, 'Sam Old')).toMatch(/\b26\b/);
    expect(textNear(text, 'Uma Prior')).toMatch(/\b6\b/);
  });

  it('includes the superseded outcome in the row count', () => {
    const a = build();
    const text = visibleText(renderOfficeManagerReportHtml(a));
    expect(text).toMatch(/\b25\b/);
    // The count of 3 superseded rows is shown next to its label.
    expect(text).toMatch(/(superseded|replaced)[^0-9]{0,80}\b3\b|\b3\b[^0-9]{0,80}(superseded|replaced)/i);
  });

  it('superseded candidates are on no manager report or email', () => {
    const a = build();
    for (const report of a.managerReports) {
      const html = renderManagerReportHtml(report, a);
      const text = renderEmailText(report, a);
      for (const name of ['Sam Old', 'Uma Prior']) {
        expect(html, `${report.manager}: ${name}`).not.toContain(name);
        expect(text, `${report.manager}: ${name}`).not.toContain(name);
      }
    }
  });

  it('a sample manager report does not show the superseded Tara Reyes', () => {
    const a = sample();
    const mike = reportFor(a, 'Mike Torres');
    expect(renderManagerReportHtml(mike, a)).not.toContain('Tara Reyes');
    expect(renderEmailText(mike, a)).not.toContain('Tara Reyes');
  });
});

describe('email text (Copy button)', () => {
  it('is plain text listing each stuck candidate with reason and next action', () => {
    const a = sample();
    const mike = reportFor(a, 'Mike Torres');
    const text = renderEmailText(mike, a);
    expect(text).not.toMatch(/<\/?(html|body|table|td|tr|p|div)\b/i);
    for (const app of mike.stuck) {
      expect(text, `row ${app.rowNumber}`).toContain(app.candidateName);
      expect(text, `row ${app.rowNumber}`).toContain(app.reason ?? '<missing reason>');
      expect(text, `row ${app.rowNumber}`).toContain(app.nextAction ?? '<missing action>');
    }
    for (const app of mike.needsCheck) expect(text, `row ${app.rowNumber}`).toContain(app.candidateName);
  });

  it("does not include another manager's candidates", () => {
    const a = sample();
    const text = renderEmailText(reportFor(a, 'Dana Wu'), a);
    for (const name of [...MIKE_ONLY_NAMES, ...CLOSED_SAMPLE_NAMES]) expect(text, name).not.toContain(name);
  });
});

describe('email draft (.eml)', () => {
  const draft = () => {
    const a = sample();
    return { a, eml: renderEmailDraft(reportFor(a, 'Dana Wu'), a) };
  };

  it('uses CRLF line endings throughout', () => {
    const { eml } = draft();
    expect(eml).toContain('\r\n');
    expect(eml).not.toMatch(/(^|[^\r])\n/);
  });

  it('has the X-Unsent header, an empty To line, a subject and an HTML body', () => {
    const { eml } = draft();
    const { headers } = splitEml(eml);
    const lines = headerLines(headers);
    expect(lines).toContain('X-Unsent: 1');
    const to = lines.filter((l) => /^to:/i.test(l));
    expect(to).toHaveLength(1);
    expect(to[0]).toMatch(/^To:\s*$/i);
    expect(lines.some((l) => /^subject:\s*\S/i.test(l))).toBe(true);
    expect(lines.some((l) => /^mime-version:\s*1\.0/i.test(l))).toBe(true);
    expect(eml).toMatch(/content-type:\s*text\/html/i);
  });

  it('puts no candidate address in any header', () => {
    const { a, eml } = draft();
    const { headers } = splitEml(eml);
    for (const app of a.applications) {
      if (app.email !== '') expect(headers.toLowerCase(), `row ${app.rowNumber}`).not.toContain(app.email.toLowerCase());
    }
    for (const line of headerLines(headers)) {
      if (/^(to|cc|bcc|from|reply-to|sender):/i.test(line)) expect(line, line).not.toContain('example.com');
    }
  });

  it("contains the manager's stuck candidates in the body", () => {
    const { a, eml } = draft();
    const body = emlBody(eml);
    for (const app of reportFor(a, 'Dana Wu').stuck) {
      expect(htmlContainsText(body, app.candidateName), `row ${app.rowNumber}`).toBe(true);
    }
  });

  it('has a draft for a manager with nothing to report', () => {
    const a = analyse(makeTable([person({ hiringManager: 'Zoe Park', status: 'Rejected' })]), AS_OF);
    const eml = renderEmailDraft(reportFor(a, 'Zoe Park'), a);
    expect(headerLines(splitEml(eml).headers)).toContain('X-Unsent: 1');
    expect(emlBody(eml).trim().length).toBeGreaterThan(0);
  });
});

describe('HTML escaping', () => {
  const hostile = () =>
    analyse(
      makeTable([
        person({
          candidateName: '<script>alert(1)</script>',
          jobTitle: 'Plumber & <i>Gas</i> Fitter',
          hiringManager: '<b>Boss</b>',
          status: 'Assessment Completed',
        }),
        person({
          candidateName: '<img src=x onerror=alert(2)>',
          email: '',
          hiringManager: '<b>Boss</b>',
          status: 'New candidate',
        }),
      ]),
      AS_OF,
    );

  it('escapes export values in the manager report', () => {
    const a = hostile();
    const html = renderManagerReportHtml(reportFor(a, '<b>Boss</b>'), a);
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).not.toContain('<img src=x');
    expect(html).not.toContain('<b>Boss</b>');
    expect(html).not.toContain('<i>Gas</i>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('&lt;b&gt;Boss&lt;/b&gt;');
  });

  it('escapes export values in the office manager report', () => {
    const html = renderOfficeManagerReportHtml(hostile());
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;img src=x onerror=alert(2)&gt;');
  });

  it('escapes export values in the email draft body', () => {
    const a = hostile();
    const eml = renderEmailDraft(reportFor(a, '<b>Boss</b>'), a);
    const body = emlBody(eml);
    expect(eml).not.toContain('<script>alert(1)</script>');
    expect(body).not.toContain('<script>alert(1)</script>');
    expect(body).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });
});

describe('buildZip and zipFileName', () => {
  it('packs every file into a zip that can be read back', async () => {
    const files = buildOutputFiles(sample());
    const bytes = await buildZip(files);
    expect(bytes).toBeInstanceOf(Uint8Array);
    // A zip starts with "PK".
    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);
    const zip = await JSZip.loadAsync(bytes);
    const names = Object.values(zip.files)
      .filter((entry) => !entry.dir)
      .map((entry) => entry.name)
      .sort();
    expect(names).toEqual(files.map((f) => f.name).sort());
    for (const f of files) {
      const entry = zip.file(f.name);
      expect(entry, f.name).not.toBeNull();
      expect(await entry?.async('string'), f.name).toBe(f.content);
    }
  });

  it('keeps accented text intact in the zip', async () => {
    const files: OutputFile[] = [{ name: 'Zoë Ångström.html', content: '<p>José Müller 李小龙</p>', mimeType: 'text/html' }];
    const zip = await JSZip.loadAsync(await buildZip(files));
    expect(await zip.file('Zoë Ångström.html')?.async('string')).toBe('<p>José Müller 李小龙</p>');
  });

  it('names the archive after the date counted to', () => {
    expect(zipFileName('2026-11-30')).toBe('stuck-candidates-2026-11-30.zip');
    expect(zipFileName('2027-01-04')).toBe('stuck-candidates-2027-01-04.zip');
  });
});

describe('lines that are not candidate data are not mentioned in any output', () => {
  const csv = [
    'Discovered applicant export - generated 30 Nov 2026',
    'Candidate Name,Email,Job Title,Hiring Manager,Status,Status Date,Assessment Score',
    'Ana Kim,ana@x.com,Plumber,Dana Wu,Offer Sent,2026-11-10,80',
    'Candidate Name,Email,Job Title,Hiring Manager,Status,Status Date,Assessment Score',
    'Cy Diaz,cy@x.com,Plumber,Torres, Mike,Interview Requested,2026-11-20,70',
    'Ben Ode,ben@x.com,Plumber,Mike Torres,New candidate,2026-11-28,75',
    'Total: 3 candidates,,,,,,',
  ].join('\n') + '\n';
  const load = () => analyse(readExport('pasted.csv', new TextEncoder().encode(csv)), AS_OF);

  it('no file mentions the title or the totals line', () => {
    const a = load();
    expect([...a.ignoredRows].sort((x, y) => x - y)).toEqual([1, 4, 7]);
    for (const f of buildOutputFiles(a)) {
      expect(f.content, f.name).not.toContain('Discovered applicant export');
      expect(f.content, f.name).not.toContain('generated 30 Nov 2026');
      expect(f.content, f.name).not.toContain('Total: 3 candidates');
    }
    for (const report of a.managerReports) {
      const text = renderEmailText(report, a);
      expect(text).not.toContain('Discovered applicant export');
      expect(text).not.toContain('Total: 3 candidates');
    }
  });

  it('the row count is the three candidate rows', () => {
    const a = load();
    expect(a.totalRows).toBe(3);
    const text = visibleText(renderOfficeManagerReportHtml(a));
    expect(text).toMatch(/\b3\b/);
  });

  it('the office manager report lists the misaligned row with its problem; no manager file is made for it', () => {
    const a = load();
    const html = renderOfficeManagerReportHtml(a);
    expect(rowNumbers(a.needsCheck)).toEqual([5]);
    const issue = a.needsCheck.find((x) => x.rowNumber === 5)?.issues.find((i) => i.code === 'misaligned_row');
    expect(issue).toBeDefined();
    expect(htmlContainsText(html, issue?.message ?? '<missing>')).toBe(true);
    expect(buildOutputFiles(a).map((f) => f.name).sort()).toEqual(
      ['Dana Wu.eml', 'Dana Wu.html', 'Mike Torres.eml', 'Mike Torres.html', 'Office manager.html'].sort(),
    );
  });
});

// The screen the office manager uses each Monday.
//
// Everything happens on this computer: the file is read in the browser and
// nothing is sent anywhere.

import { useId, useMemo, useState, type ChangeEvent } from 'react';
import {
  ExportError,
  analyse,
  buildOutputFiles,
  buildZip,
  formatDays,
  readExport,
  renderEmailText,
  zipFileName,
  type Analysis,
  type Application,
  type ManagerReport,
  type Outcome,
} from '../core';
import './App.css';

const OUTCOME_ROWS: { outcome: Outcome; label: string; help: string }[] = [
  { outcome: 'stuck', label: 'Stuck', help: 'Listed for the hiring manager (or for you, when no hiring manager is named).' },
  { outcome: 'needs_check', label: 'Please check (not stuck)', help: 'Not stuck, but the record has a problem.' },
  { outcome: 'not_yet_stuck', label: 'Not yet stuck', help: 'Active, with no problems, and not waiting long enough to be stuck.' },
  { outcome: 'closed', label: 'Closed', help: 'Rejected, Hired or Withdrawn. No action needed.' },
  { outcome: 'duplicate', label: 'Identical duplicate', help: 'Repeats an earlier row exactly, so it is counted once.' },
  { outcome: 'superseded', label: 'Superseded by a later row', help: 'An older row for the same application; a later row replaced it.' },
];

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/** Today's date on this computer's calendar, as "YYYY-MM-DD". */
function localToday(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** "30 November 2026", or the text unchanged when it is not a date. */
function longDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1] ?? ''} ${m[1]}`;
}

function isRealIsoDate(text: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
}

/** Copies text, using the clipboard API where allowed and an older method otherwise. */
async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the older method.
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.top = '-1000px';
  document.body.appendChild(area);
  area.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  document.body.removeChild(area);
  return ok;
}

function saveFile(bytes: Uint8Array, name: string, type: string): void {
  const blob = new Blob([bytes as BlobPart], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function show(text: string): string {
  return text.trim() === '' ? '—' : text.trim();
}

interface LoadedFile {
  name: string;
  bytes: Uint8Array;
}

type Result = { kind: 'none' } | { kind: 'error'; message: string } | { kind: 'ok'; analysis: Analysis };

export function App() {
  const [file, setFile] = useState<LoadedFile | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [asOf, setAsOf] = useState<string>(localToday);
  const fileInputId = useId();
  const dateInputId = useId();

  const result: Result = useMemo(() => {
    if (!file) return { kind: 'none' };
    if (!isRealIsoDate(asOf)) {
      return { kind: 'error', message: 'Please enter the as-of date.' };
    }
    try {
      return { kind: 'ok', analysis: analyse(readExport(file.name, file.bytes), asOf) };
    } catch (error) {
      if (error instanceof ExportError) return { kind: 'error', message: error.message };
      const detail = error instanceof Error ? error.message : String(error);
      return {
        kind: 'error',
        message: `The file could not be processed. Please check that it is the applicant export from Discovered. (Details: ${detail})`,
      };
    }
  }, [file, asOf]);

  async function onFileChange(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const chosen = input.files?.[0];
    if (!chosen) return;
    try {
      const bytes = new Uint8Array(await chosen.arrayBuffer());
      setReadError(null);
      setFile({ name: chosen.name, bytes });
    } catch {
      setFile(null);
      setReadError('The file could not be opened. Please check that it is not open in another program, and try again.');
    }
    // Allow the same file to be chosen again after it has been changed.
    input.value = '';
  }

  return (
    <div className="page">
      <header className="page-header">
        <h1>Weekly hiring pipeline review</h1>
        <p>
          Review where every candidate stands in the hiring process. Select the applicant data exported from
          Discovered and the as-of date. The tool identifies candidates who are stuck, prepares a report and an email
          draft for each hiring manager, and lists the records that need checking.
        </p>
      </header>

      <main>
        <section className="panel" aria-labelledby="step-heading">
          <h2 id="step-heading">1. Select the exported file and the as-of date</h2>
          <div className="fields">
            <div className="field">
              <label htmlFor={fileInputId}>Exported file from Discovered (.csv, .xlsx or .xls)</label>
              <input id={fileInputId} type="file" accept=".csv,.xlsx,.xls" onChange={onFileChange} />
              <p className="hint">{file ? `Selected file: ${file.name}` : 'No file selected yet.'}</p>
            </div>
            <div className="field">
              <label htmlFor={dateInputId}>As-of date</label>
              <input
                id={dateInputId}
                type="date"
                value={asOf}
                onChange={(event) => setAsOf(event.currentTarget.value)}
              />
              <p className="hint">Days in each status are calculated up to this date. Normally today&rsquo;s date; change it only to repeat an earlier week&rsquo;s review.</p>
            </div>
          </div>
        </section>

        {readError && (
          <div className="message error" role="alert">
            {readError}
          </div>
        )}
        {result.kind === 'error' && (
          <div className="message error" role="alert">
            {result.message}
          </div>
        )}
        {result.kind === 'ok' && <Results analysis={result.analysis} />}
      </main>
    </div>
  );
}

function Results({ analysis }: { analysis: Analysis }) {
  const [downloadState, setDownloadState] = useState<'idle' | 'working' | 'done' | 'failed'>('idle');
  const unassignedStuck = analysis.applications.filter((a) => a.outcome === 'stuck' && a.hiringManager.trim() === '');

  async function downloadAll() {
    setDownloadState('working');
    try {
      const zip = await buildZip(buildOutputFiles(analysis));
      saveFile(zip, zipFileName(analysis.asOf), 'application/zip');
      setDownloadState('done');
    } catch {
      setDownloadState('failed');
    }
  }

  return (
    <>
      <section className="panel" aria-labelledby="summary-heading">
        <h2 id="summary-heading">2. Summary as of {longDate(analysis.asOf)}</h2>

        {analysis.warnings.length > 0 && (
          <div className="message warning" role="status">
            <h3>Please note</h3>
            <ul>
              {analysis.warnings.map((w) => (
                <li key={w.code}>{w.message}</li>
              ))}
            </ul>
          </div>
        )}

        <table className="data counts">
          <caption>Every row in the file is counted exactly once.</caption>
          <thead>
            <tr>
              <th scope="col">Outcome</th>
              <th scope="col" className="num">Rows</th>
              <th scope="col">Meaning</th>
            </tr>
          </thead>
          <tbody>
            {OUTCOME_ROWS.map((row) => (
              <tr key={row.outcome}>
                <th scope="row">{row.label}</th>
                <td className="num">{analysis.counts[row.outcome]}</td>
                <td>{row.help}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">Total rows in the file</th>
              <td className="num">{analysis.totalRows}</td>
              <td />
            </tr>
          </tfoot>
        </table>

        <ul className="manager-summary">
          {analysis.managerReports.map((r) => (
            <li key={r.manager}>
              {r.manager}: {r.stuck.length} stuck, {r.needsCheck.length} to check
            </li>
          ))}
          <li>No hiring manager: {unassignedStuck.length} stuck (shown in your Please check list)</li>
        </ul>

        <div className="download">
          <button type="button" className="primary" onClick={downloadAll} disabled={downloadState === 'working'}>
            Download all
          </button>
          <p className="hint" aria-live="polite">
            {downloadState === 'idle' &&
              `Saves ${zipFileName(analysis.asOf)}: a report and an email draft for each hiring manager, and your office manager report.`}
            {downloadState === 'working' && 'Preparing the files…'}
            {downloadState === 'done' &&
              `${zipFileName(analysis.asOf)} has been saved to your Downloads folder. Open each email draft, add the hiring manager’s address and send it.`}
            {downloadState === 'failed' && 'The files could not be saved. Please try again.'}
          </p>
        </div>
      </section>

      <section className="panel" aria-labelledby="managers-heading">
        <h2 id="managers-heading">3. Hiring managers</h2>
        {analysis.managerReports.length === 0 ? (
          <p>No hiring manager is named in the file. All rows that need attention are in your Please check list below.</p>
        ) : (
          analysis.managerReports.map((report) => (
            <ManagerSection key={report.manager} report={report} analysis={analysis} />
          ))
        )}
      </section>

      <section className="panel" aria-labelledby="office-heading">
        <h2 id="office-heading">4. Please check ({analysis.needsCheck.length})</h2>
        <p>
          Each of these rows has a data problem, such as a missing value, a date that cannot be read or a status that
          is not recognised. Please correct them in Discovered. Stuck rows also stay on their hiring manager&rsquo;s
          list. Rows with no hiring manager appear only here, so please follow them up or pass them on.
        </p>
        {analysis.needsCheck.length === 0 ? (
          <p>No rows need checking this week.</p>
        ) : (
          <PleaseCheckTable rows={analysis.needsCheck} />
        )}
      </section>
    </>
  );
}

function ManagerSection({ report, analysis }: { report: ManagerReport; analysis: Analysis }) {
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const text = useMemo(() => renderEmailText(report, analysis), [report, analysis]);
  const headingId = useId();
  const textId = useId();
  const subject = `Candidates needing attention — ${report.manager.trim()} — week of ${longDate(analysis.asOf)}`;

  async function onCopy() {
    setCopyState((await copyText(text)) ? 'copied' : 'failed');
  }

  return (
    <article className="manager" aria-labelledby={headingId}>
      <h3 id={headingId}>{report.manager}</h3>
      <p>
        {report.stuck.length} stuck, {report.needsCheck.length} to check.
      </p>

      {report.stuck.length > 0 && <StuckTable rows={report.stuck} />}
      {report.needsCheck.length > 0 && <CheckTable rows={report.needsCheck} />}
      {report.stuck.length === 0 && report.needsCheck.length === 0 && (
        <p>No candidates need attention this week. The report and email draft say so.</p>
      )}

      <h4>Email text</h4>
      <p className="hint">Subject: {subject}</p>
      <textarea id={textId} className="email-text" readOnly value={text} rows={10} aria-label={`Email text for ${report.manager}`} />
      <div className="copy">
        <button type="button" onClick={onCopy}>
          Copy email text
        </button>
        <span className="hint" aria-live="polite">
          {copyState === 'copied' && 'The email text has been copied.'}
          {copyState === 'failed' && 'The text could not be copied automatically. Please select it and copy it by hand.'}
        </span>
      </div>
    </article>
  );
}

function Issues({ app }: { app: Application }) {
  if (app.issues.length === 0) return <>—</>;
  if (app.issues.length === 1) return <>{app.issues[0]!.message}</>;
  return (
    <ul className="issues">
      {app.issues.map((i) => (
        <li key={i.code}>{i.message}</li>
      ))}
    </ul>
  );
}

function Candidate({ app }: { app: Application }) {
  return (
    <>
      {show(app.candidateName)}
      {app.email.trim() !== '' && (
        <>
          <br />
          <span className="contact">{app.email.trim()}</span>
        </>
      )}
    </>
  );
}

function StuckTable({ rows }: { rows: Application[] }) {
  return (
    <div className="table-wrap">
      <table className="data">
        <caption>Stuck candidates, longest wait first</caption>
        <thead>
          <tr>
            <th scope="col">Candidate (contact)</th>
            <th scope="col">Job</th>
            <th scope="col">Status</th>
            <th scope="col">Days in status</th>
            <th scope="col">Reason</th>
            <th scope="col">Suggested next action</th>
            <th scope="col">Data problem noted</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((a) => (
            <tr key={a.rowNumber}>
              <td><Candidate app={a} /></td>
              <td>{show(a.jobTitle)}</td>
              <td>{show(a.status ?? a.statusText)}</td>
              <td>{formatDays(a.daysInStatus)}</td>
              <td>{a.reason}</td>
              <td>{a.nextAction}</td>
              <td><Issues app={a} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function CheckTable({ rows }: { rows: Application[] }) {
  return (
    <div className="table-wrap">
      <table className="data">
        <caption>Candidates to check (not stuck)</caption>
        <thead>
          <tr>
            <th scope="col">Candidate (contact)</th>
            <th scope="col">Job</th>
            <th scope="col">Status</th>
            <th scope="col">Status date</th>
            <th scope="col">What to check</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((a) => (
            <tr key={a.rowNumber}>
              <td><Candidate app={a} /></td>
              <td>{show(a.jobTitle)}</td>
              <td>{show(a.status ?? a.statusText)}</td>
              <td>{show(a.statusDateText)}</td>
              <td><Issues app={a} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The hiring manager, or why none is shown. A misaligned row's manager is not known. */
function managerText(app: Application): string {
  if (app.issues.some((i) => i.code === 'misaligned_row')) return '—';
  return app.hiringManager.trim() === '' ? 'No hiring manager' : app.hiringManager;
}

function PleaseCheckTable({ rows }: { rows: Application[] }) {
  return (
    <div className="table-wrap">
      <table className="data">
        <caption>Rows to check, in file order</caption>
        <thead>
          <tr>
            <th scope="col" className="num">Row</th>
            <th scope="col">Candidate (contact)</th>
            <th scope="col">Job</th>
            <th scope="col">Hiring manager</th>
            <th scope="col">Status</th>
            <th scope="col">Status date</th>
            <th scope="col">What to check</th>
            <th scope="col">If stuck: reason, days and next action</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((a) => (
            <tr key={a.rowNumber}>
              <td className="num">{a.rowNumber}</td>
              <td><Candidate app={a} /></td>
              <td>{show(a.jobTitle)}</td>
              <td>{managerText(a)}</td>
              <td>{show(a.status ?? a.statusText)}</td>
              <td>{show(a.statusDateText)}</td>
              <td><Issues app={a} /></td>
              <td>
                {a.outcome === 'stuck' ? (
                  <>
                    {a.reason}
                    <br />
                    {formatDays(a.daysInStatus)} in status
                    <br />
                    <em>{a.nextAction}</em>
                  </>
                ) : (
                  'Not stuck'
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

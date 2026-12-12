// The files in the "Download all" folder, and the zip that holds them.

import JSZip from 'jszip';
import { renderEmailDraft, renderManagerReportHtml, renderOfficeManagerReportHtml } from './render';
import type { Analysis, OutputFile } from './types';

const OFFICE_MANAGER_FILE = 'Office manager';
const RESERVED_WINDOWS_NAMES = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;

/** Removes characters that Windows does not allow in file names. */
export function safeFileName(name: string): string {
  let clean = name
    .replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '');
  if (clean === '') clean = 'Hiring manager';
  if (RESERVED_WINDOWS_NAMES.test(clean)) clean = `${clean} (hiring manager)`;
  return clean;
}

/**
 * Every file in the "Download all" folder: for each hiring manager,
 * "<Manager>.html" and "<Manager>.eml", plus "Office manager.html".
 * Characters that are not allowed in Windows file names are removed.
 */
export function buildOutputFiles(analysis: Analysis): OutputFile[] {
  // Windows file names ignore capitalisation, so two names that differ only
  // in capitalisation would overwrite each other. Add a number when needed.
  const used = new Set<string>([OFFICE_MANAGER_FILE.toLowerCase()]);
  const files: OutputFile[] = [];
  for (const report of analysis.managerReports) {
    const base = safeFileName(report.manager);
    let name = base;
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base} (${n})`;
    used.add(name.toLowerCase());
    files.push({ name: `${name}.html`, content: renderManagerReportHtml(report, analysis), mimeType: 'text/html;charset=utf-8' });
    files.push({ name: `${name}.eml`, content: renderEmailDraft(report, analysis), mimeType: 'message/rfc822' });
  }
  files.push({
    name: `${OFFICE_MANAGER_FILE}.html`,
    content: renderOfficeManagerReportHtml(analysis),
    mimeType: 'text/html;charset=utf-8',
  });
  return files;
}

/** Packs the files into one zip archive. */
export async function buildZip(files: OutputFile[]): Promise<Uint8Array> {
  const zip = new JSZip();
  for (const file of files) zip.file(file.name, file.content);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 6 } });
}

/** Name of the downloaded archive, for example "stuck-candidates-2026-11-30.zip". */
export function zipFileName(asOf: string): string {
  return `stuck-candidates-${asOf}.zip`;
}

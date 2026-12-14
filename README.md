# Weekly hiring pipeline review

This tool reads the weekly applicant export from Discovered and lists, for each hiring manager, the candidates who are stuck. It prepares a report and an email draft for each hiring manager, and a report for the office manager listing the rows that need checking.

The tool is a single web page. It runs in the web browser on your own computer. Nothing is installed, and the data never leaves the computer.

## Part 1: For the office manager

### Opening the tool

Save the file `index.html` that you received to a folder on your computer, for example your Documents folder. Double-click it. It opens in your web browser (Edge or Chrome). You do not need an internet connection.

### Each Monday

1. Export the applicants from Discovered as an Excel file (`.xlsx` or `.xls`) or a CSV file (`.csv`).
2. Open the tool and click **Choose file**. Select the exported file.
3. Check the **As-of date**. It shows today's date. Change it only to repeat an earlier week's review.
4. Read the summary and any warnings.
5. Click **Download all**. A compressed folder named, for example, `stuck-candidates-2026-11-30.zip` is saved to your Downloads folder.
6. Open the folder. For each hiring manager, open the email draft (`.eml`), add the hiring manager's email address, and send it. Alternatively, use the **Copy email text** button on the screen and paste the text into a new email.
7. Open `Office manager.html` and follow up the rows in the Please check list.

### What each file means

| File | What it contains |
|---|---|
| `<Hiring manager>.html` | The hiring manager's stuck candidates, with the reason, the number of days in the current status and a suggested next action, followed by any candidates whose records need checking. |
| `<Hiring manager>.eml` | The same content as an unsent email. It opens in Outlook or Apple Mail. The To line is empty; please add the hiring manager's address. |
| `Office manager.html` | Warnings about the file, the row count, the Please check list, and the lists of identical duplicate rows and superseded rows. |

A hiring manager whose candidates need no action still receives a report and an email draft that say so, so that they know the check took place.

### What the row count means

Every row in the file is counted exactly once, and the counts add up to the number of rows in the file.

| Outcome | Meaning |
|---|---|
| Stuck | The candidate meets one of the rules below. |
| Please check (not stuck) | The candidate is not stuck, but the record has a data problem. |
| Not yet stuck | Active, with no data problems, and not waiting long enough to be stuck. |
| Closed | Rejected, Hired or Withdrawn. No action is needed, so these rows are not checked. |
| Identical duplicate | Repeats an earlier row, so the candidate is counted once. Rows are compared by meaning: dates as dates (2026-11-12 and 11/12/2026 are the same), scores as numbers (85 and 85.0 are the same) and statuses as recognised statuses. |
| Superseded by a later row | An older row for the same application; a later row replaced it. These rows are not listed for any hiring manager and are not checked. |

#### Several rows for the same application

Several rows with the same email address, job title and candidate name are treated as the history of one application. Different people who share an email address, such as a placeholder like noemail@company.com, are separate applications. The row with the latest status date is the application's current state and is assessed as normal; the older rows are counted as superseded. The office manager report lists each superseded row and the row that replaced it. If any of these rows has a status date that is missing, cannot be read or is after the as-of date, or if the latest date appears on more than one row, the tool cannot tell which row is current, so each row is assessed on its own and listed under Please check.

### When a candidate is stuck

| Status | Stuck when |
|---|---|
| Assessment Completed, Interview Requested | Always, however long ago the status was set. |
| New candidate, Send Assessment, Interview Scheduled, Offer Sent | 8 or more calendar days in the status. Exactly 7 days is not stuck. |
| Rejected, Hired, Withdrawn | Never. |
| Any other or blank status | Cannot be judged, so the row goes to Please check. |

Days are counted from the Status Date to the **As-of date**.

### What Please check means

A row is listed under Please check when any of the following applies. The row is still assessed as normal, so a stuck candidate with a data problem stays on the hiring manager's list as well.

- The name, email, job title, hiring manager or status date is missing.
- The status date cannot be read or is after the as-of date.
- The status is not recognised.
- The assessment score is missing at a stage where one is expected (Assessment Completed or later).
- The same name, email and job title appear on another row with different details, and the tool cannot tell which row is current.
- The row has more values than there are column headings, and the tool cannot tell which value belongs in which column (see below).

Rows with no hiring manager appear only in your Please check list, so please follow them up or pass them on.

#### Rows with more values than column headings

A value that contains a comma but is not in quotation marks, such as the name `Lopez, Rosa`, splits into two values in a CSV file. The tool joins neighbouring values back together when exactly one way of doing so puts a valid email address, a recognised status and a readable status date in their columns. The row is then assessed as normal and named in the repaired-rows warning. If no single way works, the row is listed under Please check with all of its values. It is not assessed as stuck and is not listed for any hiring manager.

#### Column headings

The columns may be in any order. Status, Status Date, Hiring Manager and Candidate Name are required: if one of them is missing, the tool shows a message naming it and the headings it found, and produces no files. Email, Job Title and Assessment Score are optional: if one of them is missing, its value is treated as blank on every row, and the tool warns.

Headings with other names are recognised by their meaning, without notice. For example, "Last Status Change" or "Status Updated" is read as Status Date, "Current Status" or "Pipeline Stage" as Status, "Manager" or "Hiring Mgr" as Hiring Manager, "Applicant" or "Full Name" as Candidate Name, "E-mail Address" as Email, "Position" as Job Title and "Test Score" as Assessment Score. "First Name" and "Last Name" (or "Given Name" and "Surname") are joined into the candidate name. A heading that does not mention status or stage, such as "Last Updated", is not read as Status Date, because it may record a different change. A heading that matches the standard name exactly is always used first. If two other headings could both be the same column, the tool does not guess: for a required column it shows a message naming them, and for an optional column it treats the value as blank and warns.

#### Lines that are ignored

Some lines are not candidate data and are ignored without notice: title or note lines above the line of column headings (the first line with a status heading and at least one other recognised heading), a repeated line of column headings (for example where two exports were pasted together), and a title or totals line such as `Total: 47 candidates` (a line with no email, status or status date and at most one other value). These lines are not counted.

Statuses are matched ignoring capitalisation, spacing and punctuation. A status that differs by no more than two characters from exactly one active status is read as that status; for example, "Assessment Complete" is read as Assessment Completed. The closed statuses (Rejected, Hired and Withdrawn) must match exactly, so that a typing error can never close an application; for example, "Fired" is not read as Hired. A status that is not recognised, such as "Interview Invited" or "Fired", is listed under Please check.

### Assumptions (to be reviewed with the customer)

1. The export contains every active application, not only last week's applicants.
2. Status Date is the date the candidate entered their current status.
3. Assessment Completed and Interview Requested are flagged at any age.
4. A date that can be read two ways is read month first (US); for example, 11/12/2026 is 12 November 2026. A date that is valid only when read day first, such as 25/11/2026, is read day first (25 November 2026). A two-digit year is read as 20xx, so 11/02/26 is 2 November 2026. Each date is read on its own. Dates stored as Excel dates are never ambiguous. In an Excel file, a plain number in the Status Date column that is a plausible Excel date, such as 46336, is read as that date (10 November 2026).
5. The email address and name together identify a candidate. The same email with a different job, or with a different name, is a separate application. Several rows with the same email, job and name are the history of one application, and the row with the latest status date is its current state.
6. Rows without a hiring manager go to the office manager.
7. The status describes the last step recorded, not necessarily what happened. The wording reports what the export shows.
8. Status, Status Date, Hiring Manager and Candidate Name are required columns; without one of them the file is not processed. If Email, Job Title or Assessment Score is missing, its value is treated as blank on every row, and the tool says so.

### Warnings

| Warning | What to do |
|---|---|
| The file has a header row but no applicant rows. | Export the applicants again. |
| Some optional columns (Email, Job Title, Assessment Score) are missing. | Check the export settings in Discovered. Missing values are treated as blank. |
| Two headings could each be the same optional column. | Check the export settings in Discovered. The tool does not guess, so the value is treated as blank. |
| The file has columns the tool does not use. | No action is needed. They do not affect the results. |
| The newest status date is more than 7 days old. | Check that the file is this week's export and that the as-of date is correct. |
| No status date is more than 7 days old. | The export may contain only recent applicants. Candidates who have waited longer may be missing. |
| Some rows contained a quote mark that did not follow the CSV format, or had more values than there are column headings. | The tool read the quote marks as ordinary text, or joined neighbouring values, so that no rows were lost. The warning names the rows; please check their values in Discovered. |

If the file is empty, is not a CSV or Excel file, or a required column is missing or cannot be told apart from another heading, the tool shows a message and produces no files.

## Part 2: For developers and reviewers

Requirements: Node.js 22 or later.

```
npm install        # install dependencies
npm test           # run the tests (Vitest)
npm run typecheck  # check types
npm run build      # build the tool
```

The build produces one self-contained file, `dist/index.html`, with every script and style inlined. Copy that file to the office manager's computer; it works when opened from disk and makes no network requests.

The agreed business rules are in `docs/definition-of-done.md`.

### Project layout

| Path | Purpose |
|---|---|
| `src/core/index.ts` | Public interface used by the screen and the tests. |
| `src/core/types.ts` | Shared types and constants (statuses, columns, outcomes). |
| `src/core/wording.ts` | Agreed reason and next-action wording. |
| `src/core/read.ts` | Reading CSV (own RFC 4180 parser, which repairs stray quote marks) and Excel (SheetJS) into a table of text. |
| `src/core/dates.ts` | Reading Status Date cells and counting calendar days in UTC. |
| `src/core/headings.ts` | Recognising column headings, exactly or by their meaning. |
| `src/core/rules.ts` | Column matching, status matching, duplicates, rows for the same application, data problems, stuck rules, manager grouping and warnings. |
| `src/core/render.ts` | Manager report, office manager report, email text and `.eml` drafts. |
| `src/core/download.ts` | Output file names and the zip archive (JSZip). |
| `src/core/errors.ts`, `src/core/text.ts` | The `ExportError` class and small text helpers (including HTML escaping). |
| `src/ui/App.tsx`, `src/ui/App.css` | The screen (React). |
| `tests/` | Automated tests and fixtures. |
| `data/` | The sample export supplied with the exercise. |

# Definition of done

*Status: agreed on 12 December 2026, before any code was written.*

## Terms used in this document

| Term | Meaning |
|---|---|
| **The tool** | The file `index.html` that we are building. The office manager opens it in a web browser (Edge or Chrome) from her own computer. It is not a website: nothing is installed, and the data never leaves the computer. |
| **The export** | The spreadsheet the office manager downloads from Discovered each week (Excel or CSV). |
| **Manager report** | An HTML file the tool produces for one hiring manager, for example `Dana Wu.html`. |
| **Email draft** | An `.eml` file the tool produces for one hiring manager, for example `Dana Wu.eml`. It opens in Outlook or Apple Mail as an unsent message. |
| **Office manager report** | An HTML file the tool produces for the office manager, `Office manager.html`. It contains the Please check list and the row count. |

## Example of a Monday run

1. The office manager exports the data from Discovered and saves it as `applicants-2026-11-30.xlsx`.
2. She double-clicks `index.html` in the tool's folder, and it opens in her web browser.
3. She clicks **Choose file**, selects `applicants-2026-11-30.xlsx`, and confirms the as-of date (30 November 2026).
4. The tool shows a summary and each hiring manager's email text, with a **Copy** button for each.
5. She clicks **Download all** and receives one compressed folder containing `Dana Wu.html`, `Dana Wu.eml`, `Mike Torres.html`, `Mike Torres.eml` and `Office manager.html`.
6. She opens each email draft, adds the hiring manager's address, and sends it.

## Definition of done

The tool is done when the office manager can do the following:
1. Open the tool in a web browser, with nothing to install.
2. Select the weekly export in the tool.
3. Within a few minutes, have an email draft and a manager report for each hiring manager, ready to send. Each lists every stuck candidate with the reason, the number of days in the current status and a suggested next action.

No row may be lost:
- Every row in the file must be accounted for as one of the following: stuck, Please check, not yet stuck, closed, duplicate, or superseded by a later row for the same application.
- The counts must add up to the number of candidate rows in the file. Lines that are not candidate data are ignored and not counted (see "Lines that are not candidate data").
- A data problem must never remove a candidate from a manager's list. It also adds the row to the office manager's Please check list.

Robustness:
- The tool must handle missing values, mixed date formats, duplicate rows, columns in a different order, extra columns, an empty file and a file of more than 10,000 rows.
- It must not fail or silently drop data in any of these cases.
- A malformed CSV, such as one with a stray quote mark inside or at the start of a value, is repaired so that no rows are swallowed, and every repaired row is named in a warning.
- A row with more values than there are column headers (for example a name with an unquoted comma, `Lopez, Rosa`) is repaired by merging neighbouring values when exactly one merge makes the email, status and status date line up; it is then named in the repaired-rows warning. Extra blank values at the end of a row are not a problem. If no single merge works, the row goes to Please check as having values in the wrong columns: it is not judged by the stuck rules and never creates a hiring manager.
- In an Excel file, a plain number in the Status Date column that is a plausible Excel date (for example `46336`, which is 10 November 2026) is read as that date.

## Lines that are not candidate data

(Decided after the robustness challenge.) These lines are ignored without notice: they are not counted, not listed and not sent to Please check.
- **Lines above the header.** The header is the first line that contains a heading recognised as Status and at least one other recognised heading (see "Column headings"); any title or note lines above it are ignored.
- **A repeated header** in the middle of the file, for example where two exports were pasted together: a line whose values are the column headings.
- **A title, note or totals line**, for example `Total: 47 candidates`: a line with no email, no status and no status date, and at most one other value.
- It must work for any export with these columns, not only the sample file.

## Column headings

(Decided after the robustness challenge.) Exports may name the columns differently, for example "Last Status Change" instead of "Status Date". The tool recognises a heading by its meaning, without notice.

**Required columns.** Status, Status Date, Hiring Manager and Candidate Name are required. If no heading matches one of them, the file is not processed: the tool shows a clear message naming each missing column and the headings it found. Email, Job Title and Assessment Score are optional: if no heading matches one of them, its value is treated as blank on every row, and the tool warns.

**How a heading is matched.** Headings are compared ignoring capitalisation, spacing and punctuation.
1. A heading equal to the standard name (for example "Status Date") is an exact match.
2. Otherwise the heading is read by its words. The first rule that applies decides:

| Step | The heading contains | Read as | Examples |
|---|---|---|---|
| 1 | "email" or "mail" (and not "manager", "mgr" or "recruiter", in which case it is not used) | Email | Email Address, E-mail, Candidate Email |
| 2 | id, number, no, phone, mobile, address, location, city, country, source, note(s), comment(s), link or url | not used | Candidate ID, Phone Number, Status Notes |
| 3 | "status" or "stage" together with a date word: date, changed, change, updated, update, since, modified, time, entered | Status Date | Last Status Change, Status Updated, Date of Status, Stage Date |
| 4 | "date" | not used | Applied Date |
| 5 | "status" or "stage" | Status | Current Status, Application Status, Pipeline Stage |
| 6 | "manager" or "mgr", or "hiring lead" | Hiring Manager | Manager, Hiring Mgr, Manager Name |
| 7 | "score", "result", "grade", "rating" or "points" | Assessment Score | Score, Test Score, Assessment Result |
| 8 | "job", "position", "role", "vacancy", "opening" or "requisition" | Job Title | Job, Position, Role Applied For |
| 9 | "name", "candidate" or "applicant" | Candidate Name | Name, Full Name, Applicant |

3. A heading that fits none of these is an unused column: its values are kept and the existing warning names it.
4. Headings that do not mention status or stage, such as "Last Updated", are **not** read as Status Date, because they may record a different change.
5. **First and last name.** Two headings such as "First Name" and "Last Name" (or "Given Name" and "Surname" / "Family Name") are combined into Candidate Name, first name first.

**Two headings for one column.** An exact match always wins. If no heading is exact and two or more headings match the same column by meaning, a required column stops the file with a message naming those headings; an optional column is treated as blank, with a warning naming the headings.

**Finding the header line.** The header is the first line that contains a heading recognised as Status and at least one other recognised heading. This prevents a title line such as "Application status report" from being read as the header.

## What "stuck" means

| Status | Stuck when |
|---|---|
| Assessment Completed | Always (the customer: "finished the assessment but nobody called") |
| Interview Requested | Always (the customer: "invited to interview but never booked") |
| New candidate, Send Assessment, Interview Scheduled, Offer Sent | 8 or more calendar days in the status (the customer: "more than a week"). Exactly 7 days is not stuck. |
| Rejected, Hired, Withdrawn | Never. These applications are closed. |
| Any other or blank status | Cannot be judged, so the row goes to Please check |

Days are counted from the Status Date to the date shown in the tool. That date defaults to today and can be changed.

**Status spelling** (decided after the review): statuses are matched ignoring capitalisation, spacing and punctuation. A status within two characters of exactly one **active** status is read as that status, silently; for example "Assessment Complete" is read as Assessment Completed. The closed statuses (Rejected, Hired, Withdrawn) must match exactly, apart from capitalisation, spacing and punctuation, so that a typo can never silently close an application: "Fired" is not read as Hired. A status not close to any active status, such as "Interview Invited", is not recognised and goes to Please check.

## Several rows for the same application

(Decided after the review; refined after the robustness challenge.) Rows with the same email, job title **and candidate name**, other than identical duplicates, describe the same application. Different people who share an email, such as a placeholder like `noemail@company.com`, are separate applications and are each judged on their own. Closed rows are included in this comparison.
- **One row has the latest status date:** that row is the application's current state and is judged by the normal rules. If it is Rejected, Hired or Withdrawn, the application is closed. The older rows are counted as **superseded**: they are not listed for any manager and are not checked for data problems.
- **The latest status date is missing, unreadable or shared by two rows:** the tool cannot tell which row is current. Each row is judged on its own, and the rows go to Please check as conflicting.

## Please check

A row is evaluated as normal. It is **also** sent to the office manager's Please check list when any of the following applies:
- The name, email, job title, hiring manager or status date is missing.
- The status date cannot be read or is in the future.
- The status is not recognised.
- The assessment score is missing at a stage where one is expected (Assessment Completed or later).
- The same email, job and name appear on another row with different details, and the tool cannot tell which row is current (see above).
- The row has values in the wrong columns and could not be repaired.

**Identical duplicates** (refined after the robustness challenge): rows are compared by meaning, not by how they are written. Dates are compared as dates, scores as numbers and statuses as recognised statuses, so `2026-11-12` and `11/12/2026`, or `85` and `85.0`, make an identical duplicate. Other values are compared ignoring capitalisation and spacing.

Closed and superseded rows are not checked for data problems, because no action is needed on them.

**Accepted date formats** (revised after the review): the tool reads every common date form, for example `2026-11-10`, `2026/11/10`, `12 Nov 2026`, `12th November 2026`, `Nov 12, 2026`, `11/12/2026`, `11-12-2026`, `11.12.2026` and `11/02/26`, with or without a time after it.
- A date that can be read two ways, such as `11/12/2026`, is read month first (12 November). Each date is read on its own.
- A date that is valid only day first, such as `25/11/2026`, is read day first (25 November).
- A two-digit year is read as 20xx (`26` is 2026).
- Anything else is treated as unreadable and goes to Please check.

## Output

**Office manager report**
- Every Please check row, including rows with no hiring manager.
- Warnings about the file.
- The row count.
- The number of stuck candidates for each hiring manager, the list of identical duplicate rows (added after the first build), and the list of superseded rows with the row that replaced each one (added after the review).

**Hiring managers**
- One manager report per hiring manager, listing their stuck candidates and their Please check candidates. The longest wait is listed first. The reason uses the agreed wording exactly; unknown days are shown as "days unknown" in the days column.
- One email draft (`.eml`) per hiring manager. It opens as an unsent message in Outlook and Apple Mail.
- The email text is also shown in the tool with a Copy button.
- All files are saved together with one Download all button.

## Assumptions (to be reviewed with the customer)

1. **The export contains every active application**, not only last week's applicants. If it does not, the tool cannot see candidates who have dropped out of the file. The tool warns when no status date is more than 7 days old.
2. **Status Date is the date the candidate entered their current status.**
3. **Assessment Completed and Interview Requested are flagged at any age.** This follows the customer's wording, which gives no waiting period.
4. **A date that can be read two ways is month first (US).** A date valid only day first is read day first. Excel dates are read as stored values and are never ambiguous.
5. **Email and name together identify a candidate.** The same email with a different job, or with a different name, is a separate application. Several rows with the same email, job and name are the history of one application, and the row with the latest status date is its current state.
6. **Rows without a hiring manager go to the office manager.**
7. **The status describes the last recorded step, not what actually happened.** The wording reports what the export shows: for example, "status not moved on" rather than "nobody called".
8. **Status, Status Date, Hiring Manager and Candidate Name are required columns** (revised after the robustness challenge). Without one of them the file is not processed. If Email, Job Title or Assessment Score is missing, its value is treated as blank on every row, and the tool says so.
9. **A hiring manager whose candidates need no action still receives a manager report and an email draft stating this**, so that they know the check took place.

## Questions for the customer

1. Can the weekly export include all active applications instead of last week's applicants?
2. What is the expected turnaround for each stage? For example, how soon after an assessment is completed should someone call?
3. Is there an interview date or a last-contact date that could be added to the export?
4. Who should own candidates with no hiring manager? In the sample, every Electrician row has none.
5. What are the hiring managers' email addresses, so the drafts can be addressed?
6. Does "Send Assessment" mean the assessment has been sent, or that it still needs to be sent?

## Acceptance check on the sample file (as of 30 November 2026)

| Outcome | Rows |
|---|---|
| Stuck, on Dana Wu's list | 14 |
| Stuck, on Mike Torres's list | 6 |
| Stuck, no hiring manager (office manager report) | 6 |
| Please check only, not stuck | 6 |
| Not yet stuck | 8 |
| Closed (Rejected) | 4 |
| Identical duplicate | 1 |
| Superseded by a later row (rows 6 and 25) | 2 |
| **Total** | **47** |

The office manager's Please check list contains 17 rows. Rosa Lopez (Plumber, rows 6 and 48) and Tara Reyes (HVAC, rows 24 and 25) are resolved by their latest rows, which are both "New candidate" and not yet stuck.

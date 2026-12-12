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
3. She clicks **Choose file**, selects `applicants-2026-11-30.xlsx`, and confirms the date to count to (30 November 2026).
4. The tool shows a summary and each hiring manager's email text, with a **Copy** button for each.
5. She clicks **Download all** and receives one compressed folder containing `Dana Wu.html`, `Dana Wu.eml`, `Mike Torres.html`, `Mike Torres.eml` and `Office manager.html`.
6. She opens each email draft, adds the hiring manager's address, and sends it.

## Definition of done

The tool is done when the office manager can do the following:
1. Open the tool in a web browser, with nothing to install.
2. Select the weekly export in the tool.
3. Within a few minutes, have an email draft and a manager report for each hiring manager, ready to send. Each lists every stuck candidate with the reason, the number of days in the current status and a suggested next action.

No row may be lost:
- Every row in the file must be accounted for as one of the following: stuck, Please check, not yet stuck, closed, or duplicate.
- The counts must add up to the number of rows in the file.
- A data problem must never remove a candidate from a manager's list. It also adds the row to the office manager's Please check list.

Robustness:
- The tool must handle missing values, mixed date formats, duplicate rows, columns in a different order, extra columns, an empty file and a file of more than 10,000 rows.
- It must not fail or silently drop data in any of these cases.
- It must work for any export with these columns, not only the sample file.

## What "stuck" means

| Status | Stuck when |
|---|---|
| Assessment Completed | Always (the customer: "finished the assessment but nobody called") |
| Interview Requested | Always (the customer: "invited to interview but never booked") |
| New candidate, Send Assessment, Interview Scheduled, Offer Sent | 8 or more calendar days in the status (the customer: "more than a week"). Exactly 7 days is not stuck. |
| Rejected, Hired, Withdrawn | Never. These applications are closed. |
| Any other or blank status | Cannot be judged, so the row goes to Please check |

Days are counted from the Status Date to the date shown in the tool. That date defaults to today and can be changed.

## Please check

A row is evaluated as normal. It is **also** sent to the office manager's Please check list when any of the following applies:
- The name, email, job title, hiring manager or status date is missing.
- The status date cannot be read, is in the future, or is valid only in day/month order (for example 25/11/2026).
- The status is not recognised.
- The assessment score is missing at a stage where one is expected (Assessment Completed or later).
- The same email and job appear on another row with different details.

Closed applications are not checked for data problems, because no action is needed on them.

**Accepted date formats** (decided after the first build, for robustness): any date that can be read only one way is accepted. This includes `2026-11-10`, `2026/11/10`, `12 Nov 2026`, `12th November 2026`, `Nov 12, 2026` and `11/12/2026` (read month first), with or without a time after it. Anything else is treated as unreadable and goes to Please check.

## Output

**Office manager report**
- Every Please check row, including rows with no hiring manager.
- Warnings about the file.
- The row count.
- The number of stuck candidates for each hiring manager, and the list of identical duplicate rows (added after the first build).

**Hiring managers**
- One manager report per hiring manager, listing their stuck candidates and their Please check candidates. The longest wait is listed first. The reason uses the agreed wording exactly; unknown days are shown as "days unknown" in the days column.
- One email draft (`.eml`) per hiring manager. It opens as an unsent message in Outlook and Apple Mail.
- The email text is also shown in the tool with a Copy button.
- All files are saved together with one Download all button.

## Assumptions (to be reviewed with the customer)

1. **The export contains every active application**, not only last week's applicants. If it does not, the tool cannot see candidates who have dropped out of the file. The tool warns when no status date is more than 7 days old.
2. **Status Date is the date the candidate entered their current status.**
3. **Assessment Completed and Interview Requested are flagged at any age.** This follows the customer's wording, which gives no waiting period.
4. **Slashed dates are written month first (US).** Excel dates are read as stored values and are never ambiguous.
5. **Email identifies a candidate.** The same email with a different job is a separate application.
6. **Rows without a hiring manager go to the office manager.**
7. **The status describes the last recorded step, not what actually happened.** The wording reports what the export shows: for example, "status not moved on" rather than "nobody called".
8. **Only the Status column is essential.** If any other column is missing, its value is treated as blank on every row, and the tool says so.
9. **A hiring manager whose candidates need no action still receives a manager report and an email draft stating this**, so that they know the check took place.

## Questions for the customer

1. Can the weekly export include all active applications instead of last week's applicants?
2. What is the expected turnaround for each stage? For example, how soon after an assessment is completed should someone call?
3. Is there an interview date or a last-contact date that could be added to the export?
4. Who should own candidates with no hiring manager? In the sample, every Electrician row has none.
5. What are the hiring managers' email addresses, so the drafts can be addressed?
6. Does "Send Assessment" mean the assessment has been sent, or that it still needs to be sent?

## Acceptance check on the sample file (counted to 30 November 2026)

| Outcome | Rows |
|---|---|
| Stuck, on Dana Wu's list | 14 |
| Stuck, on Mike Torres's list | 7 |
| Stuck, no hiring manager (office manager report) | 6 |
| Please check only, not stuck | 9 |
| Not yet stuck | 6 |
| Closed (Rejected) | 4 |
| Identical duplicate | 1 |
| **Total** | **47** |

The office manager's Please check list contains 21 rows.

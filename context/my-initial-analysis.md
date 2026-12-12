# Initial problem analysis

> Context for the coding agent: These are my initial scoping notes, reorganized with AI assistance for clarity. They capture preliminary thinking, not finalized business rules. I want to validate the assumptions and agree on a definition of done before implementation.

## 1. My understanding of the customer request

Discovered allows its customers to export information about candidates who have applied for jobs. One customer, a 60-person home services company, currently follows this process every Monday:

1. Export last week's applicants from Discovered into a spreadsheet.
2. Manually identify candidates who are stuck in the hiring process.
3. Group those candidates by hiring manager.
4. Email each hiring manager their respective list.

This takes the office manager approximately two hours every week. The customer wants to eliminate the repetitive manual work involved in identifying candidates and preparing these lists.

The customer specifically describes three situations that need attention:

- A candidate has completed an assessment but has not been contacted.
- A candidate has been invited to interview but has not booked an interview.
- A candidate has remained in the same status for more than a week.

## 2. Understanding the available data

The fields relevant to my initial analysis are:

- Job title
- Hiring manager
- Candidate status
- Status date
- Assessment score

My current assumption is that the status date represents when the application entered its current status. This needs to be treated as an assumption rather than a confirmed property of the export.

One concern is the meaning of “last week's applicants.” It is unclear whether the export is filtered by application date, status change date, or another criterion. If it only includes recent applicants, candidates who have been stuck for multiple weeks might not appear in the export at all. A tool could correctly process every supplied row and still miss candidates who need attention.

I want to establish what the tool can reliably determine from the supplied data and what would require additional information from Discovered.

## 3. Initial thinking about the definition of “stuck”

I started by looking at the different hiring stages in the sample. My working hypothesis is that the appropriate action and waiting period may depend on the candidate's current status.

The following are preliminary ideas to evaluate, not rules to implement yet.

| Status | Initial thinking | Possible next action |
| --- | --- | --- |
| New Candidate | A new application requires review. My initial thought was to include it in the list, although I still need to decide whether it should be flagged immediately or only after a reasonable waiting period. | Review the application and determine whether to send an assessment or reject it. |
| Send Assessment | Allow the candidate time to complete the assessment. I initially considered five days as a possible threshold, but this is not a confirmed customer policy. | Follow up, ask whether an extension is needed, or review whether the application should remain open. |
| Assessment Completed | This is one of the customer's explicit problem cases. I have not yet decided how long to wait before flagging it. | Review the assessment and contact the candidate as appropriate. |
| Interview Requested | If the candidate has not booked an interview within a reasonable period (possibly two or three days), a follow-up may be useful. | Remind the candidate to schedule an interview. |
| Interview Scheduled | If an interview is scheduled for a future date, inactivity may be expected. If the interview has already occurred, the hiring team may need to review its outcome. However, the export does not include the scheduled interview date. | Verify the interview date or outcome and determine the next step, if needed. |
| Rejected | My initial view is that no routine follow-up is required. | None. |
| Offer Sent | Allow a reasonable response window before following up. The threshold is still undecided. | Follow up on the offer if appropriate. |

I also need to determine how these stage-specific ideas should interact with the customer's general requirement to flag candidates who have remained in one status for more than a week.

## 4. Questions raised during customer discovery

Before building, I identified the following areas that need clarification:

- **Export coverage:** Can the customer export all active applications rather than only last week's applicants, so that older stuck candidates are not missed?
- **Follow-up windows:** Should completed assessments and unbooked interviews be flagged immediately or after a reasonable waiting period? Are there expectations for other stages?
- **Available signals:** How should we interpret a status and its age when the export does not include an interview date or last communication date?
- **Missing hiring managers:** Who should review candidates that cannot be assigned to a hiring manager?

These questions were raised with Fletcher. He asked me to proceed using my own assumptions, document the reasoning behind each, and revisit them during the feedback round. The correspondence is available separately in `customer-correspondence.md`.

## 5. What I want to establish before implementation

From the customer's perspective, I want the tool to remove the manual work of identifying candidates who need attention, grouping them by hiring manager, and preparing lists that are ready to send.

Before writing implementation code, I still need to:

- Finalize a clear and measurable definition of done.
- Define what qualifies as stuck, including the waiting periods, exceptions, and suggested next actions.
- Decide how to handle situations where the available data is insufficient to make a reliable determination.
- Record the assumptions and reasoning behind these decisions so they can be reviewed and revised after feedback.

I would like the coding agent to critically review this initial analysis against the original request and sample export. In particular, identify gaps or unsupported assumptions and help me distinguish what is known from what is inferred. I want to discuss those findings and make the final business-rule decisions before moving on to solution design or implementation.

// The reason and suggested next action shown for each stuck candidate.
// This wording was agreed before implementation. It is kept in this one
// place so that it can be changed after customer feedback. The text reports
// what the export shows, not what did or did not happen.

import type { ActiveStatus } from './types';

/** "1 day", "12 days" or "days unknown". */
export function formatDays(days: number | null): string {
  if (days === null) return 'days unknown';
  return days === 1 ? '1 day' : `${days} days`;
}

export interface StatusWording {
  reason: (days: number | null) => string;
  nextAction: string;
}

export const STATUS_WORDING: Record<ActiveStatus, StatusWording> = {
  'Assessment Completed': {
    reason: () => 'Finished the assessment; status not moved on',
    nextAction: 'Review the result and contact the candidate',
  },
  'Interview Requested': {
    reason: () => 'Invited to interview; no booking recorded',
    nextAction: 'Remind the candidate to book a time',
  },
  'New candidate': {
    reason: (days) => `Application not reviewed for ${formatDays(days)}`,
    nextAction: 'Review the application: send the assessment or reject',
  },
  'Send Assessment': {
    reason: (days) => `At "Send Assessment" for ${formatDays(days)}`,
    nextAction: 'Check the assessment went out, then remind the candidate',
  },
  'Interview Scheduled': {
    reason: (days) => `Interview set ${formatDays(days)} ago; no outcome recorded`,
    nextAction: 'Confirm the interview happened and update the status',
  },
  'Offer Sent': {
    reason: (days) => `Offer out for ${formatDays(days)} with no answer`,
    nextAction: 'Follow up with the candidate on the offer',
  },
};

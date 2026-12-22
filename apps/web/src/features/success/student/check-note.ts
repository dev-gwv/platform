import type { StStudentSubmission } from '@ipc/contracts'

/**
 * What the server writes as the check's note on a send no check looked at
 * (no AI key, the AI out of reach, the day's checks used up). It is a line
 * for a send that waits, and the server keeps it on the row after the coach
 * has passed the send or asked for it again -- where it would be read as the
 * result: "Passed · Your coach will check this one." So the phone leaves it
 * out itself, on rows stored long ago too. While a send waits, the card's own
 * status line already says it.
 */
const COACH_WILL_CHECK = 'Your coach will check this one.'

type Notes = Pick<StStudentSubmission, 'ai_summary' | 'review_note'>

/** What a check found, in its own words; null when no check said anything. */
export const checkSaid = (sub: Pick<Notes, 'ai_summary'> | null | undefined): string | null => {
  const said = sub?.ai_summary?.trim()
  return said && said !== COACH_WILL_CHECK ? said : null
}

/** What to change on a send that was asked for again: the coach's own note first, else what the check found. */
export const whatToChange = (sub: Notes | null | undefined): string | null => sub?.review_note?.trim() || checkSaid(sub)

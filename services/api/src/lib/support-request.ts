import {
  SUPPORT_REQUEST_TOPIC_LABEL,
  SUPPORT_REQUEST_URGENCY_LABEL,
  type SupportRequestTopic,
  type SupportRequestUrgency,
} from '@ipc/contracts'

/**
 * The Book a support call form (0318): its rules, kept apart from the database
 * so they can be tested. The store is ./support-request-store.ts.
 */

/** Forms one person may send in a day: enough for real trouble, never a flood. */
export const FORMS_PER_DAY = 10

/** How long a form waits for its Google Calendar booking to join it. */
export const FORM_JOIN_DAYS = 7

export interface FormAnswers {
  topic: SupportRequestTopic
  urgency: SupportRequestUrgency
  problem: string
  page: string | null
  language: 'en' | 'hi'
}

/** Posted in the support group at once, before any booking. */
export function isUrgent(a: Pick<FormAnswers, 'topic' | 'urgency'>): boolean {
  return a.topic === 'broken' || a.urgency === 'blocking'
}

const oneLine = (s: string, max: number) => {
  const t = s.replace(/\s+/g, ' ').trim()
  return t.length > max ? `${t.slice(0, max - 1)}…` : t
}

/** What they wrote, as the brief and the ticket's context read it. */
export function formText(a: FormAnswers): string {
  return [
    `On the support form: ${SUPPORT_REQUEST_TOPIC_LABEL[a.topic]} · ${SUPPORT_REQUEST_URGENCY_LABEL[a.urgency]}`,
    a.page ? `Where: ${oneLine(a.page, 120)}` : null,
    `Problem: ${oneLine(a.problem, 600)}`,
    a.language === 'hi' ? 'Wants the call in Hindi.' : null,
  ]
    .filter(Boolean)
    .join('\n')
}

/** The support group's post for an urgent form. Fixed words, no AI. */
export function urgentPost(
  who: { name: string; studio: string | null; plan: string | null },
  a: FormAnswers,
  link: string,
): string {
  const head = a.topic === 'broken' ? '🚨 Something is broken' : '⏰ Blocking their work'
  return [
    `${head} -- support form`,
    `${who.name}${who.studio ? ` · ${who.studio}` : ''}${who.plan ? ` (${who.plan})` : ''}`,
    `${SUPPORT_REQUEST_TOPIC_LABEL[a.topic]} · ${SUPPORT_REQUEST_URGENCY_LABEL[a.urgency]}${a.page ? ` · ${oneLine(a.page, 80)}` : ''}`,
    `"${oneLine(a.problem, 300)}"`,
    `Open: ${link}`,
  ].join('\n')
}

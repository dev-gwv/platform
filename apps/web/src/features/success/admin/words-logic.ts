import type { StReminderWords } from '@ipc/contracts'
import {
  assignmentCalled,
  assignmentWords,
  atRiskReminderWords,
  classWords,
  REMINDER_DEFAULTS,
  reminderTemplate,
  reminderTextProblem,
  type ReminderLanguage,
  type ReminderText,
  type ReminderWords,
} from '@ipc/domain'

/**
 * What the reminders say, as the studio edits it (0352): English or Hindi,
 * ours or their own. Pure, so each rule is tested. The server fills the
 * details with the same functions as the preview here.
 */

export const LANGUAGES: { value: ReminderLanguage; label: string }[] = [
  { value: 'en', label: 'English' },
  { value: 'hi', label: 'हिन्दी' },
]

export const MESSAGES: { key: ReminderText; label: string }[] = [
  { key: 'class', label: 'Live class' },
  { key: 'assignment', label: 'Assignment' },
  { key: 'redo', label: 'Send again' },
  { key: 'at_risk', label: 'Missed two' },
]

/** The chips that put a detail in, in the studio's words. */
export const DETAIL_LABELS: Record<string, string> = {
  first_name: 'First name',
  class: 'Class name',
  time: 'Class time',
  zoom_link: 'Zoom link',
  app_link: 'App link',
  assignment: 'Assignment',
  due: 'When it is due',
  send_link: 'Link to send it',
  course: 'Course name',
  recording: 'Recording line',
}

export const asWords = (w: StReminderWords): ReminderWords => w as ReminderWords

/** One message changed. Words that are ours again, or cleared, are not kept as the studio's own. */
export function withText(w: StReminderWords, key: ReminderText, text: string): StReminderWords {
  const own = { ...w[w.language] }
  if (!text.trim() || text.trim() === REMINDER_DEFAULTS[w.language][key]) delete own[key]
  else own[key] = text
  return { ...w, [w.language]: own }
}

/** The first message that cannot be saved as it is, in either language. */
export function wordsProblem(w: StReminderWords): { language: ReminderLanguage; key: ReminderText; says: string } | null {
  for (const l of LANGUAGES)
    for (const m of MESSAGES) {
      const text = w[l.value][m.key]
      const says = text ? reminderTextProblem(m.key, text) : null
      if (says) return { language: l.value, key: m.key, says }
    }
  return null
}

/** "English · our words", "हिन्दी · your own words". */
export function wordsLine(w: StReminderWords): string {
  const own = Object.keys(w[w.language]).length > 0
  return `${LANGUAGES.find((l) => l.value === w.language)!.label} · ${own ? 'your own words' : 'our words'}`
}

/** What a student would get, with made-up details: Priya, and a class this evening. */
export function sampleOf(w: StReminderWords, key: ReminderText, program: string, now: number): string {
  const words = asWords(w)
  const app = 'https://studioautopilot.in/success?j=ABCD1234'
  const eight = new Date(new Date(now + 330 * 60_000).toISOString().slice(0, 10) + 'T20:00:00+05:30') // utc-ok: shifted to India time first
  if (key === 'class') return classWords('Priya', { number: 9, title: 'Albums that sell', liveAt: eight.toISOString(), joinUrl: 'https://zoom.us/j/86412345678', link: app }, false, words)
  if (key === 'at_risk') return atRiskReminderWords('Priya', program, 1, app, false, words)
  const about = { what: assignmentCalled(9, ''), dueAt: new Date(eight.getTime() + 86_400_000).toISOString(), link: app }
  return assignmentWords('Priya', key === 'redo' ? 'redo' : 'none', about, now, false, words)
}

/**
 * Has the studio changed what this message says? Then its by-hand WhatsApp
 * button says the same; until then that button keeps the words it always had.
 */
export const isChanged = (w: StReminderWords | null, key: ReminderText): w is StReminderWords => !!w && (w.language !== 'en' || !!w.en[key]?.trim())

export { reminderTemplate }

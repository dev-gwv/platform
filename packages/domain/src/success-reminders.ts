import { isPlaceholderName } from './success-roster'

/**
 * WhatsApp reminders to Success Tracker students (part 3, 0349): the words,
 * the keys that stop a reminder going twice, and when one is due. Pure, so
 * every sentence and rule is tested; the server sends these and the admin's
 * own wa.me buttons say the same sentences.
 *
 * The owner's rules for the words (docs/decisions/success-tracker.md): a
 * stand-in name ("Student 2210") is nobody's name, so it is never greeted;
 * every time and day is India time; "your coach", never "mentor"; a student
 * is never told about payment. Each link ends its own line with nothing
 * after it: a full stop straight after a link travels with it.
 */

export type ReminderKind = 'class' | 'assignment' | 'at_risk'

/** A press: at most this many students. A day: this many reminders a studio. One number: this many assignment reminders a day. */
export const REMINDER_LIMITS = { press: 300, day: 500, assignmentsADay: 2 } as const

/** On every reminder that went by itself, on a line of its own. */
export const STOP_LINE = 'Reply STOP to stop these messages.'

const IN = 'Asia/Kolkata'
const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-IN', { timeZone: IN, ...o })
const IST_MS = 330 * 60_000
const ms = (at: number | string | Date): number => (typeof at === 'number' ? at : new Date(at).getTime())

/** The India day of a moment, "2026-12-26". */
export const indiaDayOf = (at: number | string | Date): string => new Date(ms(at) + IST_MS).toISOString().slice(0, 10) // utc-ok: shifted to India time first

/** The India hour of a moment, 0-23. */
export const indiaHour = (at: number | string | Date): number => new Date(ms(at) + IST_MS).getUTCHours()

/** "2026-12-26T20:00": a class's live time to the minute, in India time, for its key. */
export const indiaMinute = (at: number | string | Date): string => new Date(ms(at) + IST_MS).toISOString().slice(0, 16) // utc-ok: shifted to India time first

/** The moment an India clock time of an India day happens. */
const indiaAt = (day: string, hour: number): number => new Date(`${day}T${String(hour).padStart(2, '0')}:00:00+05:30`).getTime()

/** "8 pm", "8:30 pm": India time. */
export function reminderTime(at: number | string | Date): string {
  const s = fmt({ hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(ms(at)))
  return s.replace(':00', '').replace(/\s?([ap])\.?m\.?/i, ' $1m').toLowerCase()
}

/** "Thu 24 Dec": India day with its weekday. */
export function reminderDay(at: number | string | Date): string {
  const d = new Date(ms(at))
  return `${fmt({ weekday: 'short' }).format(d)} ${fmt({ day: 'numeric', month: 'short' }).format(d)}`
}

/** How a message to a student opens: "Hi Priya," and plain "Hi," when their name is not known yet. */
export function reminderHi(name: string | null | undefined): string {
  const first = firstOf(name)
  return first ? `Hi ${first},` : 'Hi,'
}

/**
 * The address a student opens. With the batch's join code it means that
 * batch (a student in two is not asked "Which batch?"); `next` is where the
 * app goes after the sign-in, and must be one of the app's own pages.
 */
export function reminderLink(origin: string, joinCode: string | null | undefined, next?: string | null): string {
  const base = `${origin.replace(/\/+$/, '')}/success`
  const q = [joinCode ? `j=${encodeURIComponent(joinCode)}` : null, next && /^\/success\/app[A-Za-z0-9\-_/]*$/.test(next) ? `next=${next}` : null].filter(Boolean)
  return q.length ? `${base}?${q.join('&')}` : base
}

/** Where a student sends an assignment. */
export const sendPath = (assignmentId: string): string => `/success/app/work/${assignmentId}/send`

/** What an assignment is called in a message: "Mission 9 assignment", or a monthly one's own title in quotes. */
export const assignmentCalled = (missionNumber: number | null, title: string): string =>
  missionNumber !== null ? `Mission ${missionNumber} assignment` : `“${title.trim()}”`

// ── the words, in English or Hindi, ours or the studio's own (0352) ────

export type ReminderLanguage = 'en' | 'hi'
/** The four messages: an assignment to send AGAIN has words of its own. */
export type ReminderText = 'class' | 'assignment' | 'redo' | 'at_risk'
export type ReminderTexts = Partial<Record<ReminderText, string>>
/** What a batch's reminders say: the language, and the studio's own words in each. A text left out = ours. */
export interface ReminderWords {
  language: ReminderLanguage
  en: ReminderTexts
  hi: ReminderTexts
}
export const OUR_WORDS: ReminderWords = { language: 'en', en: {}, hi: {} }
export const REMINDER_TEXT_MAX = 1000

/** Which details each message can carry, written {{like_this}}. */
export const REMINDER_DETAILS: Record<ReminderText, readonly string[]> = {
  class: ['first_name', 'class', 'time', 'zoom_link', 'app_link'],
  assignment: ['first_name', 'assignment', 'due', 'send_link'],
  redo: ['first_name', 'assignment', 'send_link'],
  at_risk: ['first_name', 'course', 'recording', 'app_link'],
}

/** Our own words. `due` and `recording` are whole sentences: what is true differs by student. */
export const REMINDER_DEFAULTS: Record<ReminderLanguage, Record<ReminderText, string>> = {
  en: {
    class: 'Hi {{first_name}}, {{class}} is today at {{time}}.\nJoin the live class here:\n{{zoom_link}}\nYour app:\n{{app_link}}',
    assignment: 'Hi {{first_name}}, your {{assignment}} is still to send. {{due}} Send it here:\n{{send_link}}',
    redo: 'Hi {{first_name}}, please send your {{assignment}} again. The note on what to change is in your app:\n{{send_link}}',
    at_risk: 'Hi {{first_name}}, we missed you at the last two live classes of {{course}}. {{recording}}\n{{app_link}}\nSee you at the next live class!',
  },
  hi: {
    class: 'नमस्ते {{first_name}}, {{class}} की लाइव क्लास आज {{time}} है।\nलाइव क्लास यहाँ से जॉइन करें:\n{{zoom_link}}\nआपका ऐप:\n{{app_link}}',
    assignment: 'नमस्ते {{first_name}}, आपका {{assignment}} भेजना अभी बाकी है। {{due}} यहाँ भेजें:\n{{send_link}}',
    redo: 'नमस्ते {{first_name}}, कृपया अपना {{assignment}} दोबारा भेजें। क्या बदलना है, यह आपके ऐप में लिखा है:\n{{send_link}}',
    at_risk: 'नमस्ते {{first_name}}, {{course}} की पिछली दो लाइव क्लास में हमें आपकी कमी महसूस हुई। {{recording}}\n{{app_link}}\nअगली लाइव क्लास में मिलते हैं!',
  },
}

/** The way to stop, in the message's language. The word itself stays STOP: that is what is read. */
export const stopLine = (l: ReminderLanguage): string => (l === 'hi' ? 'ये मैसेज बंद करने के लिए STOP लिखकर भेजें।' : STOP_LINE)

/** What a batch's message says: the studio's own words in its language, else ours. */
export const reminderTemplate = (w: ReminderWords, key: ReminderText): string => w[w.language][key]?.trim() || REMINDER_DEFAULTS[w.language][key]

/** What is wrong with a studio's own words, in plain words; null when they are fine. */
export function reminderTextProblem(key: ReminderText, text: string): string | null {
  const t = text.trim()
  if (t.length > REMINDER_TEXT_MAX) return `Keep it under ${REMINDER_TEXT_MAX} letters.`
  const odd = [...t.matchAll(/\{\{\s*([^{}]*?)\s*\}\}/g)].map((m) => m[1]!).find((d) => !REMINDER_DETAILS[key].includes(d))
  if (odd !== undefined) return `{{${odd}}} is not a detail this message can carry.`
  const words = t.replace(/\{\{[^{}]*\}\}/g, '')
  if (/\{\{|\}\}/.test(words)) return 'A detail is cut in half. Take it out and add it again.'
  return /[\p{L}\p{N}]/u.test(words) ? null : 'Write a few words of your own around the details.'
}

/**
 * Fill a message. A detail that is empty takes its own frame with it: no name
 * leaves "Hi,"; no Zoom link takes its line, and the line above that led to it
 * ("Join here:"). A link is never touched by what follows it.
 */
function fill(template: string, details: Record<string, string>): string {
  const out: string[] = []
  for (const raw of template.replace(/\r/g, '').split('\n')) {
    const missing = Object.keys(details).some((k) => k.endsWith('_link') && !details[k] && new RegExp(`\\{\\{\\s*${k}\\s*\\}\\}`).test(raw))
    if (missing) {
      if (/^\s*\{\{[^{}]*\}\}\s*$/.test(raw) && out.at(-1)?.trimEnd().endsWith(':')) out.pop()
      continue
    }
    let line = raw.replace(/([ \t]*)\{\{\s*([a-z_]+)\s*\}\}([^\s]?)/g, (_all, gap: string, k: string, next: string) => {
      const v = details[k] ?? ''
      return `${v ? gap + v : ''}${v && next && k.endsWith('_link') ? ' ' : ''}${next}`
    })
    line = line.replace(/[ \t]{2,}/g, ' ').trim()
    // "{{first_name}}, your…" with no name known.
    if (!details.first_name && /^\s*\{\{\s*first_name/.test(raw)) line = line.replace(/^[\s,!.]+/, '').replace(/^\p{Ll}/u, (c) => c.toUpperCase())
    if (line || !raw.trim()) out.push(line)
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

const firstOf = (name: string | null | undefined): string => {
  const whole = (name ?? '').trim()
  return isPlaceholderName(whole) ? '' : (whole.split(/\s+/)[0] ?? '')
}

const message = (w: ReminderWords, key: ReminderText, details: Record<string, string>, byItself: boolean): string =>
  `${fill(reminderTemplate(w, key), details)}${byItself ? `\n${stopLine(w.language)}` : ''}`

/** "रात 8 बजे": India time, as it is said in Hindi. */
export function reminderTimeHindi(at: number | string | Date): string {
  const d = new Date(ms(at) + IST_MS)
  const h = d.getUTCHours()
  const mi = d.getUTCMinutes()
  const part = h < 4 ? 'रात' : h < 12 ? 'सुबह' : h < 16 ? 'दोपहर' : h < 19 ? 'शाम' : 'रात'
  return `${part} ${h % 12 || 12}${mi ? `:${String(mi).padStart(2, '0')}` : ''} बजे`
}
const DAYS_HI = ['रविवार', 'सोमवार', 'मंगलवार', 'बुधवार', 'गुरुवार', 'शुक्रवार', 'शनिवार']
const MONTHS_HI = ['जनवरी', 'फ़रवरी', 'मार्च', 'अप्रैल', 'मई', 'जून', 'जुलाई', 'अगस्त', 'सितंबर', 'अक्टूबर', 'नवंबर', 'दिसंबर']
/** "गुरुवार, 31 दिसंबर": India day. */
export function reminderDayHindi(at: number | string | Date): string {
  const d = new Date(ms(at) + IST_MS)
  return `${DAYS_HI[d.getUTCDay()]}, ${d.getUTCDate()} ${MONTHS_HI[d.getUTCMonth()]}`
}

export interface ClassAbout {
  number: number
  /** The mission's own title; "Mission 9" alone when it is only that. */
  title: string
  liveAt: string
  /** The Zoom link: the mission's own, else the batch's; none saved yet = null. */
  joinUrl: string | null
  /** The student app. */
  link: string
}

/** "Hi Priya, Mission 9 · Albums that sell is today at 8 pm." then the Zoom link and the app, each on its own line. */
export function classWords(name: string | null | undefined, c: ClassAbout, byItself = false, w: ReminderWords = OUR_WORDS): string {
  const plain = `Mission ${c.number}`
  const title = c.title.trim()
  return message(
    w,
    'class',
    {
      first_name: firstOf(name),
      class: !title || title.toLowerCase() === plain.toLowerCase() ? plain : `${plain} · ${title}`,
      time: w.language === 'hi' ? reminderTimeHindi(c.liveAt) : reminderTime(c.liveAt),
      zoom_link: c.joinUrl ?? '',
      app_link: c.link,
    },
    byItself,
  )
}

export interface AssignmentAbout {
  /** `assignmentCalled(...)`. */
  what: string
  /** THIS student's own deadline; none = null. */
  dueAt: string | null
  /** Where they send it. */
  link: string
}

function dueWords(dueAt: string | null, now: number, l: ReminderLanguage): string {
  if (!dueAt) return ''
  const ahead = ms(dueAt) > now
  if (l === 'hi') return `इसकी आख़िरी तारीख ${reminderDayHindi(dueAt)} ${ahead ? 'है।' : 'थी, पर आप इसे अब भी भेज सकते हैं।'}`
  return ahead ? `It is due ${reminderDay(dueAt)}.` : `It was due ${reminderDay(dueAt)}, and you can still send it.`
}

/** One student's reminder about an assignment still to send, or to send again. */
export function assignmentWords(
  name: string | null | undefined,
  state: 'none' | 'redo',
  a: AssignmentAbout,
  now: number,
  byItself = false,
  w: ReminderWords = OUR_WORDS,
): string {
  const assignment = w.language === 'hi' ? a.what.replace(/^(Mission \d+) assignment$/, '$1 असाइनमेंट') : a.what
  const details = { first_name: firstOf(name), assignment, due: dueWords(a.dueAt, now, w.language), send_link: a.link }
  return message(w, state === 'redo' ? 'redo' : 'assignment', details, byItself)
}

const RECORDING: Record<ReminderLanguage, [string, string, string]> = {
  en: ['Your app has what comes next:', 'A recording is waiting in your app:', 'The recordings are waiting in your app:'],
  hi: ['आगे क्या करना है, यह आपके ऐप में है:', 'एक क्लास की रिकॉर्डिंग आपके ऐप में है:', 'दोनों क्लास की रिकॉर्डिंग आपके ऐप में हैं:'],
}

/**
 * A student who missed the last two live classes. The recordings are spoken
 * of only when one of those classes has one: a promise of recordings that
 * are not there sends the student looking for nothing.
 */
export function atRiskReminderWords(
  name: string | null | undefined,
  program: string,
  recordings: number,
  link: string,
  byItself = false,
  w: ReminderWords = OUR_WORDS,
): string {
  const details = { first_name: firstOf(name), course: program, recording: RECORDING[w.language][Math.min(2, Math.max(0, recordings)) as 0 | 1 | 2], app_link: link }
  return message(w, 'at_risk', details, byItself)
}

// ── never twice ────────────────────────────────────────────────────────

/** A class's key, pressed or by itself: a class that moved is another target. */
export const classKey = (missionId: string, liveAt: string): string => `class:${missionId}:${indiaMinute(liveAt)}`

/**
 * An assignment's key. A weekly one is keyed by its mission (an automatic
 * assignment is deleted and made again when the coach writes their own, and
 * the students reminded about the first must not be reminded about the
 * second); a monthly one by itself. `when`: 'eve' by itself, the India day
 * when pressed.
 */
export const assignmentKey = (a: { id: string; mission_id: string | null }, when: string): string =>
  a.mission_id ? `assignment:m:${a.mission_id}:${when}` : `assignment:a:${a.id}:${when}`

/** By itself: once per run of misses, keyed by the first class missed in it. Pressed: once a day a batch. */
export const atRiskKey = (target: { firstMissedMissionId: string } | { batchId: string; day: string }): string =>
  'firstMissedMissionId' in target ? `at_risk:${target.firstMissedMissionId}` : `at_risk:${target.batchId}:${target.day}`

// ── when one is due by itself ──────────────────────────────────────────

/** By itself, reminders are made between 8 am and 8 pm India time, and sent until 9 pm. */
export const autoHours = (now: number): boolean => {
  const h = indiaHour(now)
  return h >= 8 && h < 20
}

/**
 * Is a class's reminder due now? From three hours before it (never before
 * 8 am), and not within its last half hour: a message that lands as the class
 * starts helps nobody.
 */
export function classDueNow(liveAt: string | null, now: number): boolean {
  if (!liveAt) return false
  const at = ms(liveAt)
  if (now >= at - 30 * 60_000 || now < at - 3 * 3_600_000) return false
  return indiaHour(now) >= 8
}

/** Is it the India day before this deadline, from 10 am? */
export function eveDueNow(dueAt: string | null, now: number): boolean {
  if (!dueAt) return false
  const eve = indiaDayOf(ms(dueAt) - 86_400_000)
  return indiaDayOf(now) === eve && indiaHour(now) >= 10
}

export interface RunOfMisses {
  /** The first class missed in the run: its key. */
  firstMissedMissionId: string
  /** The last class missed: the reminder is due the day after it. */
  lastMissedMissionId: string
  /** The two latest missed, for the recordings the words speak of. */
  lastTwo: [string, string]
}

/**
 * The run of missed classes a student is in, when it is exactly what "at
 * risk" means: the last two classes that have run were both missed. The run
 * reaches back over every class missed in a row, so a student who stays away
 * is nudged once for the run, not after every class.
 */
export function atRiskRun(missions: ReadonlyArray<{ mission_id: string; state: string }>): RunOfMisses | null {
  const past = missions.filter((m) => m.state === 'done' || m.state === 'left' || m.state === 'missed')
  if (past.length < 2 || past[past.length - 1]!.state !== 'missed' || past[past.length - 2]!.state !== 'missed') return null
  let i = past.length - 1
  while (i > 0 && past[i - 1]!.state === 'missed') i -= 1
  return {
    firstMissedMissionId: past[i]!.mission_id,
    lastMissedMissionId: past[past.length - 1]!.mission_id,
    lastTwo: [past[past.length - 2]!.mission_id, past[past.length - 1]!.mission_id],
  }
}

/** By itself, an at-risk nudge is due from 10 am of the India day after the last class missed. */
export function atRiskDueNow(lastMissedLiveAt: string | null, now: number): boolean {
  if (!lastMissedLiveAt) return false
  const next = indiaDayOf(ms(lastMissedLiveAt) + 86_400_000)
  return now >= indiaAt(next, 10)
}

// ── a student says stop ────────────────────────────────────────────────

/** "STOP", "Stop.", "stop please", "Unsubscribe": at most four words, the first one stop or unsubscribe. */
export function isStopMessage(text: string | null | undefined): boolean {
  // A Hindi reminder is answered in Hindi too: "स्टॉप", "बंद करो", "बंद करें", "बंद कर दो", "बंद कीजिए".
  if (/^\s*(स्टॉप|स्टाप|बंद\s+(करो|करें|करे|कर|कीजिए|कीजिये))(\s+\S+){0,2}[\s।.!]*$/u.test(text ?? '')) return true
  const words = (text ?? '').toLowerCase().replace(/[^a-z\s]/g, ' ').trim().split(/\s+/).filter(Boolean)
  return words.length > 0 && words.length <= 4 && (words[0] === 'stop' || words[0] === 'unsubscribe')
}

// ── how long a list takes ──────────────────────────────────────────────

/**
 * When each of `n` messages would leave: one every pause (its middle),
 * behind `waiting` already in line and the studio's own next free moment.
 */
export function leaveTimes(n: number, pause: { min: number; max: number }, now: number, waiting = 0, freeAt: number | null = null): number[] {
  const step = ((pause.min + pause.max) / 2) * 1000
  const start = Math.max(now, freeAt ?? now) + waiting * step
  return Array.from({ length: n }, (_, i) => start + i * step)
}

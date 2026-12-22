/**
 * Success Tracker assignments (0326, docs/decisions/success-tracker.md): when
 * one is due, whether a send was on time, what a link is, and how the AI
 * check's answer becomes a status. Pure: the API, the student app and the
 * admin screens all call this.
 */

const IST_MS = 330 * 60_000
const DAY = 86_400_000

/**
 * A weekly assignment's default deadline: the mission's live day, plus the
 * batch's deadline days, at 11:59 pm India time. Live on Sat 12 Dec, 4 days
 * -> Wed 16 Dec 11:59 pm IST. Null when the live has no time yet.
 */
export function defaultDueAt(liveAt: string | null, deadlineDays: number): string | null {
  if (!liveAt) return null
  const t = new Date(liveAt).getTime()
  if (!Number.isFinite(t)) return null
  // Midnight of the live's own India day, as an instant.
  const dayStart = Math.floor((t + IST_MS) / DAY) * DAY - IST_MS
  return new Date(
    dayStart + Math.max(0, Math.round(deadlineDays)) * DAY + (23 * 60 + 59) * 60_000,
  ).toISOString()
}

/**
 * When an assignment is due: its own date, else the default from its
 * mission's live. Nothing is ever born overdue: an assignment made after
 * that default had passed (a course that starts at mission 8, one added to
 * an old mission) is due the same number of days after it was made. For one
 * student (`joinedAt`) it is never earlier than the day they joined plus the
 * same number of days -- also for someone who joined between the live and
 * its deadline, who would otherwise get only what was left of everyone
 * else's days.
 */
export function assignmentDueAt(
  a: { due_at: string | null; kind: 'weekly' | 'monthly'; created_at?: string | null },
  missionLiveAt: string | null,
  deadlineDays: number,
  joinedAt: string | null = null,
): string | null {
  if (a.due_at) return a.due_at
  if (a.kind !== 'weekly') return null
  const byLive = defaultDueAt(missionLiveAt, deadlineDays)
  if (!byLive) return byLive
  let due = byLive
  // Made late: only once the live's own deadline has passed (made a day before it, the deadline stands).
  const made = a.created_at ? new Date(a.created_at).getTime() : NaN
  if (Number.isFinite(made) && made > new Date(due).getTime()) due = defaultDueAt(a.created_at ?? null, deadlineDays) ?? due
  // Joined late: whichever is later, so every student has the batch's full days.
  const byJoin = defaultDueAt(joinedAt, deadlineDays)
  if (byJoin && new Date(byJoin).getTime() > new Date(due).getTime()) due = byJoin
  return due
}

/** Sent by the deadline (to the minute). No deadline yet = on time. */
export function isOnTime(sentAt: string, dueAt: string | null): boolean {
  if (!dueAt) return true
  return new Date(sentAt).getTime() <= new Date(dueAt).getTime() + 59_999
}

/** Whole India days from one instant's day to another's: "due in 2 days" (negative = late). */
export function istDaysBetween(fromIso: string | number, toIso: string): number {
  const day = (t: number) => Math.floor((t + IST_MS) / DAY)
  const from = typeof fromIso === 'number' ? fromIso : new Date(fromIso).getTime()
  return day(new Date(toIso).getTime()) - day(from)
}

// ── Links ───────────────────────────────────────────────────────────────

export type LinkKind = 'youtube' | 'drive' | 'web'

/**
 * A link a student may send: YouTube (watch, youtu.be, shorts, live), Google
 * Drive (a file or a folder, a Doc, Slides or Sheet) or, since 0332, any other
 * public web page (Instagram, a website, Canva...) as kind 'web'. A YouTube
 * link with no video in it, an address with no real host (localhost, an IP)
 * and anything not http(s) are refused, on the phone and again on the server.
 * Returns the cleaned https link.
 */
export function videoLink(raw: string): { kind: LinkKind; url: string } | null {
  const text = raw.trim()
  if (!text || text.length > 500) return null
  let u: URL
  try {
    u = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`)
  } catch {
    return null
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null
  const host = u.hostname.toLowerCase().replace(/^(www\.|m\.)/, '')
  u.protocol = 'https:'
  if (host === 'youtu.be' && /^\/[\w-]{6,}/.test(u.pathname))
    return { kind: 'youtube', url: u.toString() }
  if (host === 'youtube.com' || host === 'music.youtube.com') {
    if (
      (u.pathname === '/watch' && u.searchParams.get('v')) ||
      /^\/(shorts|live|embed)\/[\w-]{6,}/.test(u.pathname)
    ) {
      return { kind: 'youtube', url: u.toString() }
    }
    return null
  }
  if (
    host === 'drive.google.com' &&
    /^\/(file\/d\/|drive\/(u\/\d+\/)?folders\/|open)/.test(u.pathname)
  )
    return { kind: 'drive', url: u.toString() }
  if (host === 'docs.google.com' && /^\/(document|presentation|spreadsheets)\/d\//.test(u.pathname))
    return { kind: 'drive', url: u.toString() }
  // Any other public page: a real name with a word for its last part, never
  // localhost, an IP address or a login inside the link.
  if (u.username || u.password || u.port) return null
  if (!/^([a-z0-9-]+\.)+[a-z]{2,}$/.test(host) || /\.(local|internal|localhost)$/.test(host)) return null
  return { kind: 'web', url: u.toString() }
}

/** "youtu.be/bts-one-flash" -- a link as a phone shows it. */
export const shortLink = (url: string): string =>
  url
    .replace(/^https?:\/\/(www\.)?/i, '')
    .replace(/\/$/, '')
    .slice(0, 60)

// ── The AI check ────────────────────────────────────────────────────────

export type SubmissionStatus =
  'submitted' | 'ai_checking' | 'passed' | 'needs_redo' | 'needs_review'

export interface AiCheck {
  criterion: string
  ok: boolean
  note: string
}

export interface AiVerdict {
  status: 'passed' | 'needs_redo' | 'needs_review'
  score: number | null
  checks: AiCheck[]
  summary: string | null
  /** Why a mentor must look: the AI was unsure, or its answer could not be read. */
  error: string | null
}

const clip = (v: unknown, n: number): string =>
  typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n) : ''

/**
 * The AI's answer as a status. `passed` and `needs_redo` stand; `unsure` (or
 * anything that cannot be read: bad JSON, a missing verdict, a refusal) goes
 * to a mentor as needs_review. One result per criterion, in the assignment's
 * own order and words -- a criterion the AI skipped is "not checked", never a
 * silent tick.
 */
export function readAiVerdict(raw: unknown, criteria: ReadonlyArray<string>): AiVerdict {
  let v: unknown = raw
  if (typeof raw === 'string') {
    const text = raw
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/```$/, '')
    try {
      v = JSON.parse(text)
    } catch {
      return {
        status: 'needs_review',
        score: null,
        checks: [],
        summary: null,
        error: 'The AI’s answer could not be read.',
      }
    }
  }
  if (!v || typeof v !== 'object')
    return {
      status: 'needs_review',
      score: null,
      checks: [],
      summary: null,
      error: 'The AI gave no answer.',
    }
  const o = v as Record<string, unknown>
  const verdict = o['verdict']
  const rawScore = typeof o['score'] === 'number' ? o['score'] : Number.NaN
  const score = Number.isFinite(rawScore) ? Math.min(10, Math.max(0, Math.round(rawScore))) : null
  const given = Array.isArray(o['criteria']) ? (o['criteria'] as unknown[]) : []
  const nameOf = (g: unknown) =>
    g && typeof g === 'object'
      ? clip((g as Record<string, unknown>)['criterion'], 300).toLowerCase()
      : ''
  const ours = new Set(criteria.map((c) => c.toLowerCase()))
  const checks: AiCheck[] = criteria.map((c, i) => {
    const byName = given.find((g) => nameOf(g) === c.toLowerCase())
    // By position only when that answer does not name another criterion.
    const byPlace = given[i] !== undefined && !ours.has(nameOf(given[i])) ? given[i] : undefined
    const hit = (byName ?? byPlace) as Record<string, unknown> | undefined
    if (!hit || typeof hit !== 'object' || typeof hit['ok'] !== 'boolean')
      return { criterion: c, ok: false, note: 'Not checked' }
    return { criterion: c, ok: hit['ok'], note: clip(hit['note'], 200) }
  })
  const summary = clip(o['summary'], 400) || null
  if (verdict !== 'passed' && verdict !== 'needs_redo' && verdict !== 'unsure') {
    return {
      status: 'needs_review',
      score,
      checks,
      summary,
      error: 'The AI’s answer had no verdict.',
    }
  }
  if (verdict === 'unsure')
    return { status: 'needs_review', score, checks, summary, error: 'The AI was unsure.' }
  if (score === null)
    return { status: 'needs_review', score, checks, summary, error: 'The AI gave no score.' }
  return { status: verdict, score, checks, summary, error: null }
}

/** The quality bonus share (0-1) a score earns. */
export const qualityOf = (score: number | null | undefined): number | null =>
  typeof score === 'number' && Number.isFinite(score) ? Math.min(1, Math.max(0, score / 10)) : null

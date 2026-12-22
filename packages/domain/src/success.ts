import { graduationRule, type GraduationRule } from './success-graduation'
import { isPlaceholderName } from './success-roster'

/**
 * The Success Tracker's points engine (0324, docs/decisions/success-tracker.md).
 *
 * A mission is worth 1,000 points by default: coming to the live session 300,
 * staying till the end 100, the assignment on time 500 (late: half), and up to
 * 100 more for the assignment's quality (the AI check, part 2). A streak bonus
 * is off until a batch turns it on. Every value lives in the batch's settings.
 *
 * Success % is points earned over points possible so far: only missions whose
 * live time has passed count, and assignment points only for missions that
 * have an assignment -- so before part 2 ships, a student who came to every
 * live and stayed is at 100%, not 40%.
 *
 * Pure: the API, the student app and the admin screens all call this.
 */

export interface SuccessPoints {
  /** Came to the live session. */
  live: number
  /** Stayed till the end (see StayedRule). */
  till_end: number
  /** Assignment sent on time. */
  assignment: number
  /** A late assignment earns this percentage of `assignment`. */
  assignment_late_pct: number
  /** The most the quality check can add (part 2). */
  ai_bonus_max: number
  /** Added for each mission attended right after another attended one. 0 = off. */
  streak_bonus: number
}

export interface StayedRule {
  /** Present for at least this share of the session. */
  min_pct: number
  /** ...and still there when its last this-many minutes began. */
  last_min: number
}

export interface SuccessSettings {
  points: SuccessPoints
  stayed: StayedRule
  /** The success % a certificate needs (used from part 2 on). */
  certificate_pct: number
  /** A weekly assignment is due this many days after its live, at 11:59 pm India time (0326). */
  deadline_days: number
  /** Where a stuck student writes; shown on every assignment unless it names its own. */
  help_email: string | null
  /** Who graduates (0344). */
  graduation: GraduationRule
  /** A send's files are removed this many days after it passes; 0 = kept (0344). */
  keep_files_days: number
  /** The WhatsApp number a stuck student messages, ten digits (0344). */
  help_whatsapp: string | null
}

export const DEFAULT_SUCCESS_SETTINGS: SuccessSettings = {
  points: {
    live: 300,
    till_end: 100,
    assignment: 500,
    assignment_late_pct: 50,
    ai_bonus_max: 100,
    streak_bonus: 0,
  },
  stayed: { min_pct: 80, last_min: 10 },
  certificate_pct: 80,
  deadline_days: 4,
  help_email: null,
  graduation: graduationRule(null),
  keep_files_days: 7,
  help_whatsapp: null,
}

const clampInt = (v: unknown, lo: number, hi: number, dflt: number): number => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : dflt
}

/** A batch's stored settings, with every missing or broken value set to its default. */
export function successSettings(raw: unknown): SuccessSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const p = (r['points'] && typeof r['points'] === 'object' ? r['points'] : {}) as Record<
    string,
    unknown
  >
  const s = (r['stayed'] && typeof r['stayed'] === 'object' ? r['stayed'] : {}) as Record<
    string,
    unknown
  >
  const d = DEFAULT_SUCCESS_SETTINGS
  return {
    points: {
      live: clampInt(p['live'], 0, 10_000, d.points.live),
      till_end: clampInt(p['till_end'], 0, 10_000, d.points.till_end),
      assignment: clampInt(p['assignment'], 0, 10_000, d.points.assignment),
      assignment_late_pct: clampInt(p['assignment_late_pct'], 0, 100, d.points.assignment_late_pct),
      ai_bonus_max: clampInt(p['ai_bonus_max'], 0, 10_000, d.points.ai_bonus_max),
      streak_bonus: clampInt(p['streak_bonus'], 0, 10_000, d.points.streak_bonus),
    },
    stayed: {
      min_pct: clampInt(s['min_pct'], 1, 100, d.stayed.min_pct),
      last_min: clampInt(s['last_min'], 0, 120, d.stayed.last_min),
    },
    certificate_pct: clampInt(r['certificate_pct'], 1, 100, d.certificate_pct),
    deadline_days: clampInt(r['deadline_days'], 0, 60, d.deadline_days),
    help_email:
      typeof r['help_email'] === 'string' &&
      /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(r['help_email'].trim())
        ? r['help_email'].trim().slice(0, 200)
        : null,
    graduation: graduationRule(r['graduation']),
    keep_files_days: clampInt(r['keep_files_days'], 0, 365, d.keep_files_days),
    help_whatsapp: typeof r['help_whatsapp'] === 'string' && /^[6-9][0-9]{9}$/.test(r['help_whatsapp'].trim()) ? r['help_whatsapp'].trim() : null,
  }
}

/** The most one mission can earn (streak bonus aside): 1,000 by default. */
export function missionMax(s: SuccessSettings, hasAssignment = true): number {
  const p = s.points
  return p.live + p.till_end + (hasAssignment ? p.assignment + p.ai_bonus_max : 0)
}

// ── Stayed till the end ─────────────────────────────────────────────────

export interface Interval {
  /** ISO times. */
  joined_at: string
  left_at: string
}

const ms = (iso: string) => new Date(iso).getTime()

/** Merge overlapping visits (someone who rejoined) into one list, in order. */
export function mergeIntervals(
  list: ReadonlyArray<{ from: number; to: number }>,
): { from: number; to: number }[] {
  const sorted = list
    .filter((i) => Number.isFinite(i.from) && Number.isFinite(i.to) && i.to > i.from)
    .sort((a, b) => a.from - b.from)
  const out: { from: number; to: number }[] = []
  for (const i of sorted) {
    const last = out[out.length - 1]
    if (last && i.from <= last.to) last.to = Math.max(last.to, i.to)
    else out.push({ ...i })
  }
  return out
}

/** Minutes present between `from` and `to` (ms), counting overlaps once. */
export function minutesWithin(visits: ReadonlyArray<Interval>, from: number, to: number): number {
  const clipped = visits.map((v) => ({
    from: Math.max(ms(v.joined_at), from),
    to: Math.min(ms(v.left_at), to),
  }))
  const total = mergeIntervals(clipped).reduce((n, i) => n + (i.to - i.from), 0)
  return Math.round(total / 60_000)
}

export interface SessionWindow {
  start: number
  end: number
  /** The class ran at another time than the mission says: the window is the real one. */
  moved?: boolean
}

const MIN = 60_000

/**
 * When the room really filled and emptied. One device left on after class, or
 * a notetaker that never leaves, must not decide when the class ended: the
 * room counts as open while at least a fifth of its fullest (and never fewer
 * than two people) is still there. Fewer than three people: first join to
 * last leave. `share`: the part of its fullest that counts as open (0.5 =
 * while at least half the class was in the room).
 */
export function roomSpan(visits: ReadonlyArray<Interval>, share = 0.2): { start: number; end: number } | null {
  const spans = visits
    .map((v) => ({ from: ms(v.joined_at), to: ms(v.left_at) }))
    .filter((v) => Number.isFinite(v.from) && Number.isFinite(v.to) && v.to > v.from)
  if (!spans.length) return null
  const first = Math.min(...spans.map((v) => v.from))
  const last = Math.max(...spans.map((v) => v.to))
  if (spans.length < 3) return { start: first, end: last }
  // Leaves before joins at the same instant, so a rejoin is not counted twice.
  const events = spans
    .flatMap((v) => [
      { at: v.from, d: 1 },
      { at: v.to, d: -1 },
    ])
    .sort((x, y) => x.at - y.at || x.d - y.d)
  let n = 0
  let peak = 0
  for (const e of events) {
    n += e.d
    peak = Math.max(peak, n)
  }
  const need = Math.max(2, Math.ceil(peak * share))
  let start = first
  let end = last
  let seen = false
  n = 0
  for (const e of events) {
    const before = n
    n += e.d
    if (!seen && n >= need) {
      start = e.at
      seen = true
    }
    if (before >= need && n < need) end = e.at
  }
  return seen ? { start, end } : { start: first, end: last }
}

/**
 * When the session really ran. It starts at its live time, or when the room
 * filled if the host opened it late (never later than the planned end), and
 * ends when the room emptied (see roomSpan) -- the host ending the meeting --
 * at most two hours past the planned end; with nobody's times known, at the
 * planned end. A class that ran at another time than the
 * mission says (set for 11 am, held at 4 pm) is measured on its own real
 * time and marked `moved`, so nobody scores zero for a wrong clock. So is a
 * class held early that still ran into its slot (set for 8 pm, held 7 to 9):
 * most of the room (four in five of its fullest) was there half an hour or
 * more ahead of the plan, and half of it had gone half an hour or more
 * before the planned end. A room opened early with people waiting is not
 * that, even when half the class waits and the class then ends early.
 */
export function sessionWindow(
  liveAt: string | null,
  durationMin: number,
  everyone: ReadonlyArray<Interval>,
): SessionWindow | null {
  const real = roomSpan(everyone)
  const start = liveAt ? ms(liveAt) : NaN
  if (!Number.isFinite(start)) return real ? { start: real.start, end: real.end } : null
  const planned = start + durationMin * MIN
  if (!real) return { start, end: planned }
  const overlap = Math.min(real.end, planned + 120 * MIN) - Math.max(real.start, start)
  // Held early: without this the part before the planned start counted for
  // nothing, and someone in the room from 7:00 to 7:58 read "did not come".
  // Most of the room must have been in that early. With half of it, six of
  // twelve waiting from 7:30 for an 8 pm class that ended at 9:25 moved the
  // whole class to 7:20, and the six who came on time read "left early".
  const most = roomSpan(everyone, 0.8)
  const bulk = roomSpan(everyone, 0.5)
  const early = !!most && !!bulk && start - most.start >= 30 * MIN && planned - bulk.end >= 30 * MIN
  if ((overlap < 15 * MIN || early) && real.end - real.start >= 15 * MIN) {
    return { start: real.start, end: Math.min(real.end, real.start + (durationMin + 120) * MIN), moved: true }
  }
  // A host who opens the room late: the class began when the room filled, not when the clock said.
  const began = Math.min(Math.max(start, real.start), planned)
  return { start: began, end: real.end > began ? Math.min(real.end, planned + 120 * MIN) : planned }
}

/**
 * Stayed till the end: present for at least min_pct% of the session AND still
 * there when its last `last_min` minutes began (two minutes at the least, so
 * leaving as the host says goodbye still counts).
 */
export function stayedTillEnd(
  visits: ReadonlyArray<Interval>,
  w: SessionWindow,
  rule: StayedRule,
): boolean {
  if (!visits.length || w.end <= w.start) return false
  const length = (w.end - w.start) / MIN
  const present = minutesWithin(visits, w.start, w.end)
  const lastLeave = Math.max(...visits.map((v) => ms(v.left_at)))
  return present >= (rule.min_pct / 100) * length && lastLeave >= w.end - Math.max(2, rule.last_min) * MIN
}

// ── A member's progress ─────────────────────────────────────────────────

export interface MissionInput {
  id: string
  number: number
  live_at: string | null
  duration_min: number
  /**
   * Its attendance is in (0344). Until it is, nobody has "missed" it: the
   * mission is `live`, then `pending`. Left out = in, as before.
   */
  recorded?: boolean
}

export interface AttendanceInput {
  mission_id: string
  minutes: number
  stayed_to_end: boolean
}

/**
 * An assignment (0326) and, when it has passed (by the AI or a mentor), the
 * student's send. It counts in what is possible once it is due -- or sooner,
 * once passed -- so sending early never lowers anyone's %. Only a pass earns.
 */
export interface WorkInput {
  id: string
  /** A weekly assignment's mission; null for a monthly one. */
  mission_id: string | null
  /** When it is due (ISO), the default already worked out (see assignmentDueAt). */
  due_at: string | null
  /** The student's send, once it has passed. quality: 0-1 of ai_bonus_max. */
  passed?: { on_time: boolean; quality: number | null } | null
}

/**
 * `live`: on now. `pending`: over, attendance not in yet. `before`: it ran
 * before this student joined. None of the three counts for or against anyone.
 */
export type WeekState = 'done' | 'left' | 'missed' | 'next' | 'later' | 'live' | 'pending' | 'before'

/** How long after the planned end a live still reads "on now" while its attendance is not in. */
export const LIVE_GRACE_MIN = 30

export interface MissionResult {
  mission_id: string
  number: number
  state: WeekState
  attended: boolean
  stayed: boolean
  points: number
  possible: number
}

export interface Progress {
  points: number
  possible: number
  /** 0-100, rounded down. 0 before any mission has run. */
  success_pct: number
  /** Missions that count for this student: their attendance is in, and they had joined by then. */
  past: number
  attended: number
  stayed: number
  /** Past missions attended in a row, counted back from the latest. */
  streak: number
  missions: MissionResult[]
  /** Assignments that count so far (due, or passed early), and how many of them passed. */
  work: { due: number; passed: number }
}

/** Has this mission's live time passed? A mission with no time yet has not. */
export const isPast = (m: Pick<MissionInput, 'live_at'>, now: number): boolean =>
  !!m.live_at && ms(m.live_at) <= now

/** What one assignment earns: on time in full, late a share, plus the quality bonus. */
export function workPoints(
  settings: SuccessSettings,
  sent: { on_time: boolean; quality: number | null },
): number {
  const p = settings.points
  const base = sent.on_time
    ? p.assignment
    : Math.round((p.assignment * p.assignment_late_pct) / 100)
  return base + Math.round(Math.min(1, Math.max(0, sent.quality ?? 0)) * p.ai_bonus_max)
}

export function memberProgress(
  settings: SuccessSettings,
  missions: ReadonlyArray<MissionInput>,
  attendance: ReadonlyArray<AttendanceInput>,
  now: number,
  work: ReadonlyArray<WorkInput> = [],
  /** When this student joined the batch (ISO): lives that ended before it are not held against them. */
  joinedAt: string | null = null,
): Progress {
  const p = settings.points
  const seen = new Map(attendance.map((a) => [a.mission_id, a]))
  const ordered = [...missions].sort((a, b) => a.number - b.number)
  // Each assignment's share: counted once due or passed; earned only when passed.
  const workMax = p.assignment + p.ai_bonus_max
  const byMission = new Map<string, { earned: number; max: number }>()
  let workDue = 0
  let workPassed = 0
  let monthlyEarned = 0
  let monthlyMax = 0
  for (const w of work) {
    const counts = !!w.passed || (!!w.due_at && ms(w.due_at) <= now)
    if (!counts) continue
    workDue++
    const earned = w.passed ? workPoints(settings, w.passed) : 0
    if (w.passed) workPassed++
    // A pass nobody scored (a coach pressed Pass, no AI score) has no quality bonus to win or lose.
    const max = w.passed && w.passed.quality === null ? p.assignment : workMax
    if (w.mission_id) {
      const prev = byMission.get(w.mission_id) ?? { earned: 0, max: 0 }
      byMission.set(w.mission_id, { earned: prev.earned + earned, max: prev.max + max })
    } else {
      monthlyEarned += earned
      monthlyMax += max
    }
  }
  let points = monthlyEarned
  let possible = monthlyMax
  let attended = 0
  let stayed = 0
  let past = 0
  let run = 0
  let nextGiven = false
  const out: MissionResult[] = []
  const joined = joinedAt ? ms(joinedAt) : NaN
  for (const m of ordered) {
    const a = seen.get(m.id)
    const started = isPast(m, now)
    const came = !!a && (a.minutes > 0 || a.stayed_to_end)
    const till = came && !!a?.stayed_to_end
    const w = byMission.get(m.id)
    let earned = w?.earned ?? 0
    let max = w?.max ?? 0
    const endAt = m.live_at ? ms(m.live_at) + m.duration_min * MIN : NaN
    // Nothing is held against anyone before the attendance is in, or for a
    // live that ran before they joined. Their own row always counts.
    let waiting: WeekState | null = null
    if (started && !a) {
      // By the clock first: while the class is on (and half an hour after), nobody has missed it, whatever is saved.
      if (now < endAt + LIVE_GRACE_MIN * MIN) waiting = 'live'
      else if (m.recorded === false) waiting = 'pending'
      else if (Number.isFinite(joined) && joined > endAt) waiting = 'before'
    }
    const done = started && !waiting
    if (done) {
      past++
      max += missionMax(settings, false)
      if (came) {
        attended++
        earned += p.live
        run++
        if (run >= 2) earned += p.streak_bonus
      } else run = 0
      if (till) {
        stayed++
        earned += p.till_end
      }
    }
    points += earned
    possible += max
    let state: WeekState
    if (done) state = came ? (till ? 'done' : 'left') : 'missed'
    else if (waiting) state = waiting
    else if (!nextGiven) {
      state = 'next'
      nextGiven = true
    } else state = 'later'
    out.push({
      mission_id: m.id,
      number: m.number,
      state,
      attended: came,
      stayed: till,
      points: earned,
      possible: max,
    })
  }
  return {
    points,
    possible,
    success_pct: possible > 0 ? Math.min(100, Math.floor((points / possible) * 100)) : 0,
    past,
    attended,
    stayed,
    streak: run,
    missions: out,
    work: { due: workDue, passed: workPassed },
  }
}

// ── Ranking ─────────────────────────────────────────────────────────────

export interface Rankable {
  id: string
  name: string
  points: number
  attended: number
}

/** Most points first, then most attended, then by name; ties share a rank. */
export function rankMembers<T extends Rankable>(rows: ReadonlyArray<T>): (T & { rank: number })[] {
  const sorted = [...rows].sort(
    (a, b) => b.points - a.points || b.attended - a.attended || a.name.localeCompare(b.name),
  )
  let rank = 0
  return sorted.map((r, i) => {
    const prev = sorted[i - 1]
    if (!prev || prev.points !== r.points || prev.attended !== r.attended) rank = i + 1
    return { ...r, rank }
  })
}

/**
 * "Priya Shah" -> "Priya S." -- all the leaderboard ever shows of anyone
 * else. Someone a list brought in without a name ("Student 3210") is
 * "Student" there, as one with no name at all is: the digits of their number
 * are not a surname ("Student 3.").
 */
export function publicName(full: string): string {
  const parts = full.trim().split(/\s+/).filter(Boolean)
  if (!parts.length || isPlaceholderName(parts.join(' '))) return 'Student'
  const first = parts[0]!
  const last = parts.length > 1 ? parts[parts.length - 1]! : ''
  return last ? `${first} ${last[0]!.toUpperCase()}.` : first
}

/**
 * At risk: missed the last two missions that have run (or left early from
 * both). Fewer than two past missions: not yet.
 */
export function atRisk(progress: Pick<Progress, 'missions'>): boolean {
  const past = progress.missions.filter(
    (m) => m.state === 'done' || m.state === 'left' || m.state === 'missed',
  )
  if (past.length < 2) return false
  return past.slice(-2).every((m) => m.state === 'missed')
}

/** "How points work", in the batch's own numbers. Assignment lines only once a mission has one. */
export function howPointsWork(s: SuccessSettings, withAssignments: boolean): string[] {
  const p = s.points
  const n = (v: number) => v.toLocaleString('en-IN')
  const lines = [`Come to the live ${n(p.live)}`, `Stay till the end +${n(p.till_end)}`]
  if (withAssignments) {
    lines.push(
      `Assignment on time ${n(p.assignment)} (late ${n(Math.round((p.assignment * p.assignment_late_pct) / 100))})`,
    )
    if (p.ai_bonus_max > 0) lines.push(`Quality bonus up to +${n(p.ai_bonus_max)}`)
  }
  if (p.streak_bonus > 0) lines.push(`Each week in a streak +${n(p.streak_bonus)}`)
  return lines
}

/** The last ten digits of an Indian mobile, or null. */
export function phoneNorm(raw: string | null | undefined): string | null {
  const digits = (raw ?? '').replace(/\D/g, '')
  if (digits.length < 10) return null
  const ten = digits.slice(-10)
  return /^[6-9]\d{9}$/.test(ten) ? ten : null
}

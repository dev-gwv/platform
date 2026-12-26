import type { StAssignment, StNeed, StOverview } from '@ipc/contracts'
import { comingWords, dueShort, istDayGap, istDayLong, istTime, istWeekday, istWhen, listWords, plural } from '../format'

/**
 * What "This week" says (0344): which mission it is about, its four steps in
 * one sentence each, the line about the next mission, what needs the admin
 * and how the batch stands on graduating. All pure, so every sentence on the
 * screen is tested here and the components only draw it.
 */

export type Ov = StOverview
export type OvMission = Ov['missions'][number]
export type Tone = 'green' | 'amber' | 'neutral' | 'red'

const ms = (iso: string) => new Date(iso).getTime()

/** A mission's live class against the clock. */
export function liveClock(m: Pick<OvMission, 'live_at' | 'duration_min'>, now: number) {
  const start = m.live_at ? ms(m.live_at) : null
  const end = start === null ? null : start + m.duration_min * 60_000
  return { start, end, started: start !== null && start <= now, ended: end !== null && end <= now }
}

/** Attendance is in: the server's word for it, or (an older server) a source on the mission. */
export const isRecorded = (m: Pick<OvMission, 'recorded' | 'attendance_source'>): boolean =>
  m.recorded || m.attendance_source !== null

const byNumber = (a: OvMission, b: OvMission) => a.number - b.number

/** The mission This week is about: the latest whose live class has started; before the first, the first. */
export function currentMission(o: Pick<Ov, 'missions' | 'mission_now'>, now: number): OvMission | null {
  const all = [...o.missions].sort(byNumber)
  const started = all.filter((m) => liveClock(m, now).started)
  if (started.length) {
    return started.reduce((best, m) => (ms(m.live_at!) >= ms(best.live_at!) ? m : best))
  }
  return all.find((m) => m.number === o.mission_now) ?? all[0] ?? null
}

/** The one after it: the next mission by number whose live class has not started. */
export function nextMission(o: Pick<Ov, 'missions'>, current: OvMission | null, now: number): OvMission | null {
  if (!current) return null
  return [...o.missions].sort(byNumber).find((m) => m.number > current.number && !liveClock(m, now).started) ?? null
}

/** "Mission 9 of 12" for the header: the server's numbers, or the same worked out from the missions. */
export function missionChip(o: Pick<Ov, 'missions' | 'mission_now' | 'mission_last'>, now: number): string | null {
  const at = o.mission_now ?? currentMission(o, now)?.number ?? null
  const last = o.mission_last ?? (o.missions.length ? Math.max(...o.missions.map((m) => m.number)) : null)
  if (at === null || last === null) return null
  return `Mission ${at} of ${Math.max(at, last)}`
}

/** "Mission 9 · Albums that sell · Sun 20 Dec, 8 pm"; a mission still called "Mission 9" is not named twice. */
export function missionTitle(m: Pick<OvMission, 'number' | 'title' | 'live_at'>): string {
  const own = m.title.trim()
  const named = own && own.toLowerCase() !== `mission ${m.number}`
  return [`Mission ${m.number}`, named ? own : null, m.live_at ? istWhen(m.live_at) : null].filter(Boolean).join(' · ')
}

// ── The four steps ─────────────────────────────────────────────────────

export type StepAction =
  /** Open the mission's attendance. */
  | 'attendance'
  /** Pick the Zoom file at once; the attendance opens on its preview. */
  | 'attendance_file'
  /** Ask Zoom for it now. */
  | 'zoom_now'
  | 'who_has_not'
  /** The mission's assignment, to write or edit. */
  | 'assignment'
  /** To check, on this mission. */
  | 'check'
  /** The mission itself, to set its date. */
  | 'mission'
  /** Remind everyone of today's live class from the studio's own WhatsApp number (0349). */
  | 'remind'

export interface StepButton {
  label: string
  action: StepAction
}
export interface Step {
  key: 'live' | 'attendance' | 'assignment' | 'checked'
  title: string
  sentence: string
  tone: Tone
  /** The step's one button. */
  button?: StepButton
  /** A quiet second way in (Edit, Get it now). */
  quiet?: StepButton
}

/** "8 of 14 came · 6 stayed till the end". */
export const cameWords = (m: Pick<OvMission, 'came' | 'till_end'>, students: number): string =>
  `${m.came ?? 0} of ${students} came · ${m.till_end ?? 0} stayed till the end`

/** Zoom reads this mission by itself: the studio's Zoom is on and the mission (or its batch) has a meeting. */
export const zoomReads = (o: Pick<Ov, 'zoom' | 'batch'>, m: Pick<OvMission, 'zoom_meeting_id'>): boolean =>
  o.zoom.configured && !!(m.zoom_meeting_id ?? o.batch.zoom_meeting_id)

/** Is this mission's live class today (India day) and still to start? */
const isToday = (m: OvMission | null, now: number): m is OvMission => !!m?.live_at && !liveClock(m, now).started && istDayGap(m.live_at, now) === 0

/**
 * Today's live class that has not started, and the line of This week that
 * names it (0349): the card's own Live class step before a batch's first
 * class, else the "Next: Mission N" line, because the card is about the
 * latest class that has STARTED. "Remind everyone" sits on that line.
 */
export function classToday(o: Pick<Ov, 'missions'>, current: OvMission | null, now: number): { mission: OvMission; on: 'live' | 'next' } | null {
  if (isToday(current, now)) return { mission: current, on: 'live' }
  const next = nextMission(o, current, now)
  return isToday(next, now) ? { mission: next, on: 'next' } : null
}

/** The button's words: "Remind everyone", and once some are lined up, how far it has got ("120 of 200 reminded"). */
export const remindEveryoneWords = (linedUp: number, reminded: number, students: number): string =>
  linedUp > 0 ? `${reminded} of ${Math.max(students, reminded)} reminded` : 'Remind everyone'

function liveStep(m: OvMission, now: number, remind: string | null = null): Step {
  const base = { key: 'live', title: 'Live class' } as const
  const c = liveClock(m, now)
  if (!m.live_at) return { ...base, sentence: 'No date yet', tone: 'amber', button: { label: 'Set it', action: 'mission' } }
  if (!c.started) {
    // The step's one button, and never amber: reminding is offered, not asked for.
    const button = remind && isToday(m, now) ? { button: { label: remind, action: 'remind' as const } } : {}
    return { ...base, sentence: comingWords(m.live_at, now), tone: 'neutral', ...button }
  }
  if (!c.ended) return { ...base, sentence: 'Live now', tone: 'neutral' }
  return { ...base, sentence: `Ran on ${istDayLong(m.live_at)}`, tone: 'green' }
}

function attendanceStep(o: Ov, m: OvMission, now: number): Step {
  const base = { key: 'attendance', title: 'Attendance' } as const
  const c = liveClock(m, now)
  if (!c.started) return { ...base, sentence: 'Comes in after the live class', tone: 'neutral' }
  if (m.unmatched > 0) {
    const came = m.came !== null ? `${m.came} of ${o.students} came · ` : ''
    return { ...base, sentence: `${came}${plural(m.unmatched, 'name')} to link`, tone: 'amber', button: { label: 'Link', action: 'attendance' } }
  }
  if (isRecorded(m)) return { ...base, sentence: cameWords(m, o.students), tone: 'green', button: { label: 'Open', action: 'attendance' } }
  // Marks made by hand, and nobody has said "everyone else did not come" yet.
  if (m.came !== null) return { ...base, sentence: `${m.came} marked so far`, tone: 'amber', button: { label: 'Finish', action: 'attendance' } }
  if (!c.ended) return { ...base, sentence: 'Comes in after the live class', tone: 'neutral' }
  if (zoomReads(o, m)) {
    if (m.zoom_sync_error) {
      return { ...base, sentence: `Zoom said: ${m.zoom_sync_error}`, tone: 'amber', button: { label: 'Upload Zoom file', action: 'attendance_file' } }
    }
    // The hourly read comes 30 minutes after the class; an hour and a half later it is overdue.
    if (now < c.end! + 90 * 60_000) {
      return {
        ...base,
        sentence: `Zoom will bring it in around ${istTime(c.end! + 30 * 60_000)}`,
        tone: 'neutral',
        quiet: { label: 'Get it now', action: 'zoom_now' },
      }
    }
    return { ...base, sentence: 'Not in yet', tone: 'amber', button: { label: 'Get it now', action: 'zoom_now' } }
  }
  return { ...base, sentence: 'Not in yet', tone: 'amber', button: { label: 'Upload Zoom file', action: 'attendance_file' } }
}

function assignmentStep(o: Ov, m: OvMission, now: number): Step {
  const base = { key: 'assignment', title: 'Assignment' } as const
  if (!m.work) return { ...base, sentence: 'No assignment yet', tone: 'neutral', button: { label: 'Write it', action: 'assignment' } }
  const edit: StepButton = { label: 'Edit', action: 'assignment' }
  if (!liveClock(m, now).started) return { ...base, sentence: 'Opens after the live class', tone: 'neutral', quiet: edit }
  const due = dueShort(m.work.due_at, now)
  const all = o.students > 0 && m.work.submitted >= o.students
  return {
    ...base,
    sentence: `${m.work.submitted} of ${o.students} sent${due ? ` · ${due}` : ''}`,
    tone: all ? 'green' : 'neutral',
    ...(all ? {} : { button: { label: 'Who has not', action: 'who_has_not' as const } }),
    quiet: edit,
  }
}

function checkedStep(m: OvMission, now: number): Step {
  const base = { key: 'checked', title: 'Checked' } as const
  if (!m.work || !liveClock(m, now).started) return { ...base, sentence: 'After students send', tone: 'neutral' }
  if (m.work.to_check > 0) {
    return { ...base, sentence: `${m.work.to_check} waiting for you`, tone: 'amber', button: { label: 'Check', action: 'check' } }
  }
  if (m.work.submitted === 0) return { ...base, sentence: 'Nothing sent yet', tone: 'neutral' }
  return { ...base, sentence: 'All checked', tone: 'green' }
}

/**
 * The mission's four steps. Amber is the one next thing: the first step that
 * needs the admin keeps it, a later one stays neutral with its button.
 * `remind`: what the Remind everyone button reads when the studio's number
 * can send reminders; without it (an older server, no number) there is none.
 */
export function weekSteps(o: Ov, m: OvMission, now: number, remind: string | null = null): Step[] {
  const steps = [liveStep(m, now, remind), attendanceStep(o, m, now), assignmentStep(o, m, now), checkedStep(m, now)]
  let taken = false
  return steps.map((s) => {
    if (s.tone !== 'amber') return s
    if (!taken) {
      taken = true
      return s
    }
    return { ...s, tone: 'neutral' as const }
  })
}

// ── The automatic assignment ───────────────────────────────────────────

/**
 * The assignment a mission is born with ("Mission 9 assignment", 0332) and
 * nobody has written yet. The list does not say so itself, so it is known by
 * its words: the automatic title, the automatic first line, and no checks.
 */
export function isAutomatic(a: Pick<StAssignment, 'title' | 'instructions' | 'criteria' | 'kind'>): boolean {
  return (
    a.kind === 'weekly' &&
    /^mission \d+ assignment$/i.test(a.title.trim()) &&
    a.criteria.length === 0 &&
    a.instructions.trim().startsWith('Send your work for this mission')
  )
}

// ── "Next: Mission 10 · …" ─────────────────────────────────────────────

export type NextAction = 'mission' | 'zoom' | 'assignment' | 'new_mission'
export interface NextLine {
  text: string
  /** The one thing missing before that class, when something is. */
  missing: { text: string; label: string; action: NextAction } | null
  mission: OvMission | null
}

export function nextLine(
  o: Ov,
  current: OvMission | null,
  assignments: ReadonlyArray<StAssignment> | undefined,
  now: number,
): NextLine | null {
  if (!current) return null
  const next = nextMission(o, current, now)
  if (!next) {
    // The batch plans more missions than have been made: the course cannot finish without them.
    if (o.course.planned > o.course.made && o.course.made > 0) {
      const n = Math.max(...o.missions.map((m) => m.number)) + 1
      return { text: `Next: Mission ${n} has not been made yet`, missing: { text: 'Not made yet', label: 'Add it', action: 'new_mission' }, mission: null }
    }
    return null
  }
  const text = `Next: ${missionTitle(next)}`
  const own = next.work ? assignments?.find((a) => a.id === next.work!.id) : undefined
  const missing: NextLine['missing'] = !next.live_at
    ? { text: 'No date yet', label: 'Set it', action: 'mission' }
    : !(next.join_url ?? o.batch.join_url)
      ? { text: 'No Zoom link', label: 'Add', action: 'zoom' }
      : own && isAutomatic(own)
        ? { text: 'The assignment is still the automatic one', label: 'Write it', action: 'assignment' }
        : null
  return { text, missing, mission: next }
}

// ── Once the course has run ────────────────────────────────────────────

/**
 * "The course has ended: 9 graduated · 3 still to send · 1 waits for the
 * last class’s attendance · 2 waiting for you". A student whose certificate
 * waits only for the last class to be counted has nothing left to send, and
 * is said so, not counted among those who have.
 */
export function endedWords(o: Pick<Ov, 'students' | 'graduation'>): string {
  const g = o.graduation
  const counting = Math.max(0, g.counting)
  const still = Math.max(0, o.students - g.graduated - g.waiting - counting)
  const parts = [
    `${g.graduated} graduated`,
    still > 0 ? `${still} still to send` : null,
    counting > 0 ? `${counting} ${counting === 1 ? 'waits' : 'wait'} for the last class’s attendance` : null,
    g.waiting > 0 ? `${g.waiting} waiting for you` : null,
  ].filter(Boolean)
  return `The course has ended: ${parts.join(' · ')}`
}

// ── Needs you ──────────────────────────────────────────────────────────

export type NeedGo =
  | { to: 'settings'; section: 'list' | 'certificate' }
  | { to: 'attendance'; mission: number | null }
  | { to: 'check' }
  | { to: 'students'; show: 'ready' | 'unpaid' | 'self,unpaid' }
  | { to: 'at_risk' }

export interface NeedRow {
  key: string
  text: string
  /** Red only for a real problem (the student list cannot be read). */
  tone: 'red' | 'neutral'
  label: string
  go: NeedGo
}

const missionsWords = (nums: ReadonlyArray<number>): string =>
  nums.length === 1 ? `Mission ${nums[0]}` : `Missions ${listWords(nums)}`

const sentenceEnd = (s: string) => s.trim().replace(/[.\s]+$/, '')

/** One thing that needs the admin, as a sentence and one button. */
export function needRow(n: StNeed): NeedRow {
  const students = plural(n.count, 'student')
  switch (n.kind) {
    case 'list_error':
      return {
        key: 'list_error',
        text: `The student list could not be read${n.reason ? `: ${sentenceEnd(n.reason)}` : ''}`,
        tone: 'red',
        label: 'Open the list',
        go: { to: 'settings', section: 'list' },
      }
    case 'no_attendance':
      return {
        key: 'no_attendance',
        text: n.missions.length
          ? `${missionsWords(n.missions)} ${n.missions.length === 1 ? 'has' : 'have'} no attendance yet`
          : `${plural(n.count, 'mission')} ${n.count === 1 ? 'has' : 'have'} no attendance yet`,
        tone: 'neutral',
        label: 'Add it',
        go: { to: 'attendance', mission: n.missions[0] ?? null },
      }
    case 'to_link':
      return {
        key: 'to_link',
        text: `${plural(n.count, 'name')} to link${n.missions.length ? ` in ${missionsWords(n.missions)}` : ''}`,
        tone: 'neutral',
        label: 'Link',
        go: { to: 'attendance', mission: n.missions[0] ?? null },
      }
    case 'to_check':
      return {
        key: 'to_check',
        text: `${plural(n.count, 'send')} waiting for you${n.days && n.days >= 1 ? ` · the oldest for ${plural(n.days, 'day')}` : ''}`,
        tone: 'neutral',
        label: 'Check',
        go: { to: 'check' },
      }
    case 'finished':
      if (n.reason === 'design') {
        return {
          key: 'finished:design',
          text: `${students} finished. Look at the certificate once, then give ${n.count === 1 ? 'it' : 'them'}.`,
          tone: 'neutral',
          label: 'Open the certificate',
          go: { to: 'settings', section: 'certificate' },
        }
      }
      if (n.reason === 'name') {
        // The list gave them no name, and none is printed under its stand-in: each is named in their own drawer.
        return {
          key: 'finished:name',
          text: `${students} finished and ${n.count === 1 ? 'has' : 'have'} no name yet`,
          tone: 'neutral',
          label: n.count === 1 ? 'See who' : 'See them',
          go: { to: 'students', show: 'ready' },
        }
      }
      if (n.reason === 'unpaid') {
        return {
          key: 'finished:unpaid',
          text: `${students} finished and ${n.count === 1 ? 'is' : 'are'} not marked paid`,
          tone: 'neutral',
          label: n.count === 1 ? 'See who' : 'See them',
          go: { to: 'students', show: 'ready' },
        }
      }
      return {
        key: `finished:${n.reason ?? 'coach'}`,
        text: `${students} finished. Give ${n.count === 1 ? 'the certificate' : 'their certificates'}.`,
        tone: 'neutral',
        label: n.count === 1 ? 'Give the certificate' : 'Give certificates',
        go: { to: 'students', show: 'ready' },
      }
    case 'at_risk':
      return {
        key: 'at_risk',
        text: `${students} missed the last two live classes`,
        tone: 'neutral',
        label: n.count === 1 ? 'Nudge' : 'Nudge them',
        go: { to: 'at_risk' },
      }
    case 'self_joined':
      return {
        key: 'self_joined',
        text: `${plural(n.count, 'person', 'people')} joined by themselves this week`,
        tone: 'neutral',
        label: n.count === 1 ? 'See who' : 'See them',
        // The ones the sentence is about: joined by themselves and still to be marked paid, not everyone unpaid.
        go: { to: 'students', show: 'self,unpaid' },
      }
  }
}

/**
 * The card already says it: a need that is only about the mission on the card
 * is not said twice, nor are the certificates the "course has ended" card
 * offers to give.
 */
function onCard(n: StNeed, card: OvMission | 'ended' | null): boolean {
  if (!card) return false
  if (card === 'ended') return n.kind === 'finished'
  const onlyThis = n.missions.length === 1 && n.missions[0] === card.number
  if (n.kind === 'to_check') return (card.work?.to_check ?? 0) === n.count
  if (n.kind === 'to_link') return onlyThis && card.unmatched === n.count
  if (n.kind === 'no_attendance') return onlyThis
  return false
}

/**
 * The first four, and how many more wait behind "2 more". `card` is the
 * mission whose steps are on screen (or 'ended', once the course has run):
 * what the card already asks for is left out.
 */
export function needRows(needs: ReadonlyArray<StNeed>, all: boolean, card: OvMission | 'ended' | null = null): { rows: NeedRow[]; more: number; total: number } {
  const rows = needs.filter((n) => n.count > 0 && !onCard(n, card)).map(needRow)
  if (all || rows.length <= 4) return { rows, more: 0, total: rows.length }
  return { rows: rows.slice(0, 4), more: rows.length - 4, total: rows.length }
}

// ── Graduation, in one line ────────────────────────────────────────────

export interface GraduationLine {
  /** "2 graduated · 4 are one or two assignments away · 3 behind". */
  counts: string
  /** The rule, as the batch has it. */
  rule: string
  /** While the course runs: "Certificates start after Mission 12 · Sun 10 Jan". */
  starts: string | null
}

/** Null while the server has no graduation rule to tell (it has not been updated yet). */
export function graduationLine(o: Pick<Ov, 'graduation' | 'course' | 'mission_last'>): GraduationLine | null {
  const g = o.graduation
  if (!g.rule) return null
  const parts = [
    g.graduated > 0 ? `${g.graduated} graduated` : null,
    g.close > 0 ? `${g.close} ${g.close === 1 ? 'is' : 'are'} one or two assignments away` : null,
    g.behind > 0 ? `${g.behind} behind` : null,
  ].filter(Boolean)
  const allMade = o.course.made >= o.course.planned
  const starts = o.course.done
    ? null
    : allMade && o.mission_last !== null
      ? `Certificates start after Mission ${o.mission_last}${o.course.last_live_at ? ` · ${istDayLong(o.course.last_live_at)}` : ''}`
      : 'Certificates start after the last live class'
  // Students who have finished and wait for their certificate are told under Needs you, with the button.
  return { counts: parts.length ? parts.join(' · ') : g.waiting > 0 ? `${g.waiting} finished` : 'Nobody has graduated yet', rule: g.rule, starts }
}

// ── A batch still being set up ─────────────────────────────────────────

export type SetupKey = 'students' | 'zoom' | 'certificate' | 'join'
export interface SetupStep {
  key: SetupKey
  title: string
  sentence: string
  done: boolean
  label: string
}

/** The four things a new batch needs, each staying until it is done. */
export function setupSteps(o: Pick<Ov, 'students' | 'linked' | 'batch' | 'graduation'>): SetupStep[] {
  const steps: SetupStep[] = [
    {
      key: 'students',
      title: 'Add students',
      sentence: o.students > 0 ? `${plural(o.students, 'student')} in the batch` : 'Nobody is in the batch yet',
      done: o.students > 0,
      label: 'Add students',
    },
    {
      key: 'zoom',
      title: 'Set the weekly Zoom',
      sentence: o.batch.join_url ? 'Every live class uses the batch’s Zoom link' : 'One Zoom link for every live class',
      done: !!o.batch.join_url || !!o.batch.zoom_meeting_id,
      label: 'Set it',
    },
    {
      key: 'certificate',
      title: 'Design the certificate',
      sentence: o.batch.certificate_saved ? 'Saved' : 'Certificates are given only after you have looked at it once',
      done: o.batch.certificate_saved,
      label: 'Design it',
    },
    {
      key: 'join',
      title: 'Share the join link',
      sentence: o.linked > 0 ? `${plural(o.linked, 'student')} signed in` : 'Students open the app with it',
      done: o.linked > 0,
      label: 'Copy the link',
    },
  ]
  // An older server knows no certificates yet: leave that step out.
  return o.graduation.rule ? steps : steps.filter((s) => s.key !== 'certificate')
}

/**
 * Still being set up: nothing has run yet (or nobody is in it) and a set-up
 * step is left. Once a live class has started, the week's card takes over.
 */
export function settingUp(o: Ov, now: number): boolean {
  if (o.batch.status === 'finished' || o.batch.status === 'archived') return false
  const left = setupSteps(o).some((s) => !s.done)
  const started = o.missions.some((m) => liveClock(m, now).started)
  return left && (!started || o.students === 0)
}

// ── A row on Missions ──────────────────────────────────────────────────

export interface MissionLine {
  /** What came before the sent count: "8 came", "Attendance not in yet", "In 5 days". */
  lead: string
  leadTone: Tone
  /** "7 of 14 sent": drawn as the button that opens Who has not. */
  sent: string | null
  /** "due Thu" before the deadline, "was due Thu" after (a late send is still taken). */
  due: string | null
}

export function missionLine(m: OvMission, students: number, now: number): MissionLine {
  const c = liveClock(m, now)
  if (!m.live_at) return { lead: 'No date yet', leadTone: 'amber', sent: null, due: null }
  if (!c.started) return { lead: comingWords(m.live_at, now), leadTone: 'neutral', sent: null, due: null }
  const lead = m.unmatched > 0
    ? `${m.came ?? 0} came · ${plural(m.unmatched, 'name')} to link`
    : isRecorded(m) || m.came !== null
      ? `${m.came ?? 0} came`
      : c.ended
        ? 'Attendance not in yet'
        : 'Live now'
  const leadTone: Tone = m.unmatched > 0 || (c.ended && !isRecorded(m)) ? 'amber' : 'neutral'
  if (!m.work) return { lead, leadTone, sent: null, due: null }
  const open = !!m.work.due_at && ms(m.work.due_at) > now
  return {
    lead,
    leadTone,
    sent: `${m.work.submitted} of ${students} sent`,
    due: m.work.due_at ? `${open ? 'due' : 'was due'} ${istWeekday(m.work.due_at)}` : null,
  }
}

/** When a new mission would run: a week after the last live class, at the same India time. */
export function nextLiveGuess(missions: ReadonlyArray<Pick<OvMission, 'live_at'>>): string | null {
  const times = missions.map((m) => m.live_at).filter((x): x is string => !!x).map(ms)
  if (!times.length) return null
  return new Date(Math.max(...times) + 7 * 86_400_000).toISOString()
}

/** The meeting ID inside a Zoom join link ("…/j/81234567890?pwd=…"), or null when it holds none. */
export function zoomIdFromLink(link: string): string | null {
  const hit = /\/j\/(\d{9,12})(?:\D|$)/.exec(link.trim())
  return hit ? hit[1]! : null
}

/** Said before anything is removed that students may be waiting on: once it is gone they may have sent everything. */
const THEN_CERTIFICATES = ' Students who have then sent everything get their certificates.'

/**
 * Would a certificate go out by itself the moment a student has everything
 * sent? Only when the batch gives them by itself, its certificate has been
 * looked at and saved, and the course has run (a batch marked finished
 * counts as run). The server holds every certificate back on the same three;
 * while one is missing, removing an assignment gives nobody anything, and
 * the question must not say it does.
 */
export const certificatesGoOut = (o: Pick<Ov, 'batch' | 'course'>): boolean =>
  o.batch.settings.graduation.auto_issue && o.batch.certificate_saved && o.course.done

/** What goes with a mission, said before it is removed. `givesNow`: see `certificatesGoOut`. */
export function removeMissionWords(m: Pick<OvMission, 'work'>, givesNow: boolean): string {
  const sends = m.work?.submitted ?? 0
  const what =
    sends > 0
      ? `its attendance, its assignment and ${sends === 1 ? '1 student’s' : `${sends} students’`} sent work`
      : m.work
        ? 'its attendance and its assignment'
        : 'its attendance'
  return `This takes away ${what}.${givesNow && m.work ? THEN_CERTIFICATES : ''}`
}

/**
 * What goes with an assignment, said before it is removed. With one fewer to
 * send, students who lacked only this one graduate at once when the batch
 * can give certificates now (`certificatesGoOut`), and a certificate given
 * is kept: the question says so first.
 */
export function removeAssignmentWords(sends: number, givesNow: boolean): string {
  const what = sends > 0 ? `${sends === 1 ? '1 student’s' : `${sends} students’`} sent work goes with it, photos and points too.` : 'Nobody has sent anything to it yet.'
  return `${what}${givesNow ? THEN_CERTIFICATES : ''}`
}

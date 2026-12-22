/**
 * A team member's day on the phone (Phase 2), the website's StaffHome rules
 * (CLAUDE.md "A team member's Home is their day"): Today is one list in time
 * order, late first, each line with its one action; Coming up is the next 7
 * days. Dates are India dates, never the phone's UTC day.
 *
 * Plain data in, plain data out, so it is tested without React Native.
 */

export interface DaySlot {
  id: string
  start_at: string
  end_at?: string | null
  status: string
  shoot_name?: string | null
  project_name?: string | null
  location?: string | null
  map_link?: string | null
  service_name?: string | null
  response?: string | null
  arrived_at?: string | null
}

export interface DayEdit {
  id: string
  title: string
  project_name?: string | null
  status: string
  estimated_date?: string | null
  /** The day work must start to make its date (0311's planning, the editor's start-by). */
  start_by?: string | null
  started_at?: string | null
  changes_requested?: boolean | null
  done_at?: string | null
}

export interface DayTask {
  id: string
  title: string
  /** A daily task (0305): its own copy for today. */
  routine_id?: string | null
  status: string
  due_date?: string | null
  project_name?: string | null
}

export type DayAction = 'confirm' | 'reached' | 'started' | 'hand_in' | 'start_task' | 'review_task' | 'daily_done' | null

export interface DayItem {
  key: string
  kind: 'shoot' | 'edit' | 'task'
  id: string
  title: string
  line: string
  late: boolean
  /** When it sorts: the shoot's start, else the due day's start. */
  at: number
  action: DayAction
}

const IST = 'Asia/Kolkata'

/** "2026-12-15" in India for a moment. */
export function indiaDate(d: Date | number | string): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: IST, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(d))
  return parts
}

/** "4:00 pm" in India. */
export function indiaTime(iso: string): string {
  return new Intl.DateTimeFormat('en-IN', { timeZone: IST, hour: 'numeric', minute: '2-digit', hour12: true })
    .format(new Date(iso))
    .replace(/\s?([ap])\.?m\.?/i, ' $1m')
    .toLowerCase()
}

/** Whole days from today (India) to a date: 0 today, 1 tomorrow, -2 two days late. */
export function daysFrom(today: string, date: string): number {
  return Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000)
}

/** "Due today", "Due tomorrow", "4 days left", "2 days late" (shared/ui/days-left.ts on the website). */
export function dueWords(today: string, date: string | null | undefined): string | null {
  if (!date) return null
  const n = daysFrom(today, date.slice(0, 10))
  if (n === 0) return 'Due today'
  if (n === 1) return 'Due tomorrow'
  if (n > 1) return `${n} days left`
  return n === -1 ? '1 day late' : `${-n} days late`
}

const DONE_EDIT = new Set(['delivered', 'approved', 'client_approved', 'completed', 'done', 'with_client'])
const DONE_TASK = new Set(['completed', 'cancelled'])

function slotItem(s: DaySlot, today: string, now: number): DayItem | null {
  if (s.status !== 'booked') return null
  const day = indiaDate(s.start_at)
  const n = daysFrom(today, day)
  if (n < 0) return null
  const what = s.shoot_name ?? 'Shoot'
  const where = [s.project_name, s.location].filter(Boolean).join(' · ')
  const hours = `${indiaTime(s.start_at)}${s.end_at ? `–${indiaTime(s.end_at)}` : ''}`
  // "I've reached" only for a shoot they said yes to, today, that has not
  // ended (the server refuses the rest); a shoot they declined has no button.
  const ended = !!s.end_at && Date.parse(s.end_at) < now
  const action: DayAction =
    s.response === 'declined' ? null : s.response !== 'confirmed' ? 'confirm' : n === 0 && !s.arrived_at && !ended ? 'reached' : null
  return {
    key: `shoot:${s.id}`,
    kind: 'shoot',
    id: s.id,
    title: `${what}${s.service_name ? ` · ${s.service_name}` : ''}`,
    line: [s.response === 'declined' ? "You said you can't make it" : null, n === 0 ? hours : `${n === 1 ? 'Tomorrow' : new Intl.DateTimeFormat('en-IN', { timeZone: IST, weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(s.start_at))}, ${hours}`, where, s.arrived_at ? 'Reached' : null]
      .filter(Boolean)
      .join(' · '),
    late: false,
    at: Date.parse(s.start_at),
    action,
  }
}

function editItem(e: DayEdit, today: string): DayItem | null {
  if (e.done_at || DONE_EDIT.has(e.status)) return null
  const due = e.estimated_date?.slice(0, 10) ?? null
  const startBy = e.start_by?.slice(0, 10) ?? null
  const started = !!e.started_at || e.status === 'in_progress' || e.status === 'review'
  const base = { key: `edit:${e.id}`, kind: 'edit' as const, id: e.id, title: e.title }
  // Handed in and waiting for the manager: nothing to press until it comes back.
  const waiting = e.status === 'review' && !e.changes_requested
  const action: DayAction = waiting ? null : started ? 'hand_in' : 'started'
  const at = (d: string) => Date.parse(`${d}T12:00:00+05:30`)
  const late = (d: string) => daysFrom(today, d) < 0
  // The website's order (features/dashboard/today.ts): sent back, late to start, due; then the week's.
  if (e.changes_requested) return { ...base, line: [e.project_name, 'Sent back for changes'].filter(Boolean).join(' · '), late: false, at: at(today), action: 'hand_in' }
  if (!started && startBy && daysFrom(today, startBy) <= 0) {
    const ref = due ?? startBy
    return { ...base, line: [e.project_name, `Start · ${dueWords(today, ref)?.replace(/^Due /, '') ?? ''}`].filter(Boolean).join(' · '), late: late(ref), at: at(late(ref) ? ref : today), action }
  }
  if (due && daysFrom(today, due) <= 7) return { ...base, line: [e.project_name, dueWords(today, due)].filter(Boolean).join(' · '), late: late(due), at: at(due), action }
  if (!started && startBy && daysFrom(today, startBy) <= 7) return { ...base, line: [e.project_name, (daysFrom(today, startBy) === 1 ? 'Start tomorrow' : `Start in ${daysFrom(today, startBy)} days`)].filter(Boolean).join(' · '), late: false, at: at(startBy), action }
  return null
}

/**
 * A task's one button, as the website has it (StaffHome TaskAction): a daily
 * task is Done in one tap; a task to do is started; one in progress is sent
 * for review -- whoever gave it marks it done, so "completed" is never sent
 * (the server refuses it). In review or blocked there is nothing to press.
 */
export function taskAction(t: Pick<DayTask, 'status' | 'routine_id'>): DayAction {
  if (t.routine_id) return 'daily_done'
  if (t.status === 'to_do') return 'start_task'
  return t.status === 'in_progress' ? 'review_task' : null
}

function taskItem(t: DayTask, today: string): DayItem | null {
  if (DONE_TASK.has(t.status)) return null
  // A task with no date is in My work, not on the day.
  const due = t.due_date?.slice(0, 10) ?? null
  if (!due) return null
  return {
    key: `task:${t.id}`,
    kind: 'task',
    id: t.id,
    title: t.title,
    line: [t.project_name, dueWords(today, due)].filter(Boolean).join(' · '),
    late: daysFrom(today, due) < 0,
    at: Date.parse(`${due}T12:00:00+05:30`),
    action: taskAction(t),
  }
}

/**
 * Today: what is late, what is today's (shoots, and work due today or with no
 * date), in that order; then Coming up: the next 7 days.
 */
export function myDay(input: { slots: DaySlot[]; edits: DayEdit[]; tasks: DayTask[] }, now = Date.now()): { today: DayItem[]; coming: DayItem[] } {
  const today = indiaDate(now)
  const all = [
    ...input.slots.map((s) => slotItem(s, today, now)),
    ...input.edits.map((e) => editItem(e, today)),
    ...input.tasks.map((t) => taskItem(t, today)),
  ].filter((x): x is DayItem => !!x)
  const dayOf = (i: DayItem) => indiaDate(i.at)
  const todays = all.filter((i) => i.late || daysFrom(today, dayOf(i)) <= 0)
  const coming = all.filter((i) => !i.late && daysFrom(today, dayOf(i)) > 0 && daysFrom(today, dayOf(i)) <= 7)
  const order = (a: DayItem, b: DayItem) => Number(b.late) - Number(a.late) || a.at - b.at
  return { today: todays.sort(order), coming: coming.sort(order) }
}

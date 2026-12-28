import type { TransactionSql } from 'postgres'
import {
  REMINDER_LIMITS,
  assignmentCalled,
  assignmentKey,
  assignmentWords,
  atRisk,
  atRiskKey,
  atRiskReminderWords,
  classKey,
  classWords,
  indiaDayOf,
  indiaHour,
  leaveTimes,
  reminderLink,
  sendPath,
  waNumber,
  type ReminderKind,
} from '@ipc/domain'
import type { StRemindRequest, StReminderState, StReminderSwitches } from '@ipc/contracts'
import type { Env } from '../../context'
import { indiaMidnight } from './limits'
import { reminderWords, scoreBatch, type BatchData, type MemberRow } from './shared'
import { dueOf, isOpen, pendingForAssignment } from './work'

/**
 * WhatsApp reminders to a batch's students (part 3, 0349): who gets one, and
 * lining it up. Nothing here sends: a reminder is a row of st_reminders, and
 * the five-second tick (./reminder-sender.ts) sends them one at a time on the
 * studio's own pause, after looking at each again (./reminders-look.ts).
 *
 * No login may read st_reminders or company_whatsapp, so everything here runs
 * as the service, after the route has read the batch as the signed-in person.
 * Every statement names the studio, and the batch wherever the rule is about
 * one batch (a STOP and "two assignment reminders a day" are about a number,
 * whichever batch's row carries it).
 */

// ── the words an admin reads when somebody is left out ─────────────────
export const NO_NUMBER = 'No mobile number'
export const STOPPED = 'Asked for no WhatsApp reminders'
/** Never a word about payment: this also covers a student who has not paid. */
export const CANNOT_OPEN = 'Cannot open the app yet'
export const NOT_RUNNING = 'The batch is not Running'
export const REMOVED = 'Removed from the batch'
export const TWO_TODAY = `Already reminded about ${REMINDER_LIMITS.assignmentsADay} assignments today`
export const PRESS_FULL = `Only ${REMINDER_LIMITS.press} go at a time; send again for the rest`
export const DAY_FULL = `Today's limit of ${REMINDER_LIMITS.day} reminders is reached`
export const TOO_LATE = 'Would not reach them in time'
/** Kept on the row of a student the scheduler left out for the day's limit; `today.left_out` counts these. */
export const DAY_FULL_NOTE = `The day's limit of ${REMINDER_LIMITS.day} was reached`
export const STOPPED_NOTE = 'Stopped'

const SIX_HOURS = 6 * 3_600_000
const TWO_HOURS = 2 * 3_600_000
const ms = (at: string | number): number => (typeof at === 'number' ? at : new Date(at).getTime())

/** Where a student's link opens: the app's own address. */
export const appOrigin = (env: Pick<Env, 'APP_URL'>): string => env.APP_URL || 'https://studioautopilot.in'

// ── the studio's number ────────────────────────────────────────────────

export interface Studio {
  provider: 'meta' | 'wasender'
  status: string
  last_error: string | null
  display_phone: string | null
  /** The studio's own pause between two messages, in seconds. */
  min: number
  max: number
  next_send_at: string | null
  /** Its plan lets a Wasender number send (0347). */
  can: boolean
}

/**
 * The studio's WhatsApp number, without its secrets. `lock`: taken `for
 * update`, so two Sends, or a Send and the scheduler, count the day's
 * reminders one after the other and cannot both slip under the limit.
 */
export async function studioOf(sql: TransactionSql, companyId: string, lock = false): Promise<Studio | null> {
  const [w] = await sql<Studio[]>`
    select provider, status, last_error, display_phone, crew_gap_min_s as min, crew_gap_max_s as max, next_send_at,
           company_can_wasender(company_id) as can
      from company_whatsapp where company_id = ${companyId} ${lock ? sql`for update` : sql``}`
  return w ?? null
}

/** Why reminders cannot go from this number, or null when they can. */
export function whyNot(w: Studio | null): NonNullable<StReminderState['why']> | null {
  if (!w) return 'no_number'
  if (w.provider !== 'wasender') return 'official'
  if (!w.can) return 'plan'
  return w.status === 'connected' ? null : 'not_sending'
}

// ── who gets one ───────────────────────────────────────────────────────

export interface LeftOut {
  name: string
  reason: string
}

/** One reminder to line up: for whom, its key, the words as they read now, and when it is no use any more. */
export interface Candidate {
  member_id: string
  name: string
  /** Ten digits, as the tracker keeps a number. */
  phone: string
  key: string
  /** The scheduler's row for "left out by the day's limit", when the key itself must stay free for another day. */
  full_key?: string
  body: string
  expires_at: number
  mission_id: string | null
  assignment_id: string | null
  target_at: string | null
}

interface Facts {
  /** Zoom saw them at a class. */
  seen: Set<string>
  /** They hold a certificate (one taken back still opens the app, as st_sign_in has it). */
  certified: Set<string>
}

export const factsOf = (d: Pick<BatchData, 'attendance' | 'certificates'>): Facts => ({
  seen: new Set(d.attendance.filter((a) => a.member_id && (a.minutes > 0 || a.stayed_to_end)).map((a) => a.member_id!)),
  certified: new Set(d.certificates.map((c) => c.member_id)),
})

/** Could this student sign in to the app today? st_sign_in's own test (0344): a link they cannot open helps nobody. */
export const opensApp = (d: Pick<BatchData, 'batch'>, f: Facts, m: Pick<MemberRow, 'id' | 'paid'>): boolean =>
  d.batch.open_signin || m.paid || f.seen.has(m.id) || f.certified.has(m.id)

/**
 * May a reminder go to this number with nobody pressing? Only one the studio
 * has reason to believe is the student's: paid, seen by Zoom, or signed in
 * from a number the studio itself put on the list. A number typed on the
 * join link proves nothing about whose it is.
 */
export const byItselfOk = (f: Facts, m: Pick<MemberRow, 'id' | 'paid' | 'linked_at' | 'source'>): boolean =>
  m.paid || f.seen.has(m.id) || (!!m.linked_at && m.source !== 'self')

/** The numbers among these that said STOP, or that an admin stopped, on ANY row of the studio (another batch, a removed one). */
export async function stoppedNumbers(sql: TransactionSql, companyId: string, phones: string[]): Promise<Set<string>> {
  if (!phones.length) return new Set()
  const rows = await sql<{ phone_norm: string }[]>`
    select distinct phone_norm from st_members
     where company_id = ${companyId} and no_reminders_at is not null and phone_norm = any(${phones}::text[])`
  return new Set(rows.map((r) => r.phone_norm))
}

/**
 * Of these students, who may be written to and who may not, with the reason
 * the admin reads. `byItself`: nobody pressed, so the narrower test applies
 * too (those it leaves out are told to nobody: no one is there to read it).
 */
export async function sift(
  sql: TransactionSql,
  d: BatchData,
  people: MemberRow[],
  byItself: boolean,
): Promise<{ ok: MemberRow[]; left: LeftOut[] }> {
  const f = factsOf(d)
  const stopped = await stoppedNumbers(sql, d.batch.company_id, [...new Set(people.map((m) => m.phone_norm).filter((p): p is string => !!p))])
  const ok: MemberRow[] = []
  const left: LeftOut[] = []
  for (const m of people) {
    const reason = m.archived_at
      ? REMOVED
      : !m.phone_norm || !waNumber(m.phone_norm)
        ? NO_NUMBER
        : stopped.has(m.phone_norm)
          ? STOPPED
          : !opensApp(d, f, m)
            ? CANNOT_OPEN
            : null
    if (reason) left.push({ name: m.name, reason })
    else if (!byItself || byItselfOk(f, m)) ok.push(m)
  }
  return { ok, left }
}

const byName = (a: { name: string }, b: { name: string }) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)

/** How many of the last two classes a student missed have a recording: the words speak of them only then. */
export function recordingsMissed(d: Pick<BatchData, 'missions'>, missions: ReadonlyArray<{ mission_id: string; state: string }>): number {
  const lastTwo = missions.filter((m) => m.state === 'missed').slice(-2).map((m) => m.mission_id)
  return d.missions.filter((m) => lastTwo.includes(m.id) && !!m.recording_url).length
}

type Ask = Pick<StRemindRequest, 'kind' | 'mission_id' | 'assignment_id' | 'member_ids'>

/**
 * Who a pressed Send would write to, and the words for each. `d` is the batch
 * as the signed-in person may read it, loaded with its removed students (so
 * one named by an old page is told apart from a stranger). `error`: the ask
 * itself cannot be met (422).
 */
export async function pressAudience(
  sql: TransactionSql,
  d: BatchData,
  ask: Ask,
  now: number,
  origin: string,
): Promise<{ error: string } | { candidates: Candidate[]; left_out: LeftOut[] }> {
  const here = d.members.filter((m) => !m.archived_at)
  const named = ask.member_ids ? new Set(ask.member_ids) : null
  if (named && [...named].some((id) => !d.members.some((m) => m.id === id))) return { error: 'One of those students is not in this batch.' }
  const home = reminderLink(origin, d.batch.join_code)
  const until = now + SIX_HOURS
  const words = reminderWords(d.batch.reminder_words)

  let base: MemberRow[]
  let make: (m: MemberRow) => Omit<Candidate, 'member_id' | 'name' | 'phone'>
  let notOne: string
  if (ask.kind === 'class') {
    const mission = d.missions.find((x) => x.id === ask.mission_id)
    if (!mission) return { error: 'That class is not in this batch.' }
    if (!mission.live_at) return { error: 'This class has no time yet.' }
    const liveAt = mission.live_at
    if (ms(liveAt) <= now) return { error: 'This class has already started.' }
    // The words say "is today at 8 pm".
    if (indiaDayOf(liveAt) !== indiaDayOf(now)) return { error: 'A class reminder goes on the day of the class.' }
    base = here
    notOne = REMOVED
    const about = { number: mission.number, title: mission.title, liveAt, joinUrl: mission.join_url ?? d.batch.join_url, link: home }
    make = (m) => ({
      key: classKey(mission.id, liveAt),
      body: classWords(m.name, about, false, words),
      // A class reminder is no use once the class has begun.
      expires_at: Math.min(until, ms(liveAt)),
      mission_id: mission.id,
      assignment_id: null,
      target_at: liveAt,
    })
  } else if (ask.kind === 'assignment') {
    const a = d.assignments.find((x) => x.id === ask.assignment_id)
    if (!a) return { error: 'That assignment is not in this batch.' }
    if (!isOpen(d, a, now)) return { error: 'This assignment is not open yet.' }
    const pending = new Map((await pendingForAssignment(sql, a.id)).map((p) => [p.member_id, p.state]))
    base = here.filter((m) => pending.has(m.id))
    notOne = 'Has sent it'
    const number = a.mission_id ? (d.missions.find((x) => x.id === a.mission_id)?.number ?? null) : null
    const about = { what: assignmentCalled(number, a.title), link: reminderLink(origin, d.batch.join_code, sendPath(a.id)) }
    make = (m) => ({
      key: assignmentKey(a, indiaDayOf(now)),
      // Each student's own deadline: a late joiner's is later than everyone else's.
      body: assignmentWords(m.name, pending.get(m.id) === 'needs_redo' ? 'redo' : 'none', { ...about, dueAt: dueOf(d, a, m.created_at) }, now, false, words),
      expires_at: until,
      mission_id: a.mission_id,
      assignment_id: a.id,
      target_at: null,
    })
  } else {
    const risk = new Map(
      scoreBatch(d, now)
        .filter((s) => !s.certificate && atRisk(s.progress))
        .map((s) => [s.member.id, recordingsMissed(d, s.progress.missions)]),
    )
    base = here.filter((m) => risk.has(m.id))
    notOne = 'Not at risk now'
    make = (m) => ({
      key: atRiskKey({ batchId: d.batch.id, day: indiaDayOf(now) }),
      body: atRiskReminderWords(m.name, d.batch.program_name, risk.get(m.id) ?? 0, home, false, words),
      expires_at: until,
      mission_id: null,
      assignment_id: null,
      target_at: null,
    })
  }

  const left: LeftOut[] = []
  if (named) {
    const inBase = new Set(base.map((m) => m.id))
    for (const m of d.members) if (named.has(m.id) && !inBase.has(m.id)) left.push({ name: m.name, reason: m.archived_at ? REMOVED : notOne })
    base = base.filter((m) => named.has(m.id))
  }
  base = [...base].sort(byName)
  // Students of a batch that is not Running cannot open the app, and the last look would stop every one.
  if (d.batch.status !== 'active') return { candidates: [], left_out: [...left, ...base.map((m) => ({ name: m.name, reason: NOT_RUNNING }))] }
  const who = await sift(sql, d, base, false)
  return {
    candidates: who.ok.map((m) => ({ member_id: m.id, name: m.name, phone: m.phone_norm!, ...make(m) })),
    left_out: [...left, ...who.left],
  }
}

// ── lining them up ─────────────────────────────────────────────────────

export interface QueueAsk {
  companyId: string
  batchId: string
  kind: ReminderKind
  /** In the order they should go; whoever does not fit is left out from the end. */
  candidates: Candidate[]
  /** Who pressed Send; null = it goes by itself. */
  by: string | null
  now: number
  /** Write nothing: answer what a Send would do. */
  dry?: boolean
}

export interface Queued {
  queued: number
  already: number
  left_out: LeftOut[]
  sample: string | null
  first_at: string | null
  last_at: string | null
  /** Set when nothing could be lined up because of the studio's number. */
  why: StReminderState['why']
  /** By itself: how many were left out for the day's limit (each is kept as a skipped row). */
  limited: number
}

interface Before {
  member_id: string
  dedupe_key: string
  status: string
  mission_id: string | null
  assignment_id: string | null
  today: boolean
}

const COUNTED = new Set(['queued', 'sending', 'sent', 'failed'])

/** Is this earlier row about the same thing? class: the same class at the same time; assignment: the same one; at risk: the batch. */
const sameTarget = (kind: ReminderKind, r: Before, c: Candidate): boolean =>
  kind === 'class'
    ? r.dedupe_key === c.key
    : kind === 'assignment'
      ? (!!c.assignment_id && r.assignment_id === c.assignment_id) || (!!c.mission_id && r.mission_id === c.mission_id)
      : true

/**
 * Would a pressed reminder leaving at `t` still go? Before it expires, and
 * inside the hours the sender keeps: any hour for two hours after the press,
 * then only 8 am to 9 pm India time (st_reminders_claim's own rule).
 */
export const leavesInTime = (t: number, expiresAt: number, pressedAt: number): boolean =>
  t < expiresAt && (t <= pressedAt + TWO_HOURS || (indiaHour(t) >= 8 && indiaHour(t) < 21))

/**
 * Line reminders up, in ONE transaction that holds the studio's WhatsApp row:
 * today's count, the limits and the insert happen together, so a Send and the
 * scheduler can never both count 450 and both add 100.
 *
 * Never twice: a student who already has a reminder of this kind about the
 * same thing made today (waiting, sent, or tried) is "already reminded"; the
 * key (unique per student) holds it against a second process too. A pressed
 * Send that meets its own key stopped or skipped puts that row back; by
 * itself nothing is ever put back, so Stop holds.
 */
export async function queueReminders(sql: TransactionSql, ask: QueueAsk): Promise<Queued> {
  const { companyId, batchId, kind, by, now } = ask
  const out: Queued = { queued: 0, already: 0, left_out: [], sample: null, first_at: null, last_at: null, why: null, limited: 0 }
  const w = await studioOf(sql, companyId, !ask.dry && ask.candidates.length > 0)
  out.why = whyNot(w)
  // A dry run still answers for a number that is only unlinked just now: the sheet shows what would go.
  if (!w || w.provider !== 'wasender' || (out.why && !ask.dry)) return out
  if (!ask.candidates.length) return out

  const at = new Date(now).toISOString()
  const dayStart = indiaMidnight(indiaDayOf(now))
  const ids = [...new Set(ask.candidates.map((c) => c.member_id))]
  const keys = [...new Set(ask.candidates.flatMap((c) => (c.full_key ? [c.key, c.full_key] : [c.key])))]
  const [n] = await sql<{ used: number; waiting: number }[]>`
    select (select count(*)::int from st_reminders
             where company_id = ${companyId} and created_at >= ${dayStart}::timestamptz
               and status in ('queued', 'sending', 'sent', 'failed')) as used,
           (select count(*)::int from st_reminders
             where company_id = ${companyId} and status = 'queued' and expires_at > ${at}::timestamptz) as waiting`
  const before = await sql<Before[]>`
    select member_id, dedupe_key, status, mission_id, assignment_id, (created_at >= ${dayStart}::timestamptz) as today
      from st_reminders
     where company_id = ${companyId} and batch_id = ${batchId} and member_id = any(${ids}::uuid[])
       and (dedupe_key = any(${keys}::text[]) or (kind = ${kind} and created_at >= ${dayStart}::timestamptz))`
  const mine = new Map<string, Before[]>()
  for (const r of before) mine.set(r.member_id, [...(mine.get(r.member_id) ?? []), r])
  // Two assignment reminders a number a day, pressed and by itself together, in whichever batch.
  const sentTo = new Map<string, number>()
  if (kind === 'assignment') {
    const rows = await sql<{ phone: string; n: number }[]>`
      select m.phone_norm as phone, count(*)::int as n
        from st_reminders r join st_members m on m.id = r.member_id
       where r.company_id = ${companyId} and r.kind = 'assignment' and r.created_at >= ${dayStart}::timestamptz
         and r.status in ('queued', 'sending', 'sent', 'failed')
         and m.phone_norm = any(${[...new Set(ask.candidates.map((c) => c.phone))]}::text[])
       group by m.phone_norm`
    for (const r of rows) sentTo.set(r.phone, r.n)
  }

  const times = leaveTimes(ask.candidates.length, { min: w.min, max: w.max }, now, n?.waiting ?? 0, w.next_send_at ? ms(w.next_send_at) : null)
  const room = REMINDER_LIMITS.day - (n?.used ?? 0)
  const fresh: Candidate[] = []
  const back: Candidate[] = []
  const full: Candidate[] = []
  for (const c of ask.candidates) {
    const rows = mine.get(c.member_id) ?? []
    const same = rows.find((r) => r.dedupe_key === c.key)
    if ((same && COUNTED.has(same.status)) || rows.some((r) => r.today && COUNTED.has(r.status) && sameTarget(kind, r, c))) {
      out.already += 1
      continue
    }
    // By itself, a row of this key that was stopped or skipped stays so; and one left out for today's limit stays out today.
    if (!by && (same || (c.full_key && rows.some((r) => r.dedupe_key === c.full_key)))) continue
    const leave = (reason: string) => out.left_out.push({ name: c.name, reason })
    const taken = fresh.length + back.length
    if (kind === 'assignment' && (sentTo.get(c.phone) ?? 0) >= REMINDER_LIMITS.assignmentsADay) leave(TWO_TODAY)
    else if (by && taken >= REMINDER_LIMITS.press) leave(PRESS_FULL)
    else if (taken >= room) {
      leave(DAY_FULL)
      if (!by) full.push(c)
    } else if (by && !leavesInTime(times[taken]!, c.expires_at, now)) leave(TOO_LATE)
    else {
      if (same) back.push(c)
      else fresh.push(c)
      out.sample ??= c.body
      if (kind === 'assignment') sentTo.set(c.phone, (sentTo.get(c.phone) ?? 0) + 1)
    }
  }
  out.queued = fresh.length + back.length
  out.limited = full.length

  if (!ask.dry) {
    const row = (c: Candidate, status: 'queued' | 'skipped') => ({
      member_id: c.member_id,
      mission_id: c.mission_id,
      assignment_id: c.assignment_id,
      target_at: c.target_at,
      dedupe_key: status === 'skipped' ? (c.full_key ?? c.key) : c.key,
      body: c.body.slice(0, 2000),
      status,
      error: status === 'skipped' ? DAY_FULL_NOTE : null,
      expires_at: new Date(c.expires_at).toISOString(),
    })
    const shape = sql`x(member_id uuid, mission_id uuid, assignment_id uuid, target_at timestamptz, dedupe_key text, body text,
                        status text, error text, expires_at timestamptz)`
    const add = [...fresh.map((c) => row(c, 'queued')), ...full.map((c) => row(c, 'skipped'))]
    // A mission or assignment removed since the batch was read leaves its id empty; the last look then skips the row.
    const added = add.length
      ? await sql<{ status: string }[]>`
          insert into st_reminders (company_id, batch_id, member_id, kind, mission_id, assignment_id, target_at, dedupe_key, body,
                                    status, error, send_after, expires_at, created_by, created_at)
          select ${companyId}, ${batchId}, m.id, ${kind},
                 (select mi.id from st_missions mi where mi.id = x.mission_id and mi.batch_id = ${batchId}),
                 (select a.id from st_assignments a where a.id = x.assignment_id and a.batch_id = ${batchId}),
                 x.target_at, x.dedupe_key, x.body, x.status, x.error, ${at}::timestamptz, x.expires_at, ${by}::uuid, ${at}::timestamptz
            from jsonb_to_recordset(${sql.json(add as never)}::jsonb) as ${shape}
            join st_members m on m.id = x.member_id and m.batch_id = ${batchId} and m.company_id = ${companyId}
          on conflict (member_id, dedupe_key) do nothing
          returning status`
      : []
    const put = back.length
      ? await sql<{ id: string }[]>`
          update st_reminders r
             set status = 'queued', body = x.body, expires_at = x.expires_at, created_by = ${by}::uuid, created_at = ${at}::timestamptz,
                 send_after = ${at}::timestamptz, attempts = 0, error = null, sent_at = null, wa_message_id = null,
                 target_at = x.target_at,
                 mission_id = (select mi.id from st_missions mi where mi.id = x.mission_id and mi.batch_id = ${batchId}),
                 assignment_id = (select a.id from st_assignments a where a.id = x.assignment_id and a.batch_id = ${batchId})
            from jsonb_to_recordset(${sql.json(back.map((c) => row(c, 'queued')) as never)}::jsonb) as ${shape}
           where r.company_id = ${companyId} and r.batch_id = ${batchId} and r.member_id = x.member_id
             and r.dedupe_key = x.dedupe_key and r.status in ('skipped', 'cancelled')
          returning r.id`
      : []
    const went = added.filter((r) => r.status === 'queued').length
    // Fewer than asked: another Send lined the same students up in the same moment.
    out.already += fresh.length - went + (back.length - put.length)
    out.queued = went + put.length
    out.limited = added.length - went
    if (!out.queued) out.sample = null
  }
  if (out.queued) {
    out.first_at = new Date(times[0]!).toISOString()
    out.last_at = new Date(times[out.queued - 1]!).toISOString()
  }
  return out
}

// ── what the page reads, and Stop the rest ─────────────────────────────

/** The state of reminders for one batch: can they go, what went today (the studio's day), and this batch's last 24 hours. */
export async function reminderState(
  sql: TransactionSql,
  companyId: string,
  batchId: string,
  auto: StReminderSwitches,
  now: number,
): Promise<StReminderState> {
  const w = await studioOf(sql, companyId)
  const why = whyNot(w)
  const dayStart = indiaMidnight(indiaDayOf(now))
  const [today] = await sql<{ sent: number; waiting: number; did_not_go: number; left_out: number }[]>`
    select count(*) filter (where status = 'sent')::int as sent,
           count(*) filter (where status in ('queued', 'sending'))::int as waiting,
           count(*) filter (where status = 'failed')::int as did_not_go,
           count(*) filter (where status = 'skipped' and error = ${DAY_FULL_NOTE})::int as left_out
      from st_reminders where company_id = ${companyId} and created_at >= ${dayStart}::timestamptz`
  // A weekly assignment replaced by the coach's own has a new id: its reminders are still about that mission's assignment.
  const recent = await sql<StReminderState['recent']>`
    select r.member_id, r.kind, r.status, coalesce(r.sent_at, r.created_at) as at,
           case when r.status = 'failed' then coalesce(nullif(trim(r.error), ''), 'Could not send') end as why,
           case r.kind
             when 'class' then r.mission_id
             when 'assignment' then coalesce(r.assignment_id, (select a.id from st_assignments a
                                                               where a.mission_id = r.mission_id and a.batch_id = r.batch_id and a.kind = 'weekly'
                                                               order by a.created_at desc limit 1))
             else r.batch_id end as target_id
      from st_reminders r
     where r.company_id = ${companyId} and r.batch_id = ${batchId}
       and r.created_at > ${new Date(now - 24 * 3_600_000).toISOString()}::timestamptz
       and r.status in ('queued', 'sending', 'sent', 'failed')
     order by r.created_at desc, r.id
     limit 500`
  return {
    available: !why,
    why,
    reason: why === 'not_sending' ? (w?.last_error ?? null) : null,
    number: w?.display_phone ?? null,
    pause: { min: w?.min ?? 15, max: w?.max ?? 20 },
    auto,
    today: { sent: today?.sent ?? 0, waiting: today?.waiting ?? 0, did_not_go: today?.did_not_go ?? 0, left_out: today?.left_out ?? 0, limit: REMINDER_LIMITS.day },
    recent,
  }
}

/**
 * Stop the rest: every reminder of the batch still waiting (of one kind, class
 * or assignment when given), pressed or by itself. The one in the sender's hand goes.
 */
export async function stopReminders(
  sql: TransactionSql,
  companyId: string,
  batchId: string,
  kind: ReminderKind | null,
  about: { mission_id?: string | null | undefined; assignment_id?: string | null | undefined } = {},
): Promise<number> {
  const rows = await sql<{ id: string }[]>`
    update st_reminders set status = 'cancelled', error = ${STOPPED_NOTE}
     where company_id = ${companyId} and batch_id = ${batchId} and status = 'queued'
       and (${kind}::text is null or kind = ${kind})
       and (${about.mission_id ?? null}::uuid is null or mission_id = ${about.mission_id ?? null}::uuid)
       and (${about.assignment_id ?? null}::uuid is null or assignment_id = ${about.assignment_id ?? null}::uuid)
    returning id`
  return rows.length
}

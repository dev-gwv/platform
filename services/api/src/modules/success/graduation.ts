import {
  graduationOf,
  graduationStage,
  graduationWords,
  isPlaceholderName,
  workStateOf,
  type Graduation,
  type Progress,
  type WorkState,
} from '@ipc/domain'
import type { StCertificateBrief, StGraduationStage, StMember, StOverview, StStudentGraduation } from '@ipc/contracts'
import type { BatchData, CertificateRow, MemberRow, MissionRow, Scored } from './shared'
import { dueOf, isOpen, type AssignmentRow } from './work'

/**
 * Graduation as the screens read it (0344, docs/decisions/success-tracker.md):
 * the rule is the batch's own (`settings.graduation`), worked out here from
 * @ipc/domain so the admin and the student always see the same thing. Pure --
 * giving a certificate (which writes) is in `certificates.ts`.
 */

const missionNumber = (d: BatchData, a: AssignmentRow) =>
  a.mission_id ? (d.missions.find((m) => m.id === a.mission_id)?.number ?? null) : null

/** The batch's assignments in the order a student meets them: by mission, then the monthly ones by deadline. */
export function orderedAssignments(d: BatchData): AssignmentRow[] {
  return [...d.assignments].sort((a, b) => {
    const [na, nb] = [missionNumber(d, a), missionNumber(d, b)]
    if (na !== null && nb !== null) return na - nb
    if (na !== null) return -1
    if (nb !== null) return 1
    return (a.due_at ?? '').localeCompare(b.due_at ?? '') || a.created_at.localeCompare(b.created_at)
  })
}

/** Where each assignment stands for one student. */
export function workStates(d: BatchData, memberId: string): { id: string; state: WorkState }[] {
  const mine = new Map(d.submissions.filter((x) => x.member_id === memberId).map((x) => [x.assignment_id, x.status]))
  return orderedAssignments(d).map((a) => ({ id: a.id, state: workStateOf(mine.get(a.id)) }))
}

/**
 * Has the course run? Every mission the batch plans has been made and its
 * live class is over, or the batch is marked finished. Certificates are given
 * only then: a coach who adds missions week by week must not graduate a
 * student after mission 1.
 */
export function courseDone(d: Pick<BatchData, 'batch' | 'missions'>, now: number): boolean {
  if (d.batch.status === 'finished') return true
  if (!d.missions.length || d.missions.length < d.batch.mission_count) return false
  return d.missions.every((m) => !!m.live_at && new Date(m.live_at).getTime() + m.duration_min * 60_000 <= now)
}

/** The studio has saved the certificate's design at least once (it is stored empty until then). */
export const designSaved = (d: Pick<BatchData, 'batch'>): boolean => {
  const c = d.batch.certificate
  return !!c && typeof c === 'object' && Object.keys(c).length > 0
}

/** How long a finished batch still waits for the attendance of a class that has run and is not saved yet. */
const UNRECORDED_WAIT_MS = 48 * 3_600_000

/**
 * Is this class's attendance still awaited before anyone's certificate? A
 * running batch waits for every class to be recorded. A batch marked
 * finished cannot wait for ever for a class nobody records, but "never
 * recorded" and "not recorded yet" look the same the evening of the class:
 * it waits for a class that has begun, until two days after its end, and
 * only then lets it go. A class still to come when the batch was marked
 * finished is not waited for -- closing the course early is the admin's call.
 */
function attendanceAwaited(d: Pick<BatchData, 'batch'>, m: Pick<MissionRow, 'recorded' | 'live_at' | 'duration_min'>, now: number): boolean {
  if (m.recorded) return false
  if (d.batch.status !== 'finished') return true
  if (!m.live_at) return false
  const start = new Date(m.live_at).getTime()
  return start <= now && now < start + m.duration_min * 60_000 + UNRECORDED_WAIT_MS
}

/**
 * Is the attendance that decides this student's certificate all in? Only
 * asked when the rule asks for attendance. No class may still be awaited
 * (`attendanceAwaited`), and none of this student's own may still be "on
 * now" or "being counted": those are left out of their lives so far, so a
 * student who missed the last class reads 3 of 4 (75%) for two days where
 * the truth is 3 of 5 -- and a certificate, once given, is kept. Every wait
 * here ends by itself: the half hour after a class, the two days a recorded
 * one's names are being linked, the two days a finished batch gives an
 * unsaved one.
 */
function attendanceIn(d: BatchData, progress: Pick<Progress, 'missions'>, now: number): boolean {
  if (d.settings.graduation.min_attendance_pct <= 0) return true
  if (d.missions.some((m) => attendanceAwaited(d, m, now))) return false
  const recorded = new Set(d.missions.filter((m) => m.recorded).map((m) => m.id))
  return !progress.missions.some((r) => (r.state === 'live' || r.state === 'pending') && recorded.has(r.mission_id))
}

export function graduationFor(d: BatchData, member: MemberRow, progress: Pick<Progress, 'attended' | 'past' | 'missions'>, now: number): Graduation {
  return graduationOf(d.settings.graduation, {
    work: workStates(d, member.id),
    attended: progress.attended,
    lives: progress.past,
    paid: member.paid,
    course_done: courseDone(d, now) && attendanceIn(d, progress, now),
    design_saved: designSaved(d),
    // "Student 2210" is what a list wrote for a missing name: nothing is printed under it (see `waitReason`).
    named: !isPlaceholderName(member.name),
  })
}

/**
 * Everything is done and the certificate waits only for attendance to be
 * counted: every class has run, and the rule's "the course has run" is held
 * back by `attendanceIn` alone. One test for the phone ("comes once the last
 * class's attendance is counted") and for the admin's list and overview.
 */
export const isCounting = (d: Pick<BatchData, 'batch' | 'missions'>, g: Pick<Graduation, 'blocked'>, hasCertificate: boolean, now: number): boolean =>
  !hasCertificate && g.blocked === 'course' && courseDone(d, now)

/**
 * Open assignments past their deadline that are this student's to do: not
 * sent, or asked to send again. A send that waits for a check is not theirs
 * -- also when the rule asks for a pass, where it does not count as done yet
 * but the wait is the coach's.
 */
export function overdueCount(d: BatchData, memberId: string, now: number): number {
  const mine = new Map(d.submissions.filter((x) => x.member_id === memberId).map((x) => [x.assignment_id, x.status]))
  const joinedAt = d.members.find((m) => m.id === memberId)?.created_at ?? null
  return d.assignments.filter((a) => {
    const state = workStateOf(mine.get(a.id))
    const theirs = state === 'none' || state === 'redo'
    const due = dueOf(d, a, joinedAt)
    return theirs && isOpen(d, a, now) && !!due && new Date(due).getTime() < now
  }).length
}

/** A certificate that stands: given and not taken back. */
export const holds = (c: CertificateRow | null | undefined): c is CertificateRow => !!c && !c.revoked_at

export function stageOf(s: Pick<Scored, 'graduation' | 'overdue' | 'certificate'>): StGraduationStage {
  return graduationStage(s.graduation, !s.certificate ? null : s.certificate.revoked_at ? 'taken_back' : 'held', s.overdue)
}

/**
 * Why a student who has done everything has no certificate yet. `name`: the
 * list gave them none, so there is nothing to print -- the rule holds it
 * until someone types their name (on their row, or when it is given by hand)
 * or they give it themselves at their next sign-in.
 */
export function waitReason(s: Pick<Scored, 'graduation' | 'overdue' | 'certificate'>): 'name' | 'unpaid' | 'design' | 'coach' | null {
  const b = s.graduation.blocked
  return stageOf(s) === 'ready' && (b === 'name' || b === 'unpaid' || b === 'design' || b === 'coach') ? b : null
}

/**
 * The same for the student's row in the admin's list. A missing name reads
 * as "waits for you to give the certificate" there: the row's own words are
 * fixed (an older screen reads them), and giving it by hand asks the name.
 * The overview's Needs-you line says the real reason (`needsOf`).
 */
export function waitsFor(s: Pick<Scored, 'graduation' | 'overdue' | 'certificate'>): StMember['waits_for'] {
  const why = waitReason(s)
  return why === 'name' ? 'coach' : why
}

/** "9 of 12": never more done than needed, so a bar never overflows. */
export const graduationNumbers = (g: Graduation) => ({ work_done: Math.min(g.done, g.needed), work_needed: g.needed })

export function certificateBrief(c: CertificateRow): StCertificateBrief {
  return { id: c.id, number: c.number, code: c.code, name: c.name, issued_at: c.issued_at, revoked_at: c.revoked_at }
}

/**
 * What holds a student's certificate back, in the phone's words. The phone
 * never learns about payment or the design: both read as "your coach". When
 * the rule asks for a pass and everything is sent but not yet passed, there
 * is nothing left for the student to do: that reads as "being checked", not
 * as work still to send.
 */
export function studentBlocked(g: Graduation, hasCertificate: boolean, toSend: number): StStudentGraduation['blocked'] {
  // A certificate in hand (even one taken back) is the whole story.
  if (hasCertificate) return null
  // A missing name too: the coach is the one who can put it right from here.
  if (g.blocked === 'unpaid' || g.blocked === 'design' || g.blocked === 'name') return 'coach'
  if (g.blocked) return g.blocked
  return g.total > 0 && g.left > 0 && toSend === 0 ? 'checking' : null
}

/** The student's own way to graduating: what is left, what holds the certificate back, and the certificate. */
export function studentGraduation(d: BatchData, s: Scored, now: number): StStudentGraduation {
  const g = s.graduation
  const byId = new Map(d.assignments.map((a) => [a.id, a]))
  const mine = new Map(d.submissions.filter((x) => x.member_id === s.member.id).map((x) => [x.assignment_id, x.status]))
  // Only what the student can act on: not sent, or asked to send again. A send
  // that waits for a check (when the rule asks for a pass) is not theirs to do.
  const missing = g.missing
    .map((id) => byId.get(id))
    .filter((a): a is AssignmentRow => !!a)
    .map((a) => ({ a, state: workStateOf(mine.get(a.id)) }))
    .filter((x) => x.state === 'none' || x.state === 'redo')
    .map(({ a, state }) => ({
      assignment_id: a.id,
      title: a.title,
      mission_number: missionNumber(d, a),
      state: state === 'redo' ? ('redo' as const) : ('none' as const),
      open: isOpen(d, a, now),
    }))
  const blocked = studentBlocked(g, !!s.certificate, missing.length)
  return {
    total: g.total,
    done: Math.min(g.done, g.needed),
    needed: g.needed,
    left: g.left,
    pct: g.pct,
    rule: graduationWords(d.settings.graduation),
    missing,
    checking: g.checking,
    blocked,
    // "The course" also holds a certificate back while the last class is being counted for this student
    // (attendanceIn). The classes are over by then, so the phone must not say "after the last live class".
    counting: s.counting,
    attendance:
      d.settings.graduation.min_attendance_pct > 0
        ? {
            came: s.progress.attended,
            of: s.progress.past,
            need: Math.ceil((d.settings.graduation.min_attendance_pct / 100) * s.progress.past),
          }
        : null,
    certificate: s.certificate ? certificateBrief(s.certificate) : null,
    // Only the list's stand-in ("Student 2210") is typed over without using the one change up. Any other name a
    // coach wrote, printable or not ("Ravi Kumar 2"), is a name: changing it is the one correction, and is kept.
    name_fix_left: holds(s.certificate) && (s.certificate.name_fixes < 1 || isPlaceholderName(s.certificate.name)),
  }
}

/** Who should hold a certificate by the rule and does not have a row yet. */
export function dueCertificates(scored: ReadonlyArray<Scored>): Scored[] {
  return scored.filter((s) => !s.certificate && s.graduation.ready && s.graduation.blocked === null)
}

/**
 * What needs the admin, most pressing first (the screen makes each a sentence
 * and one button, and shows the first four).
 */
export function needsOf(d: BatchData, scored: ReadonlyArray<Scored>, atRiskCount: number, now: number): StOverview['needs'] {
  const here = new Set(d.members.filter((m) => !m.archived_at).map((m) => m.id))
  const numberOf = new Map(d.missions.map((m) => [m.id, m.number]))
  const needs: StOverview['needs'] = []
  const push = (n: Partial<StOverview['needs'][number]> & { kind: StOverview['needs'][number]['kind']; count: number }) =>
    needs.push({ missions: [], reason: null, days: null, ...n })

  if (d.batch.paid_sync_error) push({ kind: 'list_error', count: 1, reason: d.batch.paid_sync_error })

  // Missions whose live class is over and whose attendance is not in. While the course runs, an hour and a half
  // is left for Zoom to bring it: This week's Attendance step asks meanwhile. Once the last class is over that
  // step is gone from the screen, so this is the only place left to ask, and it asks at once.
  const wait = courseDone(d, now) ? 0 : 90
  const noAttendance = d.missions
    .filter((m) => !m.recorded && !!m.live_at && new Date(m.live_at).getTime() + (m.duration_min + wait) * 60_000 <= now)
    .map((m) => m.number)
  if (noAttendance.length) push({ kind: 'no_attendance', count: noAttendance.length, missions: noAttendance })

  const toLink = d.attendance.filter((a) => !a.member_id && a.matched_by !== 'ignored')
  if (toLink.length) {
    push({
      kind: 'to_link',
      count: toLink.length,
      missions: [...new Set(toLink.map((a) => numberOf.get(a.mission_id)).filter((n): n is number => n !== undefined))].sort((a, b) => a - b),
    })
  }

  const waiting = d.submissions.filter((x) => x.status === 'needs_review' && here.has(x.member_id))
  if (waiting.length) {
    const oldest = Math.min(...waiting.map((x) => new Date(x.submitted_at).getTime()))
    push({ kind: 'to_check', count: waiting.length, days: Math.max(0, Math.floor((now - oldest) / 86_400_000)) })
  }

  // Finished and waiting on the studio: one row a reason, the reason an admin can act on first.
  // `name`: the list gave no name, so nothing can be printed until one is typed on the student's row.
  for (const reason of ['design', 'unpaid', 'name', 'coach'] as const) {
    const n = scored.filter((s) => waitReason(s) === reason).length
    if (n) push({ kind: 'finished', count: n, reason })
  }

  if (atRiskCount) push({ kind: 'at_risk', count: atRiskCount })

  const week = now - 7 * 86_400_000
  const joined = d.members.filter((m) => !m.archived_at && m.source === 'self' && !m.paid && new Date(m.created_at).getTime() >= week).length
  if (joined) push({ kind: 'self_joined', count: joined })
  return needs
}

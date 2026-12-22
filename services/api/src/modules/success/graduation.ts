import {
  graduationOf,
  graduationStage,
  graduationWords,
  validPrintedName,
  workStateOf,
  type Graduation,
  type Progress,
  type WorkState,
} from '@ipc/domain'
import type { StCertificateBrief, StGraduationStage, StMember, StOverview, StStudentGraduation } from '@ipc/contracts'
import type { BatchData, CertificateRow, MemberRow, Scored } from './shared'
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

/**
 * Is the attendance that decides this student's certificate all in? Only
 * asked when the rule asks for attendance. Every class has to be recorded,
 * and none of this student's own may still be "on now" or "being counted":
 * those are left out of their lives so far, so a student who missed the last
 * class reads 3 of 4 (75%) for two days where the truth is 3 of 5 -- and a
 * certificate, once given, is kept. A batch marked finished no longer waits
 * for a class nobody ever recorded (that would be for ever); it still waits
 * out the half hour after a class and the two days a recorded one's names
 * are being linked, which end by themselves.
 */
function attendanceIn(d: BatchData, progress: Pick<Progress, 'missions'>): boolean {
  if (d.settings.graduation.min_attendance_pct <= 0) return true
  const recorded = new Set(d.missions.filter((m) => m.recorded).map((m) => m.id))
  if (d.batch.status !== 'finished' && recorded.size < d.missions.length) return false
  return !progress.missions.some((r) => (r.state === 'live' || r.state === 'pending') && recorded.has(r.mission_id))
}

export function graduationFor(d: BatchData, member: MemberRow, progress: Pick<Progress, 'attended' | 'past' | 'missions'>, now: number): Graduation {
  return graduationOf(d.settings.graduation, {
    work: workStates(d, member.id),
    attended: progress.attended,
    lives: progress.past,
    paid: member.paid,
    course_done: courseDone(d, now) && attendanceIn(d, progress),
    design_saved: designSaved(d),
  })
}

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

/** Why a student who has done everything has no certificate yet, for the admin. */
export function waitsFor(s: Pick<Scored, 'graduation' | 'overdue' | 'certificate'>): StMember['waits_for'] {
  const b = s.graduation.blocked
  return stageOf(s) === 'ready' && (b === 'unpaid' || b === 'design' || b === 'coach') ? b : null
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
  if (g.blocked === 'unpaid' || g.blocked === 'design') return 'coach'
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
    counting: blocked === 'course' && courseDone(d, now),
    attendance:
      d.settings.graduation.min_attendance_pct > 0
        ? {
            came: s.progress.attended,
            of: s.progress.past,
            need: Math.ceil((d.settings.graduation.min_attendance_pct / 100) * s.progress.past),
          }
        : null,
    certificate: s.certificate ? certificateBrief(s.certificate) : null,
    // A name that is no name (a list row with none reads "Student 2210") is typed in without using the one change up.
    name_fix_left: holds(s.certificate) && (s.certificate.name_fixes < 1 || !validPrintedName(s.certificate.name)),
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
  for (const reason of ['design', 'unpaid', 'coach'] as const) {
    const n = scored.filter((s) => waitsFor(s) === reason).length
    if (n) push({ kind: 'finished', count: n, reason })
  }

  if (atRiskCount) push({ kind: 'at_risk', count: atRiskCount })

  const week = now - 7 * 86_400_000
  const joined = d.members.filter((m) => !m.archived_at && m.source === 'self' && !m.paid && new Date(m.created_at).getTime() >= week).length
  if (joined) push({ kind: 'self_joined', count: joined })
  return needs
}

import {
  graduationOf,
  graduationStage,
  graduationWords,
  workStateOf,
  type Graduation,
  type Progress,
  type WorkState,
} from '@ipc/domain'
import type { StCertificateBrief, StGraduationStage, StStudentGraduation } from '@ipc/contracts'
import type { BatchData, CertificateRow, MemberRow, Scored } from './shared'
import { dueOf, isOpen, type AssignmentRow } from './work'

/**
 * Graduation as the screens read it (0343, docs/decisions/success-tracker.md):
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

export function graduationFor(d: BatchData, member: MemberRow, progress: Pick<Progress, 'attended' | 'past'>): Graduation {
  return graduationOf(d.settings.graduation, {
    work: workStates(d, member.id),
    attended: progress.attended,
    lives: progress.past,
    paid: member.paid,
  })
}

/** Open assignments this student has not done and whose deadline has passed. */
export function overdueCount(d: BatchData, memberId: string, now: number): number {
  const rule = d.settings.graduation
  const mine = new Map(d.submissions.filter((x) => x.member_id === memberId).map((x) => [x.assignment_id, x.status]))
  return d.assignments.filter((a) => {
    const state = workStateOf(mine.get(a.id))
    const done = rule.work === 'passed' ? state === 'passed' : state === 'sent' || state === 'passed'
    const due = dueOf(d, a)
    return !done && isOpen(d, a, now) && !!due && new Date(due).getTime() < now
  }).length
}

/** A certificate that stands: given and not taken back. */
export const holds = (c: CertificateRow | null | undefined): c is CertificateRow => !!c && !c.revoked_at

export function stageOf(s: Pick<Scored, 'graduation' | 'overdue' | 'certificate'>): StGraduationStage {
  return graduationStage(s.graduation, holds(s.certificate), s.overdue)
}

/** "9 of 12": never more done than needed, so a bar never overflows. */
export const graduationNumbers = (g: Graduation) => ({ work_done: Math.min(g.done, g.needed), work_needed: g.needed })

export function certificateBrief(c: CertificateRow): StCertificateBrief {
  return { id: c.id, number: c.number, code: c.code, name: c.name, issued_at: c.issued_at, revoked_at: c.revoked_at }
}

/** The student's own way to graduating: what is left, what holds the certificate back, and the certificate. */
export function studentGraduation(d: BatchData, s: Scored, now: number): StStudentGraduation {
  const g = s.graduation
  const byId = new Map(d.assignments.map((a) => [a.id, a]))
  const mine = new Map(d.submissions.filter((x) => x.member_id === s.member.id).map((x) => [x.assignment_id, x.status]))
  return {
    total: g.total,
    done: Math.min(g.done, g.needed),
    needed: g.needed,
    left: g.left,
    pct: g.pct,
    rule: graduationWords(d.settings.graduation),
    missing: g.missing
      .map((id) => byId.get(id))
      .filter((a): a is AssignmentRow => !!a)
      .map((a) => ({
        assignment_id: a.id,
        title: a.title,
        mission_number: missionNumber(d, a),
        state: mine.get(a.id) === 'needs_redo' ? ('redo' as const) : ('none' as const),
        open: isOpen(d, a, now),
      })),
    // A certificate in hand (even one taken back) is the whole story; before that, say what it waits for.
    blocked: s.certificate ? null : g.blocked,
    certificate: s.certificate ? certificateBrief(s.certificate) : null,
    name_fix_left: holds(s.certificate) && s.certificate.name_fixes < 1,
  }
}

/** Who should hold a certificate by the rule and does not have a row yet. */
export function dueCertificates(scored: ReadonlyArray<Scored>): Scored[] {
  return scored.filter((s) => !s.certificate && s.graduation.ready && s.graduation.blocked === null)
}

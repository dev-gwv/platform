import type { StAssignment, StBatch, StOverview } from '@ipc/contracts'
import { AssignmentDialog } from './AssignmentDialog'
import { AttendanceDialog, type ZoomFile } from './AttendanceDialog'
import { MissionDialog } from './MissionDialog'
import { AtRiskSheet, RemindEveryoneSheet, WhoHasNotSheet, type WhoTarget } from './NudgeSheets'
import { PlanDialog } from './PlanDialog'

/**
 * The one thing open over This week or Missions (0344). Only ids are kept:
 * the mission and the assignment are looked up each time, so a dialog never
 * shows a copy that a save or a refresh has left behind.
 */
export type Opened =
  | { kind: 'attendance'; missionId: string; file?: ZoomFile | null }
  | { kind: 'assignment'; missionId: string | null; assignmentId: string | null; monthly: boolean }
  /** `missionId: null` = a new mission. */
  | { kind: 'mission'; missionId: string | null }
  | { kind: 'who'; assignmentId: string }
  | { kind: 'at_risk' }
  /** Remind everyone of today's live class, from the studio's own WhatsApp number (0349). */
  | { kind: 'remind'; missionId: string }
  | { kind: 'plan' }
  | null

/** The assignment "Who has not" is about, from what the overview already holds. */
export function whoTarget(o: StOverview, assignmentId: string): WhoTarget | null {
  const m = o.missions.find((x) => x.work?.id === assignmentId)
  if (m?.work) return { assignmentId, missionNumber: m.number, title: m.title, dueAt: m.work.due_at }
  const monthly = o.monthly.find((x) => x.id === assignmentId)
  return monthly ? { assignmentId, missionNumber: null, title: monthly.title, dueAt: monthly.due_at } : null
}

export function TrackerDialogs({
  batch,
  overview: o,
  assignments,
  opened,
  onClose,
}: {
  batch: StBatch
  overview: StOverview
  /** The batch's assignments as the query holds them: an edit waits for them, and says so when they did not load. */
  assignments: { data: ReadonlyArray<StAssignment> | undefined; isPending: boolean; isError: boolean; refetch: () => unknown }
  opened: Opened
  onClose: () => void
}) {
  const missionOf = (id: string | null) => (id ? (o.missions.find((m) => m.id === id) ?? null) : null)
  const work = opened?.kind === 'assignment' ? opened : null
  const workMission = missionOf(work?.missionId ?? null)
  const workAssignment = work?.assignmentId ? (assignments.data?.find((a) => a.id === work.assignmentId) ?? null) : null
  const waiting = !!work?.assignmentId && !workAssignment
  return (
    <>
      <AttendanceDialog
        batch={batch}
        missionId={opened?.kind === 'attendance' ? opened.missionId : null}
        initialFile={opened?.kind === 'attendance' ? (opened.file ?? null) : null}
        onClose={onClose}
      />
      <AssignmentDialog
        batch={batch}
        mission={workMission}
        assignment={workAssignment}
        kind={work?.monthly ? 'monthly' : 'weekly'}
        // An assignment that is being edited and has not arrived yet: wait for it, never open blank.
        loading={waiting && !assignments.isError}
        failed={waiting && assignments.isError}
        onRetry={() => void assignments.refetch()}
        open={!!work}
        onOpenChange={(x) => !x && onClose()}
      />
      <MissionDialog
        batch={batch}
        mission={opened?.kind === 'mission' ? missionOf(opened.missionId) : null}
        open={opened?.kind === 'mission'}
        onOpenChange={(x) => !x && onClose()}
      />
      <WhoHasNotSheet batch={batch} target={opened?.kind === 'who' ? whoTarget(o, opened.assignmentId) : null} onClose={onClose} />
      <AtRiskSheet batch={batch} overview={o} open={opened?.kind === 'at_risk'} onClose={onClose} />
      <RemindEveryoneSheet batch={batch} mission={opened?.kind === 'remind' ? missionOf(opened.missionId) : null} onClose={onClose} />
      <PlanDialog batchId={batch.id} missions={o.missions} open={opened?.kind === 'plan'} onOpenChange={(x) => !x && onClose()} />
    </>
  )
}

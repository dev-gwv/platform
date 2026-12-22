import { useState } from 'react'
import { CalendarDays, CalendarRange, ClipboardList, Pencil, Plus, Trash2, Users } from 'lucide-react'
import { toast } from 'sonner'
import type { StBatch } from '@ipc/contracts'
import { ApiError } from '@/shared/api/client'
import { Button } from '@/shared/ui/button'
import { useConfirm } from '@/shared/ui/confirm'
import { IconTile } from '@/shared/ui/icon-tile'
import { RowMenu } from '@/shared/ui/row-menu'
import { SkeletonCards } from '@/shared/ui/skeleton'
import { ErrorState } from '@/shared/ui/states'
import { cn } from '@/shared/ui/cn'
import { useDeleteMission, useOverview } from '../api'
import { useAssignments } from '../api-work'
import { dueShort, istWhen, minutesText } from '../format'
import { Panel, TONE_WORD } from './parts'
import { TrackerDialogs, type Opened } from './TrackerDialogs'
import { certificatesGoOut, isRecorded, liveClock, missionLine, removeMissionWords, type OvMission } from './week'
import { NumberTile, SentButton } from './work-chips'

// Other tabs' dialogs take their labelled box from here.
export { Field } from './parts'

/**
 * Every mission of the batch (0324, redrawn in 0344): a row = its number,
 * title and date and one sentence, with its attendance, its assignment and a
 * menu to edit or remove it. New mission and Change the dates sit here; the
 * monthly assignments below.
 */
export function MissionsTab({ batch }: { batch: StBatch }) {
  const q = useOverview(batch.id)
  const assignments = useAssignments(batch.id)
  const remove = useDeleteMission()
  const confirm = useConfirm()
  const [opened, setOpened] = useState<Opened>(null)
  if (q.isPending) return <SkeletonCards count={3} />
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />
  const o = q.data
  const now = Date.now()
  const missions = [...o.missions].sort((a, b) => a.number - b.number)

  async function removeMission(m: OvMission) {
    const yes = await confirm({
      title: `Remove Mission ${m.number}?`,
      description: removeMissionWords(m, certificatesGoOut(o)),
      confirmLabel: 'Remove',
      destructive: true,
    })
    if (!yes) return
    remove.mutate(m.id, {
      onSuccess: () => toast.success(`Mission ${m.number} removed.`),
      onError: (e) => toast.error(e instanceof ApiError ? e.message : 'We could not remove the mission.'),
    })
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="outline" onClick={() => setOpened({ kind: 'plan' })}>
          <CalendarDays aria-hidden /> Change the dates
        </Button>
        <Button onClick={() => setOpened({ kind: 'mission', missionId: null })}>
          <Plus aria-hidden /> New mission
        </Button>
      </div>

      <Panel className="overflow-hidden">
        {missions.length === 0 ? (
          <p className="px-5 py-10 text-center text-sm text-muted-foreground">No missions yet. Press New mission.</p>
        ) : (
          <ul className="divide-y divide-border">
            {missions.map((m) => {
              const line = missionLine(m, o.students, now)
              const done = liveClock(m, now).ended && isRecorded(m) && m.unmatched === 0
              return (
                <li key={m.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
                  <div className="flex min-w-0 flex-1 basis-56 items-center gap-3">
                    <NumberTile n={m.number} done={done} />
                    <div className="min-w-0">
                      <p className="truncate font-semibold">{m.title}</p>
                      <p className="text-sm text-muted-foreground">
                        {m.live_at ? istWhen(m.live_at) : 'No date yet'} · {minutesText(m.duration_min)}
                      </p>
                    </div>
                  </div>
                  <p className="flex min-w-0 basis-full flex-wrap items-center gap-x-1.5 gap-y-1 text-sm md:basis-80 xl:basis-[26rem]">
                    <span className={cn(line.leadTone === 'amber' ? cn('font-medium', TONE_WORD.amber) : 'text-foreground')}>{line.lead}</span>
                    {line.sent && m.work && (
                      <>
                        <span className="text-muted-foreground" aria-hidden>
                          ·
                        </span>
                        <SentButton
                          label={line.sent}
                          all={o.students > 0 && m.work.submitted >= o.students}
                          onClick={() => setOpened({ kind: 'who', assignmentId: m.work!.id })}
                        />
                      </>
                    )}
                    {line.due && <span className="text-muted-foreground">· {line.due}</span>}
                  </p>
                  <div className="ml-auto flex items-center gap-2">
                    <Button variant="outline" size="sm" onClick={() => setOpened({ kind: 'attendance', missionId: m.id })}>
                      <Users aria-hidden /> Attendance
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setOpened({ kind: 'assignment', missionId: m.id, assignmentId: m.work?.id ?? null, monthly: false })}
                    >
                      <ClipboardList aria-hidden /> Assignment
                    </Button>
                    <RowMenu
                      label={`More for Mission ${m.number}`}
                      variant="outline"
                      items={[
                        { label: 'Edit', icon: <Pencil className="size-4" aria-hidden />, onSelect: () => setOpened({ kind: 'mission', missionId: m.id }) },
                        { label: 'Remove', icon: <Trash2 className="size-4" aria-hidden />, danger: true, divider: true, onSelect: () => void removeMission(m) },
                      ]}
                    />
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </Panel>

      <Panel className="p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">Monthly assignments</h2>
          <Button variant="outline" size="sm" onClick={() => setOpened({ kind: 'assignment', missionId: null, assignmentId: null, monthly: true })}>
            <Plus aria-hidden /> Monthly assignment
          </Button>
        </div>
        {o.monthly.length === 0 ? (
          <p className="pt-3 text-sm text-muted-foreground">None yet.</p>
        ) : (
          <ul className="mt-2 divide-y divide-border">
            {o.monthly.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
                <div className="flex min-w-0 flex-1 basis-56 items-center gap-3">
                  <IconTile icon={CalendarRange} tone="muted" />
                  <p className="min-w-0 truncate font-semibold">{a.title}</p>
                </div>
                <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-sm">
                  <SentButton
                    label={`${a.submitted} of ${o.students} sent`}
                    all={o.students > 0 && a.submitted >= o.students}
                    onClick={() => setOpened({ kind: 'who', assignmentId: a.id })}
                  />
                  {a.due_at && <span className="text-muted-foreground">· {dueShort(a.due_at, now)}</span>}
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  className="ml-auto"
                  onClick={() => setOpened({ kind: 'assignment', missionId: null, assignmentId: a.id, monthly: true })}
                >
                  <Pencil aria-hidden /> Edit
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <TrackerDialogs
        batch={batch}
        overview={o}
        assignments={assignments}
        opened={opened}
        onClose={() => setOpened(null)}
      />
    </div>
  )
}

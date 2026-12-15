import { useEffect, useState } from 'react'
import { CalendarDays, ClipboardCheck, Pencil, Plus, Users } from 'lucide-react'
import { toast } from 'sonner'
import type { StAssignment, StBatch, StMission } from '@ipc/contracts'
import { ApiError } from '@/shared/api/client'
import { Button } from '@/shared/ui/button'
import { Dialog, DialogContent, DialogFooter } from '@/shared/ui/dialog'
import { Input, Label } from '@/shared/ui/input'
import { ErrorState } from '@/shared/ui/states'
import { SkeletonCards } from '@/shared/ui/skeleton'
import { cn } from '@/shared/ui/cn'
import { useCreateMission, useDeleteMission, useEditMission, useOverview } from '../api'
import { istDay, istInstant, istParts, istTime, minutesText } from '../format'
import { AttendanceDialog } from './AttendanceDialog'
import { AssignmentDialog } from './AssignmentDialog'
import { PlanDialog } from './PlanDialog'
import { DeadlineChip, SentChip } from './work-chips'
import { useAssignments } from '../api-work'

/** Every mission of the batch, each with Edit and its attendance (0324). */
export function MissionsTab({ batch }: { batch: StBatch }) {
  const q = useOverview(batch.id)
  const [editing, setEditing] = useState<StMission | null>(null)
  const [attendance, setAttendance] = useState<StMission | null>(null)
  const [work, setWork] = useState<{
    mission: StMission | null
    assignment: StAssignment | null
    kind: 'weekly' | 'monthly'
  } | null>(null)
  const [planning, setPlanning] = useState(false)
  const assignments = useAssignments(batch.id).data ?? []
  if (q.isPending) return <SkeletonCards count={3} />
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />
  const missions = q.data.missions
  const byId = new Map(assignments.map((a) => [a.id, a]))
  const monthly = assignments.filter((a) => a.kind === 'monthly')
  return (
    <div className="flex flex-col gap-5">
      <div className="flex justify-end">
        <Button variant="outline" size="sm" onClick={() => setPlanning(true)}>
          <CalendarDays aria-hidden /> Change the dates
        </Button>
        <PlanDialog batchId={batch.id} missions={missions} open={planning} onOpenChange={setPlanning} />
      </div>
      <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-sm">
            <thead>
              <tr className="whitespace-nowrap border-b border-border text-left text-muted-foreground">
                <th className="w-14 px-5 py-2.5 font-medium" />
                <th className="min-w-[190px] py-2.5 font-medium">Mission</th>
                <th className="px-2 py-2.5 text-right font-medium">Registered</th>
                <th className="px-2 py-2.5 text-right font-medium">Came</th>
                <th className="px-2 py-2.5 text-right font-medium">Till end</th>
                <th className="px-2 py-2.5 font-medium">Attendance</th>
                <th className="px-2 py-2.5 text-right font-medium">Submitted</th>
                <th
                  className="px-2 py-2.5 text-right font-medium"
                  title="Passed, by the AI or by you"
                >
                  AI passed
                </th>
                <th className="px-2 py-2.5 text-right font-medium">Deadline</th>
                <th className="px-5 py-2.5" />
              </tr>
            </thead>
            <tbody>
              {missions.map((m) => (
                <tr key={m.id} className="border-b border-border last:border-b-0">
                  <td className="px-5 py-3 font-semibold text-tone-blue">M{m.number}</td>
                  <td className="py-3">
                    <p className="font-semibold">{m.title}</p>
                    <p className="text-muted-foreground">
                      {m.live_at ? `${istDay(m.live_at)}, ${istTime(m.live_at)}` : 'No date yet'} ·{' '}
                      {minutesText(m.duration_min)}
                    </p>
                  </td>
                  <td className="px-2 py-3 text-right tabular-nums">{m.registered}</td>
                  <td className="px-2 py-3 text-right tabular-nums">{m.came ?? '—'}</td>
                  <td className="px-2 py-3 text-right tabular-nums">{m.till_end ?? '—'}</td>
                  <td className="px-2 py-3">
                    {m.came !== null ? (
                      <span className="whitespace-nowrap rounded-full bg-tone-green-soft px-2 py-0.5 text-xs font-medium text-tone-green">
                        {m.attendance_source === 'zoom' ? 'From Zoom' : 'From CSV'}
                        {m.unmatched ? ` · ${m.unmatched} to link` : ''}
                      </span>
                    ) : m.past ? (
                      <span className="rounded-full bg-tone-amber-soft px-2 py-0.5 text-xs font-medium text-tone-amber">
                        Not in yet
                      </span>
                    ) : (
                      <span className="text-muted-foreground">After the live</span>
                    )}
                  </td>
                  <td className="px-2 py-3 text-right">
                    {m.work ? (
                      <SentChip sent={m.work.submitted} of={m.registered} dueAt={m.work.due_at} />
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className="px-2 py-3 text-right tabular-nums">
                    {m.work ? m.work.passed : '—'}
                  </td>
                  <td className="px-2 py-3 text-right">
                    {m.work ? (
                      <DeadlineChip dueAt={m.work.due_at} />
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </td>
                  <td className="whitespace-nowrap py-3 pl-2 pr-4 text-right">
                    <Button
                      variant="outline"
                      size="sm"
                      className={cn(
                        !m.work && 'border-dashed border-tone-amber/60 text-tone-amber',
                      )}
                      onClick={() =>
                        setWork({
                          mission: m,
                          assignment: m.work ? (byId.get(m.work.id) ?? null) : null,
                          kind: 'weekly',
                        })
                      }
                    >
                      {m.work ? <ClipboardCheck aria-hidden /> : <Plus aria-hidden />}{' '}
                      Assignment
                    </Button>{' '}
                    {/* Below 1400px the two plain buttons keep their icon and name it on hover. */}
                    <Button variant="outline" size="sm" onClick={() => setAttendance(m)} aria-label="Attendance" title="Attendance">
                      <Users aria-hidden /> <span className="hidden min-[1400px]:inline">Attendance</span>
                    </Button>{' '}
                    <Button variant="outline" size="sm" onClick={() => setEditing(m)} aria-label={`Edit mission ${m.number}`} title="Edit mission">
                      <Pencil aria-hidden /> <span className="hidden min-[1400px]:inline">Edit</span>
                    </Button>
                  </td>
                </tr>
              ))}
              {!missions.length && (
                <tr>
                  <td colSpan={10} className="px-5 py-10 text-center text-muted-foreground">
                    No missions yet. Press New mission.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <MissionDialog
          open={!!editing}
          onOpenChange={(o) => !o && setEditing(null)}
          batch={batch}
          mission={editing}
        />
        <AttendanceDialog batch={batch} mission={attendance} onClose={() => setAttendance(null)} />
      </section>

      <section className="rounded-2xl border border-border bg-card p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">Monthly assignments</h2>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setWork({ mission: null, assignment: null, kind: 'monthly' })}
          >
            <Plus aria-hidden /> Monthly assignment
          </Button>
        </div>
        {monthly.length === 0 ? (
          <p className="py-4 text-sm text-muted-foreground">
            None yet. A monthly project shows to students under “This month”.
          </p>
        ) : (
          <ul className="mt-2 divide-y divide-border">
            {monthly.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center gap-3 py-3 text-sm">
                <span className="w-10 font-semibold text-tone-blue">MM</span>
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold">{a.title}</span>
                  <span className="text-muted-foreground">
                    {a.criteria.length} checks · {a.submitted} sent · {a.passed} passed
                  </span>
                </span>
                <DeadlineChip dueAt={a.due_at} />
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setWork({ mission: null, assignment: a, kind: 'monthly' })}
                >
                  <Pencil aria-hidden /> Edit
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>
      <AssignmentDialog
        batch={batch}
        mission={work?.mission ?? null}
        assignment={work?.assignment ?? null}
        kind={work?.kind ?? 'weekly'}
        open={!!work}
        onOpenChange={(o) => !o && setWork(null)}
      />
    </div>
  )
}

interface Form {
  number: string
  title: string
  date: string
  time: string
  duration: string
  zoom: string
  join: string
  recording: string
  howto: string
}

function formOf(m: StMission | null, nextNumber: number): Form {
  const at = istParts(m?.live_at)
  return {
    number: String(m?.number ?? nextNumber),
    title: m?.title ?? '',
    date: at.date,
    time: at.time || '11:00',
    duration: String(m?.duration_min ?? 120),
    zoom: m?.zoom_meeting_id ?? '',
    join: m?.join_url ?? '',
    recording: m?.recording_url ?? '',
    howto: m?.how_to_url ?? '',
  }
}

/** Add a mission or edit one: always editable again later. */
export function MissionDialog({
  open,
  onOpenChange,
  batch,
  mission,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  batch: StBatch
  mission: StMission | null
}) {
  const overview = useOverview(batch.id).data
  const nextNumber = Math.max(0, ...(overview?.missions.map((m) => m.number) ?? [0])) + 1
  const [f, setF] = useState<Form>(() => formOf(mission, nextNumber))
  const create = useCreateMission()
  const edit = useEditMission()
  const remove = useDeleteMission()
  useEffect(() => {
    if (open) setF(formOf(mission, nextNumber))
    // Only when the dialog opens on a mission; typing must not reset it.
  }, [open, mission])
  const set = (k: keyof Form) => (e: { target: { value: string } }) =>
    setF((p) => ({ ...p, [k]: e.target.value }))
  const busy = create.isPending || edit.isPending || remove.isPending

  function save() {
    const body = {
      number: Number(f.number),
      title: f.title.trim(),
      live_at: istInstant(f.date, f.time),
      duration_min: Number(f.duration) || 120,
      zoom_meeting_id: f.zoom || null,
      join_url: f.join.trim() || null,
      recording_url: f.recording.trim() || null,
      how_to_url: f.howto.trim() || null,
    }
    const done = {
      onSuccess: () => {
        toast.success(mission ? 'Mission saved.' : 'Mission added.')
        onOpenChange(false)
      },
      onError: (e: unknown) =>
        toast.error(e instanceof ApiError ? e.message : 'We could not save the mission.'),
    }
    if (mission) edit.mutate({ id: mission.id, ...body }, done)
    else create.mutate({ batchId: batch.id, ...body }, done)
  }

  const missing = !f.title.trim() || !Number(f.number)
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={mission ? `Edit mission ${mission.number}` : 'New mission'}
        className="max-w-xl"
      >
        <div className="grid gap-3 sm:grid-cols-[90px_1fr]">
          <Field label="Number">
            <Input
              inputMode="numeric"
              value={f.number}
              onChange={set('number')}
              aria-invalid={!Number(f.number)}
            />
          </Field>
          <Field label="Title">
            <Input
              value={f.title}
              onChange={set('title')}
              placeholder="Lighting a bride indoors with one flash"
              className={!f.title.trim() ? 'border-tone-amber' : ''}
            />
          </Field>
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <Field label="Live date">
            <Input type="date" value={f.date} onChange={set('date')} />
          </Field>
          <Field label="Start (India time)">
            <Input type="time" value={f.time} onChange={set('time')} />
          </Field>
          <Field label="Minutes">
            <Input inputMode="numeric" value={f.duration} onChange={set('duration')} />
          </Field>
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <Field label="Zoom meeting ID">
            <Input
              inputMode="numeric"
              value={f.zoom}
              onChange={set('zoom')}
              placeholder="812 3456 7890"
            />
          </Field>
          <Field label="Join link">
            <Input value={f.join} onChange={set('join')} placeholder="https://zoom.us/j/…" />
          </Field>
          <Field label="Recording link">
            <Input
              value={f.recording}
              onChange={set('recording')}
              placeholder="https://youtu.be/…"
            />
          </Field>
          <Field label="How-to link">
            <Input value={f.howto} onChange={set('howto')} placeholder="https://…" />
          </Field>
        </div>
        <DialogFooter className="mt-4">
          {mission && (
            <Button
              variant="ghost"
              className="mr-auto hover:text-destructive"
              disabled={busy}
              onClick={() => {
                if (!window.confirm(`Remove mission ${mission.number} and its attendance?`)) return
                remove.mutate(mission.id, { onSuccess: () => onOpenChange(false) })
              }}
            >
              Remove
            </Button>
          )}
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={busy || missing} onClick={save}>
            {mission ? 'Save' : 'Add mission'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <Label>{label}</Label>
      {children}
    </div>
  )
}

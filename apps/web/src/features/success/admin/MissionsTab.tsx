import { useEffect, useState } from 'react'
import { Pencil, Users } from 'lucide-react'
import { toast } from 'sonner'
import type { StBatch, StMission } from '@ipc/contracts'
import { ApiError } from '@/shared/api/client'
import { Button } from '@/shared/ui/button'
import { Dialog, DialogContent, DialogFooter } from '@/shared/ui/dialog'
import { Input, Label } from '@/shared/ui/input'
import { ErrorState } from '@/shared/ui/states'
import { SkeletonCards } from '@/shared/ui/skeleton'
import { useCreateMission, useDeleteMission, useEditMission, useOverview } from '../api'
import { istDay, istInstant, istParts, istTime, minutesText } from '../format'
import { AttendanceDialog } from './AttendanceDialog'

/** Every mission of the batch, each with Edit and its attendance (0324). */
export function MissionsTab({ batch }: { batch: StBatch }) {
  const q = useOverview(batch.id)
  const [editing, setEditing] = useState<StMission | null>(null)
  const [attendance, setAttendance] = useState<StMission | null>(null)
  if (q.isPending) return <SkeletonCards count={3} />
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />
  const missions = q.data.missions
  return (
    <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] text-sm">
          <thead>
            <tr className="border-b border-border text-left text-muted-foreground">
              <th className="w-14 px-5 py-2.5 font-medium" />
              <th className="py-2.5 font-medium">Mission</th>
              <th className="px-3 py-2.5 text-right font-medium">Registered</th>
              <th className="px-3 py-2.5 text-right font-medium">Came</th>
              <th className="px-3 py-2.5 text-right font-medium">Till end</th>
              <th className="px-3 py-2.5 font-medium">Attendance</th>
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
                    {m.live_at ? `${istDay(m.live_at)}, ${istTime(m.live_at)}` : 'No date yet'} · {minutesText(m.duration_min)}
                  </p>
                </td>
                <td className="px-3 py-3 text-right tabular-nums">{m.registered}</td>
                <td className="px-3 py-3 text-right tabular-nums">{m.came ?? '—'}</td>
                <td className="px-3 py-3 text-right tabular-nums">{m.till_end ?? '—'}</td>
                <td className="px-3 py-3">
                  {m.came !== null ? (
                    <span className="rounded-full bg-tone-green-soft px-2 py-0.5 text-xs font-medium text-tone-green">
                      {m.attendance_source === 'zoom' ? 'From Zoom' : 'From CSV'}
                      {m.unmatched ? ` · ${m.unmatched} to link` : ''}
                    </span>
                  ) : m.past ? (
                    <span className="rounded-full bg-tone-amber-soft px-2 py-0.5 text-xs font-medium text-tone-amber">Not in yet</span>
                  ) : (
                    <span className="text-muted-foreground">After the live</span>
                  )}
                </td>
                <td className="whitespace-nowrap px-5 py-3 text-right">
                  <Button variant="outline" size="sm" onClick={() => setAttendance(m)}>
                    <Users aria-hidden /> Attendance
                  </Button>{' '}
                  <Button variant="outline" size="sm" onClick={() => setEditing(m)}>
                    <Pencil aria-hidden /> Edit
                  </Button>
                </td>
              </tr>
            ))}
            {!missions.length && (
              <tr>
                <td colSpan={7} className="px-5 py-10 text-center text-muted-foreground">
                  No missions yet. Press New mission.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <MissionDialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)} batch={batch} mission={editing} />
      <AttendanceDialog batch={batch} mission={attendance} onClose={() => setAttendance(null)} />
    </section>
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
  const set = (k: keyof Form) => (e: { target: { value: string } }) => setF((p) => ({ ...p, [k]: e.target.value }))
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
      onError: (e: unknown) => toast.error(e instanceof ApiError ? e.message : 'We could not save the mission.'),
    }
    if (mission) edit.mutate({ id: mission.id, ...body }, done)
    else create.mutate({ batchId: batch.id, ...body }, done)
  }

  const missing = !f.title.trim() || !Number(f.number)
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={mission ? `Edit mission ${mission.number}` : 'New mission'} className="max-w-xl">
        <div className="grid gap-3 sm:grid-cols-[90px_1fr]">
          <Field label="Number">
            <Input inputMode="numeric" value={f.number} onChange={set('number')} aria-invalid={!Number(f.number)} />
          </Field>
          <Field label="Title">
            <Input value={f.title} onChange={set('title')} placeholder="Lighting a bride indoors with one flash" className={!f.title.trim() ? 'border-tone-amber' : ''} />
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
            <Input inputMode="numeric" value={f.zoom} onChange={set('zoom')} placeholder="812 3456 7890" />
          </Field>
          <Field label="Join link">
            <Input value={f.join} onChange={set('join')} placeholder="https://zoom.us/j/…" />
          </Field>
          <Field label="Recording link">
            <Input value={f.recording} onChange={set('recording')} placeholder="https://youtu.be/…" />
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

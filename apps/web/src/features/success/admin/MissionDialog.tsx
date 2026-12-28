import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import type { StBatch } from '@ipc/contracts'
import { ApiError } from '@/shared/api/client'
import { Button } from '@/shared/ui/button'
import { Dialog, DialogContent, DialogFooter } from '@/shared/ui/dialog'
import { Input } from '@/shared/ui/input'
import { cn } from '@/shared/ui/cn'
import { useCreateMission, useEditMission, useOverview } from '../api'
import { istInstant, istParts } from '../format'
import { Field, useGo } from './parts'
import { nextLiveGuess, zoomIdFromLink, type OvMission } from './week'

interface Form {
  number: string
  title: string
  date: string
  time: string
  duration: string
  ownZoom: boolean
  join: string
  zoom: string
  recording: string
  howto: string
  howtoHi: string
}

function formOf(m: OvMission | null, nextNumber: number, guess: string | null): Form {
  const at = istParts(m ? m.live_at : guess)
  return {
    number: String(m?.number ?? nextNumber),
    title: m?.title ?? '',
    date: at.date,
    time: at.time || '11:00',
    duration: String(m?.duration_min ?? 120),
    ownZoom: !!(m?.join_url || m?.zoom_meeting_id),
    join: m?.join_url ?? '',
    zoom: m?.zoom_meeting_id ?? '',
    recording: m?.recording_url ?? '',
    howto: m?.how_to_url ?? '',
    howtoHi: m?.how_to_hi_url ?? '',
  }
}

/**
 * Add a mission or edit one (0324; 0344: the Zoom link is the batch's unless
 * this mission is given its own, and a new one starts a week after the last
 * live class). Always editable again later.
 */
export function MissionDialog({
  open,
  onOpenChange,
  batch,
  mission,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  batch: StBatch
  mission: OvMission | null
}) {
  const overview = useOverview(batch.id).data
  const missions = overview?.missions ?? []
  const nextNumber = Math.max(0, ...missions.map((m) => m.number)) + 1
  const [f, setF] = useState<Form>(() => formOf(mission, nextNumber, nextLiveGuess(missions)))
  const [more, setMore] = useState(false)
  const create = useCreateMission()
  const edit = useEditMission()
  const go = useGo()
  useEffect(() => {
    if (open) {
      setF(formOf(mission, nextNumber, nextLiveGuess(missions)))
      setMore(false)
    }
    // Only when the dialog opens on a mission; typing must not reset it.
  }, [open, mission?.id])
  const set = (k: keyof Form) => (e: { target: { value: string } }) => setF((p) => ({ ...p, [k]: e.target.value }))
  const busy = create.isPending || edit.isPending
  const linkId = zoomIdFromLink(f.join)
  const batchLink = overview?.batch.join_url ?? batch.join_url

  function save() {
    const body = {
      number: Number(f.number),
      title: f.title.trim(),
      live_at: istInstant(f.date, f.time),
      duration_min: Number(f.duration) || 120,
      join_url: f.ownZoom ? f.join.trim() || null : null,
      zoom_meeting_id: f.ownZoom ? (linkId ?? (f.zoom.replace(/\D/g, '') || null)) : null,
      recording_url: f.recording.trim() || null,
      how_to_url: f.howto.trim() || null,
      how_to_hi_url: f.howtoHi.trim() || null,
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
      <DialogContent title={mission ? `Edit Mission ${mission.number}` : `New mission · Mission ${f.number}`} className="max-w-xl">
        <div className="space-y-3">
          <Field label="Title">
            <Input
              value={f.title}
              onChange={set('title')}
              placeholder="Lighting a bride indoors with one flash"
              className={cn(f.title.trim() ? 'border-tone-green/50' : 'border-tone-amber')}
            />
          </Field>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Live class on">
              <Input type="date" value={f.date} onChange={set('date')} className={cn(f.date ? 'border-tone-green/50' : 'border-tone-amber')} />
            </Field>
            <Field label="Starts at (India time)">
              <Input type="time" value={f.time} onChange={set('time')} />
            </Field>
            <Field label="Length in minutes">
              <Input inputMode="numeric" value={f.duration} onChange={set('duration')} />
            </Field>
          </div>

          {f.ownZoom ? (
            <div className="space-y-3 rounded-xl border border-border p-3">
              <Field label="Zoom join link for this mission">
                <Input value={f.join} onChange={set('join')} placeholder="https://zoom.us/j/…" />
              </Field>
              {f.join.trim() && !linkId && (
                <Field label="Zoom meeting ID">
                  <Input inputMode="numeric" value={f.zoom} onChange={set('zoom')} placeholder="812 3456 7890" />
                </Field>
              )}
              <Button variant="outline" size="sm" onClick={() => setF((p) => ({ ...p, ownZoom: false }))}>
                Use the batch’s link again
              </Button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-border px-3 py-2 text-sm">
              <span className="min-w-0 flex-1">{batchLink ? 'Zoom link: same as the batch' : 'The batch has no Zoom link yet'}</span>
              {!batchLink && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    onOpenChange(false)
                    go({ tab: 'settings', section: 'batch' })
                  }}
                >
                  Add it in Settings
                </Button>
              )}
              <Button variant="outline" size="sm" onClick={() => setF((p) => ({ ...p, ownZoom: true }))}>
                Use another for this mission
              </Button>
            </div>
          )}

          <Field label="Recording link">
            <Input value={f.recording} onChange={set('recording')} placeholder="https://youtu.be/…" />
          </Field>

          {/* What to do, shown instead of written: students see it first, in their own language. */}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Video: what to do (English)">
              <Input value={f.howto} onChange={set('howto')} placeholder="https://youtu.be/…" />
            </Field>
            <Field label="Video: what to do (हिन्दी)">
              <Input value={f.howtoHi} onChange={set('howtoHi')} placeholder="https://youtu.be/…" />
            </Field>
          </div>

          {more ? (
            <div className="grid gap-3 sm:grid-cols-[120px_1fr]">
              <Field label="Mission number">
                <Input inputMode="numeric" value={f.number} onChange={set('number')} aria-invalid={!Number(f.number)} />
              </Field>
            </div>
          ) : (
            <Button variant="outline" size="sm" onClick={() => setMore(true)}>
              More
            </Button>
          )}
        </div>
        <DialogFooter className="mt-4">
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

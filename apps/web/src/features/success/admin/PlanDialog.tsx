import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import type { StMission } from '@ipc/contracts'
import { ApiError } from '@/shared/api/client'
import { Button } from '@/shared/ui/button'
import { Dialog, DialogContent, DialogFooter } from '@/shared/ui/dialog'
import { Input } from '@/shared/ui/input'
import { usePlanMissions } from '../api'
import { istInstant, istParts } from '../format'
import { Field } from './parts'

/**
 * Change the dates (0332): "mission 8 is on 15 Dec, then one a week to 12".
 * A course that is already halfway starts where it is. Missions that have
 * attendance or sent work stay as they are; the rest move, and missions
 * outside the range go.
 */
export function PlanDialog({
  batchId,
  missions,
  open,
  onOpenChange,
}: {
  batchId: string
  missions: StMission[]
  open: boolean
  onOpenChange: (v: boolean) => void
}) {
  const plan = usePlanMissions()
  const [f, setF] = useState({ from: '1', to: '12', date: '', time: '11:00' })
  useEffect(() => {
    if (!open) return
    const nums = missions.map((m) => m.number)
    const first = [...missions].sort((a, b) => a.number - b.number)[0]
    const p = istParts(first?.live_at)
    setF({
      from: String(nums.length ? Math.min(...nums) : 1),
      to: String(nums.length ? Math.max(...nums) : 12),
      date: p.date,
      time: p.time || '11:00',
    })
    // Only when the dialog opens: a refresh of the missions behind it must not wipe what was typed.
  }, [open])
  const from = Math.round(Number(f.from))
  const to = Math.round(Number(f.to))
  const ok = from >= 1 && from <= 100 && to >= from && to <= 100 && to - from < 60 && !!f.date
  const going = missions
    .filter((m) => ok && (m.number < from || m.number > to))
    .map((m) => m.number)
  async function save() {
    try {
      const r = await plan.mutateAsync({
        batchId,
        first_number: from,
        last_number: to,
        first_live_at: istInstant(f.date, f.time)!,
      })
      toast.success(
        r.kept.length
          ? `Dates changed. Mission ${r.kept.join(', ')} kept as it was: it already has attendance or work.`
          : `Dates changed: missions ${from} to ${to}, one a week.`,
      )
      onOpenChange(false)
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'We could not change the dates.')
    }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Change the dates" className="max-w-lg">
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <Field label="From mission">
              <Input
                inputMode="numeric"
                value={f.from}
                onChange={(e) => setF({ ...f, from: e.target.value })}
              />
            </Field>
            <Field label="To mission">
              <Input
                inputMode="numeric"
                value={f.to}
                onChange={(e) => setF({ ...f, to: e.target.value })}
              />
            </Field>
            <Field label={`Mission ${from || '…'} live on`}>
              <Input
                type="date"
                value={f.date}
                onChange={(e) => setF({ ...f, date: e.target.value })}
                className={f.date ? 'border-tone-green/50' : 'border-tone-amber'}
              />
            </Field>
            <Field label="At (India time)">
              <Input
                type="time"
                value={f.time}
                onChange={(e) => setF({ ...f, time: e.target.value })}
              />
            </Field>
          </div>
          <p className="text-sm text-muted-foreground">
            {ok
              ? `Missions ${from} to ${to}, one a week from this date.${going.length ? ` Mission ${going.join(', ')} will be taken off.` : ''}`
              : 'The last mission comes after the first.'}
          </p>
        </div>
        <DialogFooter className="mt-4">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={!ok || plan.isPending} onClick={() => void save()}>
            Change the dates
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

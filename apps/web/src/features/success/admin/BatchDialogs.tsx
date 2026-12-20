import { useEffect, useState } from 'react'
import { Trophy } from 'lucide-react'
import { toast } from 'sonner'
import { ApiError } from '@/shared/api/client'
import { Button } from '@/shared/ui/button'
import { Dialog, DialogContent, DialogFooter } from '@/shared/ui/dialog'
import { Input } from '@/shared/ui/input'
import { Select } from '@/shared/ui/select'
import { todayInIndia } from '@/shared/ui/days-left'
import { useCreateBatch, useCreateProgram } from '../api'
import { istInstant } from '../format'
import { Field } from './MissionsTab'

type Program = { id: string; name: string; app_title: string }
const NEW = '__new__'

interface Form {
  program: string
  programName: string
  appTitle: string
  name: string
  startsOn: string
  /** The first mission made (0332): a course already at mission 8 starts there. */
  from: string
  missions: string
  time: string
}

const blank = (programs: Program[]): Form => ({
  program: programs[0]?.id ?? NEW,
  programName: '',
  appTitle: 'IPC Success Tracker',
  name: '',
  startsOn: todayInIndia(),
  from: '1',
  missions: '12',
  time: '11:00',
})

/** Program (picked, or a new one) and a batch, with its missions made weekly from the first live. */
function BatchForm({ programs, f, setF }: { programs: Program[]; f: Form; setF: (f: Form) => void }) {
  return (
    <div className="space-y-3">
      <Field label="Program">
        <Select value={f.program} onChange={(e) => setF({ ...f, program: e.target.value })}>
          {programs.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
          <option value={NEW}>+ Add a new program</option>
        </Select>
      </Field>
      {f.program === NEW && (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Program name">
            <Input value={f.programName} onChange={(e) => setF({ ...f, programName: e.target.value })} placeholder="Wedding Photography Mastery" className={!f.programName.trim() ? 'border-tone-amber' : ''} />
          </Field>
          <Field label="Student app title">
            <Input value={f.appTitle} onChange={(e) => setF({ ...f, appTitle: e.target.value })} />
          </Field>
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Batch name">
          <Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Batch 7" className={!f.name.trim() ? 'border-tone-amber' : ''} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="From mission">
            <Input inputMode="numeric" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} />
          </Field>
          <Field label="To mission">
            <Input inputMode="numeric" value={f.missions} onChange={(e) => setF({ ...f, missions: e.target.value })} />
          </Field>
        </div>
        <Field label={`Mission ${range(f).from} live on`}>
          <Input type="date" value={f.startsOn} onChange={(e) => setF({ ...f, startsOn: e.target.value })} />
        </Field>
        <Field label="At (India time)">
          <Input type="time" value={f.time} onChange={(e) => setF({ ...f, time: e.target.value })} />
        </Field>
      </div>
      <p className="text-xs text-muted-foreground">
        Missions {range(f).from} to {range(f).to}, one a week from this date. Each comes with an assignment students send from their phone.
      </p>
    </div>
  )
}

/** "From mission 8 to 12" -> 8..12; a bad or reversed box falls back sensibly. */
function range(f: Form): { from: number; to: number } {
  const from = Math.min(100, Math.max(1, Math.round(Number(f.from)) || 1))
  const to = Math.min(100, Math.max(from, Math.round(Number(f.missions)) || 12))
  return { from, to: Math.min(to, from + 59) }
}

function useMakeBatch(onMade: (id: string) => void) {
  const program = useCreateProgram()
  const batch = useCreateBatch()
  async function make(f: Form) {
    try {
      const programId = f.program === NEW ? (await program.mutateAsync({ name: f.programName.trim(), app_title: f.appTitle.trim() || 'Success Tracker' })).id : f.program
      const r = await batch.mutateAsync({
        program_id: programId,
        name: f.name.trim(),
        starts_on: f.startsOn || null,
        mission_count: range(f).to - range(f).from + 1,
        first_number: range(f).from,
        status: 'active',
        first_live_at: istInstant(f.startsOn, f.time),
      })
      toast.success('Batch made.')
      onMade(r.id)
      return true
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'We could not make the batch.')
      return false
    }
  }
  return { make, busy: program.isPending || batch.isPending }
}

const ready = (f: Form) => !!f.name.trim() && (f.program !== NEW || !!f.programName.trim())

export function NewBatchDialog({ open, onOpenChange, programs, onMade }: { open: boolean; onOpenChange: (o: boolean) => void; programs: Program[]; onMade: (id: string) => void }) {
  const [f, setF] = useState(() => blank(programs))
  const { make, busy } = useMakeBatch(onMade)
  useEffect(() => {
    if (open) setF(blank(programs))
  }, [open, programs])
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="New batch" className="max-w-xl">
        <BatchForm programs={programs} f={f} setF={setF} />
        <DialogFooter className="mt-4">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={busy || !ready(f)} onClick={async () => (await make(f)) && onOpenChange(false)}>
            Make batch
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** A studio's first visit: one card to set up the first program and batch. */
export function FirstBatch({ programs, onMade }: { programs: Program[]; onMade: (id: string) => void }) {
  const [f, setF] = useState(() => blank(programs))
  const { make, busy } = useMakeBatch(onMade)
  return (
    <div className="mx-auto w-full max-w-xl rounded-2xl border border-border bg-card p-6 shadow-sm">
      <div className="mb-4 flex items-center gap-3">
        <span className="flex size-12 items-center justify-center rounded-xl bg-tone-blue-soft text-tone-blue" aria-hidden>
          <Trophy className="size-6" />
        </span>
        <div>
          <h1 className="text-xl font-semibold">Success Tracker</h1>
          <p className="text-sm text-muted-foreground">Your course’s batches, live missions and students.</p>
        </div>
      </div>
      <BatchForm programs={programs} f={f} setF={setF} />
      <Button className="mt-4 w-full" disabled={busy || !ready(f)} onClick={() => void make(f)}>
        Make the first batch
      </Button>
    </div>
  )
}

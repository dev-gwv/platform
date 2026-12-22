import { useEffect, useState } from 'react'
import { Trophy } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/shared/ui/button'
import { Dialog, DialogContent, DialogFooter } from '@/shared/ui/dialog'
import { Input } from '@/shared/ui/input'
import { Select } from '@/shared/ui/select'
import { Switch } from '@/shared/ui/switch'
import { IconTile } from '@/shared/ui/icon-tile'
import { todayInIndia } from '@/shared/ui/days-left'
import { useBatches, useCreateBatch, useCreateProgram } from '../api'
import { istInstant, istWhen } from '../format'
import { Field, need, sayError, useStudioName } from './settings/kit'
import { appTitleFor, copySource, missionRange, startProgram } from './settings/logic'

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
  /** Empty until it is picked: a guessed time made every live "missed" when the class ran at another hour. */
  time: string
  /** "Same settings and certificate as Batch 7". */
  copy: boolean
}

/** `programId`: the program of the batch that is open, when there is one. */
const blank = (programs: Program[], studio: string, programId?: string | null): Form => ({
  program: startProgram(programs, programId, NEW),
  programName: '',
  appTitle: appTitleFor(studio),
  name: '',
  startsOn: todayInIndia(),
  from: '1',
  missions: '12',
  time: '',
  copy: true,
})

/** Program (picked, or a new one) and a batch, with its missions made weekly from the first live class. */
function BatchForm({ programs, f, setF, copyFrom }: { programs: Program[]; f: Form; setF: (f: Form) => void; copyFrom: string | null }) {
  const r = missionRange(f.from, f.missions)
  const first = f.startsOn && f.time ? istInstant(f.startsOn, f.time) : null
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
            <Input value={f.programName} maxLength={120} onChange={(e) => setF({ ...f, programName: e.target.value })} placeholder="Wedding Photography Mastery" className={need(!!f.programName.trim())} />
          </Field>
          <Field label="Title of the student app">
            <Input value={f.appTitle} maxLength={60} onChange={(e) => setF({ ...f, appTitle: e.target.value })} className={need(!!f.appTitle.trim())} />
          </Field>
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Batch name">
          <Input value={f.name} maxLength={120} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Batch 7" className={need(!!f.name.trim())} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="From mission">
            <Input inputMode="numeric" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} />
          </Field>
          <Field label="To mission">
            <Input inputMode="numeric" value={f.missions} onChange={(e) => setF({ ...f, missions: e.target.value })} />
          </Field>
        </div>
        <Field label={`Mission ${r.from} live on`}>
          <Input type="date" value={f.startsOn} onChange={(e) => setF({ ...f, startsOn: e.target.value })} className={need(!!f.startsOn)} />
        </Field>
        <Field label="At (India time)">
          <Input type="time" value={f.time} onChange={(e) => setF({ ...f, time: e.target.value })} className={need(!!f.time)} />
        </Field>
      </div>
      {copyFrom && (
        <div className="rounded-xl border border-border bg-card px-3 py-2.5">
          <Switch checked={f.copy} onChange={(copy) => setF({ ...f, copy })} label={`Same settings and certificate as ${copyFrom}`} />
        </div>
      )}
      <p className="text-sm text-muted-foreground" aria-live="polite">
        {first
          ? `${r.count === 1 ? `Mission ${r.from}` : `Missions ${r.from} to ${r.to}, one a week`} from ${istWhen(first)}.`
          : `Pick the day and time of mission ${r.from}'s live class.`}
      </p>
    </div>
  )
}

function useMakeBatch(onMade: (id: string) => void, copyId: string | null) {
  const program = useCreateProgram()
  const batch = useCreateBatch()
  async function make(f: Form) {
    try {
      const programId = f.program === NEW ? (await program.mutateAsync({ name: f.programName.trim(), app_title: f.appTitle.trim() || 'Success Tracker' })).id : f.program
      const r = missionRange(f.from, f.missions)
      const made = await batch.mutateAsync({
        program_id: programId,
        name: f.name.trim(),
        starts_on: f.startsOn || null,
        mission_count: r.count,
        first_number: r.from,
        status: 'active',
        first_live_at: istInstant(f.startsOn, f.time),
        ...(f.copy && copyId ? { copy_from: copyId } : {}),
      })
      toast.success('Batch made.')
      onMade(made.id)
      return true
    } catch (e) {
      toast.error(sayError(e, 'We could not make the batch.'))
      return false
    }
  }
  return { make, busy: program.isPending || batch.isPending }
}

const ready = (f: Form) => !!f.name.trim() && !!f.startsOn && !!f.time && (f.program !== NEW || (!!f.programName.trim() && !!f.appTitle.trim()))

export function NewBatchDialog({
  open,
  onOpenChange,
  programs,
  programId,
  onMade,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  programs: Program[]
  /** The program of the batch that is open: the new batch starts on it. */
  programId: string
  onMade: (id: string) => void
}) {
  const studio = useStudioName()
  const batches = useBatches().data?.batches ?? []
  const [f, setF] = useState(() => blank(programs, studio, programId))
  // The batch whose settings, certificate and Zoom link the new one starts with.
  const source = copySource(batches, f.program)
  const { make, busy } = useMakeBatch(onMade, source?.id ?? null)
  useEffect(() => {
    if (open) setF(blank(programs, studio, programId))
  }, [open, programs, studio, programId])
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="New batch" className="max-w-xl">
        <BatchForm programs={programs} f={f} setF={setF} copyFrom={source?.name ?? null} />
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
  const studio = useStudioName()
  const [f, setF] = useState(() => blank(programs, studio))
  const { make, busy } = useMakeBatch(onMade, null)
  return (
    <div className="mx-auto w-full max-w-xl rounded-2xl border border-border bg-card p-6 shadow-sm">
      <div className="mb-4 flex items-center gap-3">
        <IconTile icon={Trophy} tone="blue" size="lg" />
        <div>
          <h1 className="text-xl font-semibold">Success Tracker</h1>
          <p className="text-sm text-muted-foreground">Your course’s batches, live classes and students.</p>
        </div>
      </div>
      <BatchForm programs={programs} f={f} setF={setF} copyFrom={null} />
      <Button className="mt-4 w-full" disabled={busy || !ready(f)} onClick={() => void make(f)}>
        Make the first batch
      </Button>
    </div>
  )
}

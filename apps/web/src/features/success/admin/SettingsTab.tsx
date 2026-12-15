import { useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { toast } from 'sonner'
import type { StBatch, StSettings } from '@ipc/contracts'
import { ApiError } from '@/shared/api/client'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { Select } from '@/shared/ui/select'
import { Segmented } from '@/shared/ui/segmented'
import { Switch } from '@/shared/ui/switch'
import { cn } from '@/shared/ui/cn'
import { useSheetPreview, useSheetSync, useUpdateBatch, useUpdateProgram } from '../api'
import { ago } from '../format'
import { Field } from './MissionsTab'

type Program = { id: string; name: string; app_title: string }

/** Everything a batch is set up with, editable again at any time (0324). */
export function SettingsTab({ batch, programs }: { batch: StBatch; programs: Program[] }) {
  return (
    <div className="grid gap-5 xl:grid-cols-2">
      <BatchCard batch={batch} programs={programs} />
      <SignInCard batch={batch} />
      <PointsCard batch={batch} />
      <AssignmentsCard batch={batch} />
      <PaidListCard batch={batch} />
      <ProgramCard program={programs.find((p) => p.id === batch.program_id) ?? null} />
    </div>
  )
}

function Card({
  title,
  children,
  className,
}: {
  title: string
  children: React.ReactNode
  className?: string
}) {
  return (
    <section className={cn('rounded-2xl border border-border bg-card p-5 shadow-sm', className)}>
      <h2 className="mb-3 text-lg font-semibold">{title}</h2>
      {children}
    </section>
  )
}

const saved = (what: string) => ({
  onSuccess: () => toast.success(`${what} saved.`),
  onError: (e: unknown) =>
    toast.error(e instanceof ApiError ? e.message : `We could not save the ${what.toLowerCase()}.`),
})

function BatchCard({ batch, programs }: { batch: StBatch; programs: Program[] }) {
  const save = useUpdateBatch()
  const [f, setF] = useState({
    name: batch.name,
    program_id: batch.program_id,
    starts_on: batch.starts_on ?? '',
    mission_count: String(batch.mission_count),
    status: batch.status,
  })
  useEffect(() => {
    setF({
      name: batch.name,
      program_id: batch.program_id,
      starts_on: batch.starts_on ?? '',
      mission_count: String(batch.mission_count),
      status: batch.status,
    })
  }, [batch])
  return (
    <Card title="Batch">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Name">
          <Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        </Field>
        <Field label="Program">
          <Select value={f.program_id} onChange={(e) => setF({ ...f, program_id: e.target.value })}>
            {programs.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Starts on">
          <Input
            type="date"
            value={f.starts_on}
            onChange={(e) => setF({ ...f, starts_on: e.target.value })}
          />
        </Field>
        <Field label="Missions">
          <Input
            inputMode="numeric"
            value={f.mission_count}
            onChange={(e) => setF({ ...f, mission_count: e.target.value })}
          />
        </Field>
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <Segmented
          label="Batch status"
          value={f.status}
          onChange={(status) => setF({ ...f, status })}
          options={[
            { value: 'active', label: 'Running' },
            { value: 'finished', label: 'Finished' },
            { value: 'draft', label: 'Draft' },
            { value: 'archived', label: 'Archived' },
          ]}
        />
        <Button
          disabled={save.isPending || !f.name.trim()}
          onClick={() =>
            save.mutate(
              {
                id: batch.id,
                name: f.name.trim(),
                program_id: f.program_id,
                starts_on: f.starts_on || null,
                mission_count: Number(f.mission_count) || 12,
                status: f.status,
              },
              saved('Batch'),
            )
          }
        >
          Save
        </Button>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        Students can sign in to a running batch only.
      </p>
    </Card>
  )
}

/** Open sign-in (0327): on, any mobile number joins the batch with a name; off, only the student list. */
function SignInCard({ batch }: { batch: StBatch }) {
  const save = useUpdateBatch()
  const [on, setOn] = useState(batch.open_signin)
  useEffect(() => {
    setOn(batch.open_signin)
  }, [batch.open_signin])
  return (
    <Card title="Sign-in">
      <Switch
        checked={on}
        disabled={save.isPending}
        onChange={(next) => {
          setOn(next)
          save.mutate(
            { id: batch.id, open_signin: next },
            {
              onSuccess: () => toast.success(next ? 'Anyone with a mobile number can join.' : 'Only the student list can sign in.'),
              onError: (e: unknown) => {
                setOn(!next)
                toast.error(e instanceof ApiError ? e.message : 'We could not save that.')
              },
            },
          )
        }}
        label="Anyone with a mobile number can join"
        description={
          on
            ? 'A new number types their name and joins. They show on Students as "Joined themselves".'
            : 'Only numbers on the student list can sign in.'
        }
      />
    </Card>
  )
}

function num(v: string, lo: number, hi: number, d: number) {
  const n = Number(v)
  return Number.isFinite(n) && v.trim() !== '' ? Math.min(hi, Math.max(lo, Math.round(n))) : d
}

function PointsCard({ batch }: { batch: StBatch }) {
  const save = useUpdateBatch()
  const s = batch.settings
  const make = (x: StSettings) => ({
    live: String(x.points.live),
    till_end: String(x.points.till_end),
    streak_bonus: String(x.points.streak_bonus),
    min_pct: String(x.stayed.min_pct),
    last_min: String(x.stayed.last_min),
    certificate_pct: String(x.certificate_pct),
  })
  const [f, setF] = useState(() => make(s))
  useEffect(() => {
    setF(make(batch.settings))
  }, [batch.settings])
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) =>
    setF((p) => ({ ...p, [k]: e.target.value }))
  return (
    <Card title="Points and rules">
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Came to the live">
          <Input inputMode="numeric" value={f.live} onChange={set('live')} />
        </Field>
        <Field label="Stayed till the end">
          <Input inputMode="numeric" value={f.till_end} onChange={set('till_end')} />
        </Field>
        <Field label="Streak bonus a week (0 = off)">
          <Input inputMode="numeric" value={f.streak_bonus} onChange={set('streak_bonus')} />
        </Field>
        <Field label="Stayed: % of the live">
          <Input inputMode="numeric" value={f.min_pct} onChange={set('min_pct')} />
        </Field>
        <Field label="…and there for the last (min)">
          <Input inputMode="numeric" value={f.last_min} onChange={set('last_min')} />
        </Field>
        <Field label="Certificate at success %">
          <Input inputMode="numeric" value={f.certificate_pct} onChange={set('certificate_pct')} />
        </Field>
      </div>
      <div className="mt-3 flex items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          Stayed till the end = there for {f.min_pct}% of the live and still there {f.last_min}{' '}
          minutes before it ended.
        </p>
        <Button
          disabled={save.isPending}
          onClick={() =>
            save.mutate(
              {
                id: batch.id,
                settings: {
                  ...s,
                  points: {
                    ...s.points,
                    live: num(f.live, 0, 10000, 300),
                    till_end: num(f.till_end, 0, 10000, 100),
                    streak_bonus: num(f.streak_bonus, 0, 10000, 0),
                  },
                  stayed: {
                    min_pct: num(f.min_pct, 1, 100, 80),
                    last_min: num(f.last_min, 0, 120, 10),
                  },
                  certificate_pct: num(f.certificate_pct, 1, 100, 80),
                },
              },
              saved('Points'),
            )
          }
        >
          Save
        </Button>
      </div>
    </Card>
  )
}

const COLS = [
  { key: 'name', label: 'Name' },
  { key: 'phone', label: 'Phone' },
  { key: 'email', label: 'Email' },
  { key: 'paid', label: 'Paid' },
] as const

function PaidListCard({ batch }: { batch: StBatch }) {
  const save = useUpdateBatch()
  const preview = useSheetPreview()
  const sync = useSheetSync()
  const [url, setUrl] = useState(batch.paid_sheet_url ?? '')
  const [map, setMap] = useState(batch.paid_sheet_map ?? null)
  useEffect(() => {
    setUrl(batch.paid_sheet_url ?? '')
    setMap(batch.paid_sheet_map ?? null)
  }, [batch.paid_sheet_url, batch.paid_sheet_map])
  const header = preview.data?.header ?? []
  return (
    <Card title="Paid list (Google Sheet)" className="xl:col-span-2">
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-[280px] flex-1">
          <Field label="Sheet link, shared as “Anyone with the link can view”">
            <Input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://docs.google.com/spreadsheets/d/…"
              className={!url ? 'border-tone-amber' : 'border-tone-green/50'}
            />
          </Field>
        </div>
        <Button
          variant="outline"
          disabled={!url.trim() || preview.isPending}
          onClick={() =>
            preview.mutate(
              { batchId: batch.id, url: url.trim() },
              {
                onSuccess: (r) => setMap((m) => m ?? r.guess),
                onError: (e) =>
                  toast.error(e instanceof ApiError ? e.message : 'The sheet could not be read.'),
              },
            )
          }
        >
          Read the sheet
        </Button>
      </div>
      {header.length > 0 && map && (
        <div className="mt-4 space-y-3">
          <div className="grid gap-3 sm:grid-cols-4">
            {COLS.map((c) => (
              <Field key={c.key} label={`${c.label} column`}>
                <Select
                  value={String(map[c.key])}
                  onChange={(e) => setMap({ ...map, [c.key]: Number(e.target.value) })}
                >
                  {c.key !== 'phone' && (
                    <option value="-1">
                      {c.key === 'paid' ? 'None: everyone listed paid' : 'None'}
                    </option>
                  )}
                  {header.map((h, i) => (
                    <option key={i} value={i}>
                      {h || `Column ${i + 1}`}
                    </option>
                  ))}
                </Select>
              </Field>
            ))}
          </div>
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-muted-foreground">
                  {COLS.map((c) => (
                    <th key={c.key} className="px-3 py-2 font-medium">
                      {c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {preview.data!.rows.map((r, i) => (
                  <tr key={i} className="border-b border-border last:border-b-0">
                    {COLS.map((c) => (
                      <td key={c.key} className="px-3 py-1.5">
                        {map[c.key] >= 0 ? (r[map[c.key]] ?? '') : '—'}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <p
          className={cn(
            'text-sm',
            batch.paid_sync_error ? 'text-tone-rose' : 'text-muted-foreground',
          )}
        >
          {batch.paid_sync_error ??
            (batch.paid_synced_at
              ? `Synced ${ago(batch.paid_synced_at)}. Syncs every hour by itself.`
              : 'Read the sheet, check the columns, then Save.')}
        </p>
        <div className="flex gap-2">
          <Button
            variant="outline"
            disabled={!batch.paid_sheet_url || !batch.paid_sheet_map || sync.isPending}
            onClick={() =>
              sync.mutate(batch.id, {
                onSuccess: (r) => (r.ok ? toast.success(r.message) : toast.error(r.message)),
                onError: (e) =>
                  toast.error(e instanceof ApiError ? e.message : 'The sheet could not be read.'),
              })
            }
          >
            <RefreshCw className={cn(sync.isPending && 'animate-spin')} aria-hidden /> Sync paid
            list
          </Button>
          <Button
            disabled={save.isPending}
            onClick={() =>
              save.mutate(
                {
                  id: batch.id,
                  paid_sheet_url: url.trim() || null,
                  paid_sheet_map: url.trim() ? map : null,
                },
                saved('Paid list'),
              )
            }
          >
            Save
          </Button>
        </div>
      </div>
    </Card>
  )
}

function ProgramCard({ program }: { program: Program | null }) {
  const save = useUpdateProgram()
  const [f, setF] = useState({ name: program?.name ?? '', app_title: program?.app_title ?? '' })
  useEffect(() => {
    setF({ name: program?.name ?? '', app_title: program?.app_title ?? '' })
  }, [program])
  if (!program) return null
  return (
    <Card title="Program">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Program name">
          <Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        </Field>
        <Field label="Student app title">
          <Input
            value={f.app_title}
            onChange={(e) => setF({ ...f, app_title: e.target.value })}
            placeholder="IPC Success Tracker"
          />
        </Field>
      </div>
      <div className="mt-3 flex items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          Students sign in at{' '}
          <span className="font-medium text-foreground">{window.location.origin}/success</span>
        </p>
        <Button
          disabled={save.isPending || !f.name.trim() || !f.app_title.trim()}
          onClick={() =>
            save.mutate(
              { id: program.id, name: f.name.trim(), app_title: f.app_title.trim() },
              saved('Program'),
            )
          }
        >
          Save
        </Button>
      </div>
    </Card>
  )
}

/** When a weekly assignment is due, and where a stuck student writes (0326). */
function AssignmentsCard({ batch }: { batch: StBatch }) {
  const save = useUpdateBatch()
  const s = batch.settings
  const [days, setDays] = useState(String(s.deadline_days))
  const [email, setEmail] = useState(s.help_email ?? '')
  useEffect(() => {
    setDays(String(batch.settings.deadline_days))
    setEmail(batch.settings.help_email ?? '')
  }, [batch.settings])
  const n = num(days, 0, 60, 4)
  const preset = ['3', '4', '5'].includes(days) ? (days as '3' | '4' | '5') : 'other'
  return (
    <Card title="Assignments">
      <div className="space-y-3">
        <div className="space-y-1">
          <p className="text-sm font-medium">Deadline after the live</p>
          <div className="flex flex-wrap items-center gap-2">
            <Segmented
              label="Deadline days"
              value={preset}
              onChange={(v) => setDays(v === 'other' ? (preset === 'other' ? days : '7') : v)}
              options={[
                { value: '3', label: '3 days' },
                { value: '4', label: '4 days' },
                { value: '5', label: '5 days' },
                { value: 'other', label: 'Other' },
              ]}
            />
            {preset === 'other' && (
              <Input
                inputMode="numeric"
                value={days}
                onChange={(e) => setDays(e.target.value)}
                className="w-20"
                aria-label="Days after the live"
              />
            )}
          </div>
          <p className="text-sm text-muted-foreground">
            A live on Saturday is due{' '}
            {n === 0 ? 'that night' : `${n} day${n === 1 ? '' : 's'} later`}, at 11:59 pm India
            time. An assignment can still have its own date.
          </p>
        </div>
        <Field label="Help email for students">
          <Input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="help@yourstudio.in"
          />
        </Field>
      </div>
      <div className="mt-3 flex justify-end">
        <Button
          disabled={save.isPending}
          onClick={() =>
            save.mutate(
              {
                id: batch.id,
                settings: { ...s, deadline_days: n, help_email: email.trim() || null },
              },
              saved('Assignment settings'),
            )
          }
        >
          Save
        </Button>
      </div>
    </Card>
  )
}

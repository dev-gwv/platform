import { useState } from 'react'
import { Plus, RefreshCw, Sheet } from 'lucide-react'
import { toast } from 'sonner'
import type { StBatch, StOverview } from '@ipc/contracts'
import { ApiError } from '@/shared/api/client'
import { useUrlParam } from '@/shared/hooks/use-url-param'
import { Button } from '@/shared/ui/button'
import { Select } from '@/shared/ui/select'
import { ErrorState } from '@/shared/ui/states'
import { SkeletonCards } from '@/shared/ui/skeleton'
import { cn } from '@/shared/ui/cn'
import { useBatches, useOverview, useZoomSync, useSheetSync } from '../api'
import { ago } from '../format'
import { Overview } from './Overview'
import { MissionsTab, MissionDialog } from './MissionsTab'
import { StudentsTab } from './StudentsTab'
import { SettingsTab } from './SettingsTab'
import { ToCheckTab } from './ToCheckTab'
import { NewBatchDialog, FirstBatch } from './BatchDialogs'

const TABS = [
  { key: 'overview', label: 'Overview' },
  { key: 'missions', label: 'Missions' },
  { key: 'check', label: 'To check' },
  { key: 'students', label: 'Students' },
  { key: 'settings', label: 'Settings' },
] as const
type TabKey = (typeof TABS)[number]['key']

/**
 * The Success Tracker for the studio (0324, /ai/success): one batch at a
 * time -- its numbers, missions, students and settings. Owners and admins.
 */
export function SuccessAdmin() {
  const list = useBatches()
  const [batchParam, setBatch] = useUrlParam('batch')
  const [tabParam, setTab] = useUrlParam('tab', 'overview')
  const [newBatch, setNewBatch] = useState(false)
  const [newMission, setNewMission] = useState(false)
  const tab = (TABS.some((t) => t.key === tabParam) ? tabParam : 'overview') as TabKey

  if (list.isPending) return <SkeletonCards count={3} />
  if (list.isError) return <ErrorState error={list.error} onRetry={() => void list.refetch()} />
  const { programs, batches } = list.data
  if (!batches.length) return <FirstBatch programs={programs} onMade={(id) => setBatch(id)} />

  const batch =
    batches.find((b) => b.id === batchParam) ??
    batches.find((b) => b.status === 'active') ??
    batches[0]!
  return (
    <Batch
      batch={batch}
      batches={batches}
      programs={programs}
      tab={tab}
      setTab={setTab}
      setBatch={setBatch}
      newBatch={newBatch}
      setNewBatch={setNewBatch}
      newMission={newMission}
      setNewMission={setNewMission}
    />
  )
}

function Batch({
  batch,
  batches,
  programs,
  tab,
  setTab,
  setBatch,
  newBatch,
  setNewBatch,
  newMission,
  setNewMission,
}: {
  batch: StBatch
  batches: StBatch[]
  programs: { id: string; name: string; app_title: string }[]
  tab: TabKey
  setTab: (t: string) => void
  setBatch: (id: string) => void
  newBatch: boolean
  setNewBatch: (o: boolean) => void
  newMission: boolean
  setNewMission: (o: boolean) => void
}) {
  const toCheck = useOverview(batch.id).data?.to_check ?? 0

  return (
    <div className="flex flex-col gap-5">
      <Header
        batch={batch}
        batches={batches}
        onPick={setBatch}
        onNewBatch={() => setNewBatch(true)}
        onNewMission={() => setNewMission(true)}
        onSettings={() => setTab('settings')}
      />
      <div
        role="tablist"
        aria-label="Success Tracker"
        className="flex gap-1 border-b border-border"
      >
        {TABS.map((t) => (
          <button
            key={t.key}
            role="tab"
            type="button"
            aria-selected={tab === t.key}
            onClick={() => setTab(t.key)}
            className={cn(
              '-mb-px h-10 border-b-2 px-3 text-sm font-medium',
              tab === t.key
                ? 'border-tone-blue text-tone-blue'
                : 'border-transparent text-muted-foreground hover:text-foreground',
            )}
          >
            {t.label}
            {t.key === 'check' && toCheck > 0 && (
              <span className="ml-1.5 rounded-full bg-tone-violet-soft px-1.5 py-0.5 text-xs font-semibold text-tone-violet">
                {toCheck}
              </span>
            )}
          </button>
        ))}
      </div>
      {tab === 'overview' && (
        <Overview
          batchId={batch.id}
          onMissions={() => setTab('missions')}
          onCheck={() => setTab('check')}
        />
      )}
      {tab === 'check' && <ToCheckTab batch={batch} />}
      {tab === 'missions' && <MissionsTab batch={batch} />}
      {tab === 'students' && <StudentsTab batch={batch} />}
      {tab === 'settings' && <SettingsTab batch={batch} programs={programs} />}
      <NewBatchDialog
        open={newBatch}
        onOpenChange={setNewBatch}
        programs={programs}
        onMade={(id) => setBatch(id)}
      />
      <MissionDialog open={newMission} onOpenChange={setNewMission} batch={batch} mission={null} />
    </div>
  )
}

function Header({
  batch,
  batches,
  onPick,
  onNewBatch,
  onNewMission,
  onSettings,
}: {
  batch: StBatch
  batches: StBatch[]
  onPick: (id: string) => void
  onNewBatch: () => void
  onNewMission: () => void
  onSettings: () => void
}) {
  const o = useOverview(batch.id).data
  return (
    <header className="flex flex-wrap items-center gap-3">
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2.5">
        <h1 className="text-2xl font-semibold tracking-tight">
          {batch.name} · {batch.program_name}
        </h1>
        {o && (
          <span className="rounded-full bg-tone-green-soft px-2.5 py-0.5 text-sm font-medium text-tone-green">
            Week {o.week} of {batch.mission_count}
          </span>
        )}
        {batches.length > 1 && (
          <Select
            value={batch.id}
            onChange={(e) => onPick(e.target.value)}
            className="h-9 w-48"
            aria-label="Batch"
          >
            {batches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name} · {b.program_name}
              </option>
            ))}
          </Select>
        )}
        <Button variant="ghost" size="sm" onClick={onNewBatch}>
          <Plus aria-hidden /> New batch
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {o && <ZoomButton o={o} />}
        {o && <PaidButton o={o} batchId={batch.id} onSettings={onSettings} />}
        <Button onClick={onNewMission} className="bg-tone-blue text-white hover:bg-tone-blue/90">
          <Plus aria-hidden /> New mission
        </Button>
      </div>
    </header>
  )
}

/** "Zoom synced 4 min ago": a tap syncs the latest live that has run and has a meeting id. */
function ZoomButton({ o }: { o: StOverview }) {
  const sync = useZoomSync()
  const latest = [...o.missions].reverse().find((m) => m.past && m.zoom_meeting_id)
  if (!o.zoom.configured) {
    return (
      <Button
        variant="outline"
        onClick={() =>
          toast.info(
            'Add ZOOM_ACCOUNT_ID, ZOOM_CLIENT_ID and ZOOM_CLIENT_SECRET to the server. Until then, upload Zoom’s CSV on each mission.',
          )
        }
      >
        <RefreshCw aria-hidden /> Add your Zoom keys
      </Button>
    )
  }
  return (
    <Button
      variant="outline"
      disabled={sync.isPending || !latest}
      title={
        latest ? `Sync mission ${latest.number} from Zoom` : 'Add a Zoom meeting ID to a mission'
      }
      onClick={() =>
        latest &&
        sync.mutate(latest.id, {
          onSuccess: (r) => (r.ok ? toast.success(r.message) : toast.error(r.message)),
          onError: (e) =>
            toast.error(e instanceof ApiError ? e.message : 'Zoom could not be reached.'),
        })
      }
    >
      <RefreshCw className={cn(sync.isPending && 'animate-spin')} aria-hidden />
      {o.zoom.last_synced_at ? `Zoom synced ${ago(o.zoom.last_synced_at)}` : 'Sync from Zoom'}
    </Button>
  )
}

function PaidButton({
  o,
  batchId,
  onSettings,
}: {
  o: StOverview
  batchId: string
  onSettings: () => void
}) {
  const sync = useSheetSync()
  if (!o.paid.configured) {
    return (
      <Button variant="outline" onClick={onSettings}>
        <Sheet aria-hidden /> Paid list: {o.paid.matched} · add sheet
      </Button>
    )
  }
  return (
    <Button
      variant="outline"
      disabled={sync.isPending}
      title={
        o.paid.error ?? (o.paid.synced_at ? `Synced ${ago(o.paid.synced_at)}` : 'Not synced yet')
      }
      className={cn(o.paid.error && 'border-tone-rose/50 text-tone-rose')}
      onClick={() =>
        sync.mutate(batchId, {
          onSuccess: (r) => (r.ok ? toast.success(r.message) : toast.error(r.message)),
          onError: (e) =>
            toast.error(e instanceof ApiError ? e.message : 'The sheet could not be read.'),
        })
      }
    >
      <RefreshCw className={cn(sync.isPending && 'animate-spin')} aria-hidden /> Paid list:{' '}
      {o.paid.matched} matched
    </Button>
  )
}

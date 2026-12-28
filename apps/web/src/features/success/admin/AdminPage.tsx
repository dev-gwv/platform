import { useCallback, useRef, useState } from 'react'
import { Check, ChevronDown, Plus } from 'lucide-react'
import type { StBatch } from '@ipc/contracts'
import { useUrlParam } from '@/shared/hooks/use-url-param'
import { useConfirm } from '@/shared/ui/confirm'
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui/popover'
import { ErrorState } from '@/shared/ui/states'
import { SkeletonCards } from '@/shared/ui/skeleton'
import { cn } from '@/shared/ui/cn'
import { useBatches, useOverview } from '../api'
import { ThisWeek } from './ThisWeek'
import { MissionsTab } from './MissionsTab'
import { StudentsTab } from './StudentsTab'
import { SettingsTab } from './SettingsTab'
import { ToCheckTab } from './ToCheckTab'
import { NewBatchDialog, FirstBatch } from './BatchDialogs'
import { useGo } from './parts'
import { leaveSettingsAsk } from './settings/logic'
import { WatchHow } from '@/features/help/WatchHow'
import { missionChip } from './week'

const TABS = [
  { key: 'week', label: 'This week' },
  { key: 'missions', label: 'Missions' },
  { key: 'check', label: 'To check' },
  { key: 'students', label: 'Students' },
  { key: 'settings', label: 'Settings' },
] as const
type TabKey = (typeof TABS)[number]['key']

const STATUS_WORD: Record<StBatch['status'], string | null> = {
  active: null,
  draft: 'Not started',
  finished: 'Finished',
  archived: 'Archived',
}

/**
 * The Success Tracker for the studio (0324, /ai/success): one batch at a
 * time. The header is the batch (its title switches batch) and where the
 * course is; the tabs are This week, Missions, To check, Students, Settings,
 * each addressed by `?tab=`. Owners and admins.
 */
export function SuccessAdmin() {
  const list = useBatches()
  const [batchParam, setBatch] = useUrlParam('batch')
  const [tabParam] = useUrlParam('tab', 'week')
  const [newBatch, setNewBatch] = useState(false)
  const go = useGo()
  const confirm = useConfirm()
  // Settings names the sections that hold something typed and not saved; none again as it closes.
  const unsaved = useRef<string[]>([])
  const onUnsaved = useCallback((sections: string[]) => {
    unsaved.current = sections
  }, [])
  // "overview" is what This week was called: an old link still lands on it.
  const tab = (TABS.some((t) => t.key === tabParam) ? tabParam : 'week') as TabKey

  if (list.isPending) return <SkeletonCards count={3} />
  if (list.isError) return <ErrorState error={list.error} onRetry={() => void list.refetch()} />
  const { programs, batches } = list.data
  if (!batches.length) return <FirstBatch programs={programs} onMade={(id) => setBatch(id)} />

  const batch = batches.find((b) => b.id === batchParam) ?? batches.find((b) => b.status === 'active') ?? batches[0]!
  // What is typed in Settings is kept, but it is not saved: before another tab or another batch takes it off the screen, ask.
  const mayLeave = async (): Promise<boolean> => tab !== 'settings' || !unsaved.current.length || confirm(leaveSettingsAsk(unsaved.current))
  const leaveThen = (then: () => void) => void mayLeave().then((yes) => yes && then())
  // A tab pressed by hand starts clean: the filters a link carried (Students' show, Settings' section, To check's mission) go.
  const setTab = (t: TabKey) => {
    const open = () => go({ tab: t === 'week' ? null : t, show: null, section: null, m: null, which: null }, { replace: true })
    if (t === tab) open()
    else leaveThen(open)
  }

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <Header tab={tab} batch={batch} batches={batches} onPick={(id) => leaveThen(() => setBatch(id))} onNewBatch={() => leaveThen(() => setNewBatch(true))} />
      <Tabs batchId={batch.id} tab={tab} setTab={setTab} />
      {tab === 'week' && <ThisWeek batch={batch} />}
      {tab === 'missions' && <MissionsTab batch={batch} />}
      {tab === 'check' && <ToCheckTab batch={batch} />}
      {tab === 'students' && <StudentsTab batch={batch} />}
      {tab === 'settings' && <SettingsTab batch={batch} programs={programs} onUnsaved={onUnsaved} />}
      <NewBatchDialog open={newBatch} onOpenChange={setNewBatch} programs={programs} programId={batch.program_id} onMade={(id) => setBatch(id)} />
    </div>
  )
}

function Tabs({ batchId, tab, setTab }: { batchId: string; tab: TabKey; setTab: (t: TabKey) => void }) {
  const toCheck = useOverview(batchId).data?.to_check ?? 0
  return (
    // Five tabs are wider than a phone: the strip scrolls sideways, the page never does.
    <div role="tablist" aria-label="Success Tracker" className="flex gap-0.5 overflow-x-auto border-b border-border [scrollbar-width:none] sm:gap-1">
      {TABS.map((t) => (
        <button
          key={t.key}
          role="tab"
          type="button"
          aria-selected={tab === t.key}
          onClick={() => setTab(t.key)}
          className={cn(
            '-mb-px h-10 shrink-0 whitespace-nowrap border-b-2 px-1.5 text-[13px] font-medium sm:px-3 sm:text-sm',
            tab === t.key ? 'border-tone-blue text-tone-blue' : 'border-transparent text-muted-foreground hover:text-foreground',
          )}
        >
          {t.label}
          {t.key === 'check' && toCheck > 0 && (
            <span className="ml-1 rounded-full bg-tone-blue-soft px-1.5 py-0.5 text-xs font-semibold tabular-nums text-tone-blue sm:ml-1.5">{toCheck}</span>
          )}
        </button>
      ))}
    </div>
  )
}

/** The batch's name is the switcher (its menu ends with "+ New batch"); beside it, where the course is. */
/** Each tab's own video (English and हिन्दी), beside the batch's name. */
const TAB_VIDEO: Record<string, string> = { week: 'success-attendance', missions: 'success-missions', check: 'success-check', students: 'success-students', settings: 'success-reminders' }

function Header({
  tab,
  batch,
  batches,
  onPick,
  onNewBatch,
}: {
  tab: string
  batch: StBatch
  batches: StBatch[]
  onPick: (id: string) => void
  onNewBatch: () => void
}) {
  const o = useOverview(batch.id).data
  const [open, setOpen] = useState(false)
  const chip = o ? missionChip(o, Date.now()) : null
  return (
    <header className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <Popover open={open} onOpenChange={setOpen}>
        <h1 className="min-w-0 max-w-full">
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label={`${batch.name} · ${batch.program_name}. Change batch`}
              className="flex max-w-full items-center gap-2 rounded-xl border border-border bg-card px-3 py-1.5 text-left shadow-sm hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="min-w-0 text-xl font-semibold leading-tight tracking-tight sm:text-2xl">
                {batch.name} <span className="font-normal text-muted-foreground">·</span> {batch.program_name}
              </span>
              <ChevronDown className={cn('size-5 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')} aria-hidden />
            </button>
          </PopoverTrigger>
        </h1>
        <PopoverContent className="w-80 max-w-[calc(100vw-2rem)] p-1">
          <ul role="listbox" aria-label="Batches" className="max-h-72 overflow-y-auto">
            {batches.map((b) => {
              const on = b.id === batch.id
              const status = STATUS_WORD[b.status]
              return (
                <li key={b.id}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={on}
                    onClick={() => {
                      setOpen(false)
                      if (!on) onPick(b.id)
                    }}
                    className={cn('flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm hover:bg-muted', on && 'bg-muted/60')}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{b.name}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {b.program_name}
                        {status ? ` · ${status}` : ''}
                      </span>
                    </span>
                    {on && <Check className="size-4 shrink-0 text-primary" aria-hidden />}
                  </button>
                </li>
              )
            })}
          </ul>
          <div className="mt-1 border-t border-border pt-1">
            <button
              type="button"
              onClick={() => {
                setOpen(false)
                onNewBatch()
              }}
              className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm font-medium text-primary hover:bg-primary/10"
            >
              <Plus className="size-4" aria-hidden /> New batch
            </button>
          </div>
        </PopoverContent>
      </Popover>
      {chip && <span className="rounded-full border border-border bg-muted px-2.5 py-0.5 text-sm font-medium">{chip}</span>}
      {TAB_VIDEO[tab] && <WatchHow key={tab} tutorialKey={TAB_VIDEO[tab]!} />}
    </header>
  )
}

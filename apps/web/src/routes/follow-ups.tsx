import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useLocation, useNavigate } from '@tanstack/react-router'
import { AlarmClock, BarChart3, CalendarClock, Download, Ellipsis, FileUp, KanbanSquare, List, PhoneCall, QrCode, Search, Settings2, SlidersHorizontal, X } from 'lucide-react'
import { AuthedPage } from '@/shared/layout/AuthedPage'
import { LeadLimitLine } from '@/features/billing/LeadLimitLine'
import { PageHeader } from '@/shared/layout/page-header'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { Segmented } from '@/shared/ui/segmented'
import { SkeletonList } from '@/shared/ui/skeleton'
import { ErrorState } from '@/shared/ui/states'
import { SEARCH_MIN, useLateFollowUps, useLeadCards, useLeadCounts, useLeadPages, useLeadSearch, useSavedViews } from '@/features/crm/api'
import { leadFilterParams, localDayStart, pageRows } from '@/features/crm/lead-pages'
import { ShowMoreLeads } from '@/features/crm/ShowMoreLeads'
import { LeadStrip } from '@/features/crm/LeadStrip'
import { ConnectFacebookCard } from '@/features/facebook/ConnectFacebookCard'
import { AddLeadDialog } from '@/features/crm/AddLeadDialog'
import { LeadDrawerById } from '@/features/crm/LeadDrawerById'
import { ViewPicker, type ViewChoice } from '@/features/crm/ViewPicker'
import { viewName } from '@/features/crm/builtin-views'
import { toLeadQuery, toSavedQuery } from '@/features/crm/views'
import { EMPTY_QUERY, type LeadQuery, type QuickFilter } from '@/features/crm/leads'
import { InboxTab } from '@/features/crm/tabs/InboxTab'
import { FollowUpBoardTab, PipelineTab } from '@/features/crm/tabs/BoardTabs'
import { BoardFilters } from '@/features/crm/BoardFilters'
import { CsvImport } from '@/features/crm/tabs/ImportsTab'
import { DownloadButtons } from '@/features/enquiry-forms/parts'
import { boardScopeFor } from '@/features/crm/FollowUpOnRow'
import { Dialog, DialogContent } from '@/shared/ui/dialog'
import { RowMenu, type RowMenuItem } from '@/shared/ui/row-menu'
import { useAccess } from '@/shared/auth/useAccess'
import { useAuth } from '@/shared/auth/AuthProvider'
import { NO_EXTRAS, NO_FACETS, activeExtrasCount, activeFacetCount, applyExtras, applyFacets, type LeadExtras, type LeadFacets } from '@/features/crm/board-filters'
import { DateField } from '@/shared/ui/date-field'
import { cn } from '@/shared/ui/cn'

const FACETS_KEY = 'crm:facets'
const NO_LEADS: readonly never[] = []
const EXTRAS_KEY = 'crm:extras'
type Mode = 'list' | 'board' | 'pipeline'

/** Read something this browser remembered; a private window just gets the default. */
function remembered<T extends object>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw ? { ...fallback, ...(JSON.parse(raw) as Partial<T>) } : fallback
  } catch {
    return fallback
  }
}
function remember(key: string, value: unknown) {
  try {
    localStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value))
  } catch {
    /* private window: it still works, it just is not remembered */
  }
}

/**
 * One list, and nothing above it but a header and a line of controls.
 *
 * This page used to open with a tab bar, two full-width filter bars, a
 * five-item checklist and four counter cards -- eight blocks before the first
 * lead, on the screen a studio opens every morning to find out who to ring.
 *
 * Every one of those counters was really the size of a list, so the number
 * moved into the name of the view you would click to see it, and the view
 * picker replaced the tabs. What is left is: who you owe a call, in order.
 *
 * Nothing was removed from the product. The stage board is a view; the
 * configuration screens are on /follow-ups/setup; the numbers are in the
 * picker; everything else is a keystroke away on the command palette.
 */
export function FollowUpsPage() {
  const access = useAccess()
  const { loading } = useAuth()
  // A lead link in the bell (given to you, a follow-up due) for someone
  // without the CRM opens that lead on My leads instead (0282).
  if (!loading && !access.hasModule('crm')) return <ToMyLeads />
  return (
    <AuthedPage module="crm">
      <Crm />
    </AuthedPage>
  )
}

function ToMyLeads() {
  const navigate = useNavigate()
  useEffect(() => {
    const lead = new URLSearchParams(window.location.search).get('lead')
    void navigate({ to: '/my-leads', search: (lead ? { lead } : {}) as never, replace: true })
  }, [navigate])
  return null
}

function Crm() {
  const { search } = useLocation()
  const navigate = useNavigate()
  const { session } = useAuth()
  const [view, setView] = useState<ViewChoice | null>(null)
  const [query, setQuery] = useState<LeadQuery>(EMPTY_QUERY)
  const [text, setText] = useState('')
  const [openLead, setOpenLead] = useState<string | null>(null)
  const closeLead = useCallback(() => setOpenLead(null), [])
  const [showArchived, setShowArchived] = useState(false)
  // The strip's "Stuck leads", tapped: only leads whose stage has not moved
  // for 2+ working days, in whichever view is showing.
  const [stuckOnly, setStuckOnly] = useState(false)
  /*
   * Every filter this page ever had is still here -- status, owner, quality,
   * group, the seven chips, saved-view management, columns, density, archived,
   * CSV. It is off until asked for, which is the whole point: the filters were
   * two full-width bars above the list a studio reads every morning.
   */
  const [showFilters, setShowFilters] = useState(false)
  // The facet filters (stage, event, quality, owner, tag, source) stay put
  // between visits: a studio that works "Weddings, hot" works it every day.
  const [facets, setFacetsState] = useState<LeadFacets>(() => remembered(FACETS_KEY, NO_FACETS))
  const setFacets = (f: LeadFacets) => {
    setFacetsState(f)
    remember(FACETS_KEY, f)
  }
  // Behind the Filter button: when the next call is due, event dates, when
  // they came in, budget, hot only, reached or not. Remembered the same way.
  const [extras, setExtrasState] = useState<LeadExtras>(() => remembered(EXTRAS_KEY, NO_EXTRAS))
  const setExtras = (x: LeadExtras) => {
    setExtrasState(x)
    remember(EXTRAS_KEY, x)
  }
  const extrasOn = activeExtrasCount(extras)
  const facetsOn = activeFacetCount(facets)

  /**
   * How the chosen leads are drawn: as a list, bucketed by when they are due,
   * or as the stage board. Separate from WHICH leads, so "Hot leads, on the
   * board" is now a thing that can be asked for.
   */
  // Leads always opens on the pipeline (owner, 10 Oct): a List or Board
  // picked here holds while you stay on the page, and the next visit starts
  // on the pipeline again. It used to be remembered, so one tap on List
  // meant never seeing the pipeline first again.
  const [mode, setMode] = useState<Mode>('pipeline')

  // A ?lead= link (a reminder, a converted enquiry, an alert) opens straight
  // to that lead -- even an archived one -- then clears itself so closing the
  // panel and reloading does not reopen it.
  const linkedLeadId = (search as { lead?: unknown }).lead
  const hasLeadLink = typeof linkedLeadId === 'string' && linkedLeadId.length > 0
  useEffect(() => {
    if (!hasLeadLink) return
    setOpenLead(linkedLeadId as string)
    void navigate({ to: '/follow-ups', search: {} as never, replace: true })
  }, [hasLeadLink]) // fires once, off the initial URL

  // The page reads a page at a time (speed audit, 21 Nov: a studio with
  // 1,372 open leads downloaded 1.31 MB on every open, and past 2,000 the
  // oldest open leads silently fell off). The pipeline asks for each stage's
  // first 30 cards with its own total; the list and the due board ask for a
  // hundred at a time, late first. Every view, saved view, facet and filter
  // goes to the server, so a page is never short; the view counts come from
  // GET /crm/leads/counts; the drawer reads its one lead whole, by id.
  const { data: savedViews } = useSavedViews()

  // One clock for the page, so a lead cannot be "due today" in the picker and
  // "overdue" in the list because two components asked at different moments.
  // A new day (a tab left open overnight) moves it on the next minute.
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const t = setInterval(() => {
      const fresh = new Date()
      if (fresh.toDateString() !== now.toDateString()) setNow(fresh)
    }, 60_000)
    return () => clearInterval(t)
  }, [now])
  const dayStart = localDayStart(now)
  const counts = useLeadCounts(dayStart)
  const c = counts.data
  const notContacted = c?.uncontacted ?? 0
  const viewSizes = useMemo(
    () => (c ? { today: c.today, overdue: c.overdue, uncontacted: c.uncontacted, no_follow_up: c.no_follow_up, hot: c.hot, all: c.all } : undefined),
    [c],
  )

  // Which view to land on is a question about the data, so it can only be
  // answered once the counts are here -- and only once, or every refetch
  // would drag someone back to Today while they were reading something else.
  // The pipeline opens whole; only the list lands on "who do I owe a call".
  const landing = mode === 'list' ? (c && c.today > 0 ? 'today' : c && c.uncontacted > 0 ? 'uncontacted' : 'all') : 'all'
  useEffect(() => {
    if (view === null && !counts.isLoading) setView({ kind: 'builtin', key: landing })
  }, [view, counts.isLoading, landing])

  const current: ViewChoice = view ?? { kind: 'builtin', key: 'today' }
  // No leads are asked for until the view is chosen: before, the page asked
  // for Today while the counts were on their way, then for the view it landed
  // on -- one wasted download on every open.
  const settled = view !== null
  const saved = savedViews ?? []

  // With no open lead, one more row (of any kind) tells an empty studio from
  // one that has booked or lost everything it had.
  const openEmpty = !counts.isLoading && (c?.all ?? 0) === 0
  const anyLead = useLeadCards({ outcome: 'all', includeArchived: true, limit: 1, enabled: openEmpty })

  const label =
    current.kind === 'saved'
      ? (saved.find((v) => v.id === current.id)?.name ?? 'Saved view')
      : viewName(current.key)

  // A saved view's fields, and in the list the list's own chips, merged.
  const savedQuery = useMemo(() => {
    const v = current.kind === 'saved' ? saved.find((x) => x.id === current.id) : undefined
    const base = v ? toLeadQuery(v.query) : null
    if (mode !== 'list') return base
    if (!base) return query === EMPTY_QUERY ? null : query
    return { ...base, filters: [...new Set([...base.filters, ...query.filters])] }
  }, [current, saved, mode, query])

  /** Every filter on screen, as the server reads it. The boards only ever show open leads. */
  const filters = useMemo(() => {
    const p = leadFilterParams({
      view: current.kind === 'builtin' ? current.key : null,
      saved: savedQuery,
      facets,
      extras,
      showArchived,
      now,
    })
    // The due board shows open leads; the pipeline adds the month's bookings
    // to its Booked column (owner-approved design, 12 Dec).
    if (mode !== 'list') p.delete('outcome')
    if (mode === 'pipeline') p.set('outcome', 'board')
    if (stuckOnly) p.set('stuck', '1')
    return p.toString()
  }, [current, savedQuery, facets, extras, showArchived, now, mode, stuckOnly])

  // A quarter of a second of quiet before we ask the server, so typing a phone
  // number is one request and not eleven.
  const [debounced, setDebounced] = useState('')
  useEffect(() => {
    const t = setTimeout(() => setDebounced(text), 250)
    return () => clearTimeout(t)
  }, [text])

  const searching = debounced.trim().length >= SEARCH_MIN
  const found = useLeadSearch(debounced)
  const pages = useLeadPages(filters, settled && mode !== 'pipeline' && !searching)
  const paged = useMemo(() => pageRows(pages.data?.pages), [pages.data])
  const pagedTotal = pages.data?.pages[0]?.total ?? paged.length

  // Search ignores the view and the archive ("where did that person go"), as
  // before: its answer (every lead, archived included) is narrowed by the
  // facets and filters in the browser.
  const unfaceted = searching && found.data ? found.data : paged
  const rows = useMemo(
    () => (searching && found.data ? applyExtras(applyFacets(found.data, facets), extras, now) : paged),
    [searching, found.data, facets, extras, now, paged],
  )

  const chipCounts = useMemo<Record<QuickFilter, number>>(
    () => ({
      due_today: c?.due_today ?? 0,
      overdue: c?.overdue ?? 0,
      hot: c?.hot ?? 0,
      uncontacted: c?.uncontacted ?? 0,
      proposal_sent: c?.proposal_sent ?? 0,
      unassigned: c?.unassigned ?? 0,
      no_follow_up: c?.no_follow_up ?? 0,
    }),
    [c],
  )
  // The card in hand, if there is one, stands in while the drawer reads the
  // whole lead; a ?lead= link to a lead not on screen is read by id alone.
  const selectedCard = openLead ? ([...(found.data ?? []), ...paged].find((l) => l.id === openLead) ?? null) : null
  const isEmptyStudio = openEmpty && !anyLead.isLoading && (anyLead.data?.length ?? 0) === 0 && !searching
  const loadingFirst = counts.isLoading || (!settled && !counts.isError) || (mode !== 'pipeline' && !searching && pages.isLoading)
  const failed = counts.isError ? counts : mode !== 'pipeline' && !searching && pages.isError ? pages : null

  return (
    <>
      <PageHeader
        title="Leads"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {/*
              * Minimal (owner, 10 Nov: "a lot of buttons... only the relevant
              * ones, yet all the things present"): the day's work, the form
              * and QR -- made to stand out -- and Add lead; Reports, Setup,
              * Import and Download one tap away under More.
              */}
            {/* The day's two lists, joined as one control. */}
            <div className="inline-flex h-9 items-stretch overflow-hidden rounded-md border border-border bg-card shadow-sm">
              <Link to="/follow-ups/queue" className="inline-flex items-center gap-1.5 px-3 text-sm font-medium hover:bg-muted">
                <PhoneCall className="size-4" aria-hidden /> Today's calls
              </Link>
              <span className="w-px bg-border" aria-hidden />
              <FollowUpsButton />
            </div>
            <Link
              to="/follow-ups/form"
              className="inline-flex h-9 items-center gap-2 rounded-md bg-tone-teal px-3 text-sm font-semibold text-white shadow-sm hover:opacity-90"
            >
              <span className="flex size-6 items-center justify-center rounded bg-white/20">
                <QrCode className="size-4" aria-hidden />
              </span>
              Enquiry form & QR
            </Link>
            <MoreLeadTools count={c?.all ?? 0} />
            <AddLeadDialog onAdded={(id) => setOpenLead(id)} />
          </div>
        }
      />

      {/*
        * One toolbar, in the order the questions get asked: how do I want to
        * see them, which ones, find one, narrow it.
        *
        * Sticky, because on a board that scrolls sideways and a list four
        * hundred rows long, the controls scrolling away means scrolling back up
        * to change anything. Not on a phone (phone check, 22 Nov): there it
        * wraps to four rows and held a third of the screen over the leads.
        *
        * The strip above it covers the scroll box's padding, where cards
        * scrolled under it used to peek out between it and the top bar.
        */}
      <LeadLimitLine />
      <ConnectFacebookCard on="leads" />
      {!isEmptyStudio && <LeadStrip stuckOn={stuckOnly} onStuck={setStuckOnly} />}
      <div className="-mx-1 mt-3 flex flex-wrap items-center gap-2 border-b border-border bg-background px-1 pb-3 pt-1 sm:sticky sm:top-0 sm:z-20 sm:before:absolute sm:before:inset-x-0 sm:before:bottom-full sm:before:h-3 sm:before:bg-background md:mt-4 md:before:h-4">
        <Segmented
          label="How to show these leads"
          value={mode}
          onChange={setMode}
          options={[
            { value: 'list', label: 'List', icon: List },
            { value: 'board', label: 'Board', icon: CalendarClock },
            { value: 'pipeline', label: 'Pipeline', icon: KanbanSquare },
          ]}
        />
        <ViewPicker
          leads={NO_LEADS}
          counts={viewSizes}
          now={now}
          value={current}
          onChange={setView}
          saved={saved}
          label={label}
          manage={{ me: session?.user_id ?? null, isOwner: !!session?.is_owner, current: toSavedQuery(query) }}
        />
        {/* Who nobody has rung yet, counted the moment a lead lands. */}
        {notContacted > 0 && !(current.kind === 'builtin' && current.key === 'uncontacted') && (
          <button
            type="button"
            onClick={() => setView({ kind: 'builtin', key: 'uncontacted' })}
            className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-tone-amber/60 bg-tone-amber-soft px-2.5 py-1 text-xs font-semibold text-tone-amber hover:border-tone-amber"
          >
            {notContacted} not contacted yet
          </button>
        )}
        {stuckOnly && (
          <button
            type="button"
            onClick={() => setStuckOnly(false)}
            className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-tone-rose/40 bg-tone-rose-soft px-2.5 py-1 text-xs font-semibold text-tone-rose hover:border-tone-rose"
          >
            Stuck leads <X className="size-3" aria-label="Show all" />
          </button>
        )}
        <span className="relative ml-auto w-full sm:w-64">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Search leads…"
            aria-label="Search leads"
            className="pl-8"
          />
        </span>
        <Button
          variant={showFilters ? 'default' : 'outline'}
          size="sm"
          shape="square"
          onClick={() => setShowFilters((v) => !v)}
          aria-expanded={showFilters}
        >
          <SlidersHorizontal /> Filter
          {extrasOn + facetsOn + (showArchived ? 1 : 0) > 0 && (
            <span className="ml-0.5 rounded-full bg-primary px-1.5 text-[0.65rem] font-semibold text-primary-foreground tabular-nums">
              {extrasOn + facetsOn + (showArchived ? 1 : 0)}
            </span>
          )}
        </Button>
      </div>

      {/* Filters stay hidden until Filter is pressed (the owner's rule); a
          filter already narrowing the list keeps its row in view, so a lead
          never seems to vanish for no reason. */}
      {!isEmptyStudio && (showFilters || facetsOn > 0) && (
        <div className="mt-3">
          <BoardFilters leads={unfaceted} value={facets} onChange={setFacets} />
        </div>
      )}

      {/* The Filter button used to open a second toolbar -- a banner, saved
          views, columns, seven chips, another search box and four more
          selects -- above leads that were already filtered by the row
          above. The owner found it tiring; this is all it holds now. */}
      {showFilters && (
        <MoreFilters
          value={extras}
          onChange={setExtras}
          showArchived={showArchived}
          onShowArchived={setShowArchived}
          onClearAll={() => {
            setFacets(NO_FACETS)
            setExtras(NO_EXTRAS)
            setShowArchived(false)
            setStuckOnly(false)
            setText('')
          }}
        />
      )}

      {/* Search deliberately ignores the chosen view and the archive, because
          "where did that person go" is the question being asked. Saying so
          matters: the result set is not the list the picker describes. */}
      {searching && (
        <p className="mt-2 text-sm text-muted-foreground">
          {found.isPending
            ? 'Searching every lead…'
            : `${rows.length === 200 ? 'First 200' : rows.length} of all your leads, archived included, matching “${debounced.trim()}”`}{' '}
          <button type="button" className="underline hover:no-underline" onClick={() => setText('')}>
            Back to {label}
          </button>
        </p>
      )}

      <div className="mt-4">
        {loadingFirst ? (
          <SkeletonList rows={5} columns={4} />
        ) : failed ? (
          <ErrorState error={failed.error} onRetry={() => void failed.refetch()} />
        ) : mode === 'pipeline' ? (
          <PipelineTab leads={rows} onOpen={setOpenLead} paged={searching ? undefined : { filters }} />
        ) : mode === 'board' ? (
          <FollowUpBoardTab leads={rows} now={now} onOpen={setOpenLead} />
        ) : (
          <InboxTab
            chrome={false}
            leads={rows}
            now={now}
            query={query}
            onQuery={setQuery}
            counts={chipCounts}
            onOpen={setOpenLead}
            showArchived={showArchived}
            onShowArchived={setShowArchived}
          />
        )}
        {mode !== 'pipeline' && !searching && !loadingFirst && (
          <ShowMoreLeads
            shown={paged.length}
            total={pagedTotal}
            hasMore={!!pages.hasNextPage}
            loading={pages.isFetchingNextPage}
            onMore={() => void pages.fetchNextPage()}
          />
        )}
      </div>

      {openLead && <LeadDrawerById key={openLead} id={openLead} card={selectedCard} onClose={closeLead} />}
    </>
  )
}

/** A short either/or as pills you can see: one is always chosen. */
function Pills<T extends string | number>({
  value,
  onChange,
  options,
  label,
}: {
  value: T | null
  onChange: (v: T | null) => void
  options: ReadonlyArray<{ value: T | null; label: string }>
  label: string
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1.5">
      {options.map((o) => {
        const on = o.value === value
        return (
          <button
            key={String(o.value)}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(o.value)}
            className={cn(
              'rounded-full border px-2.5 py-1 text-xs font-medium transition-colors',
              on ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card hover:border-primary/50',
            )}
          >
            {o.label}
          </button>
        )
      })}
    </div>
  )
}

/**
 * The filters behind the Filter button. Each is one short row: what it is,
 * then the choices. Nothing is on until picked.
 */
function MoreFilters({
  value,
  onChange,
  showArchived,
  onShowArchived,
  onClearAll,
}: {
  value: LeadExtras
  onChange: (x: LeadExtras) => void
  showArchived: boolean
  onShowArchived: (on: boolean) => void
  onClearAll: () => void
}) {
  const set = <K extends keyof LeadExtras>(k: K, v: LeadExtras[K]) => onChange({ ...value, [k]: v })
  const money = (v: string) => (v.trim() === '' ? null : Math.max(0, Number(v.replace(/[^\d]/g, '')) || 0))
  const row = 'grid items-center gap-2 sm:grid-cols-[8rem_1fr]'
  const name = 'text-xs font-semibold text-muted-foreground'
  return (
    <div className="mt-2 grid gap-3 rounded-lg border border-border bg-card p-3 text-sm lg:grid-cols-2">
      <div className={row}>
        <span className={name}>Next call</span>
        <Pills
          label="Next call"
          value={value.due}
          onChange={(v) => set('due', v)}
          options={[
            { value: null, label: 'Any' },
            { value: 'overdue', label: 'Overdue' },
            { value: 'today', label: 'Today' },
            { value: 'week', label: 'This week' },
            { value: 'none', label: 'Not set' },
          ]}
        />
      </div>
      <div className={row}>
        <span className={name}>Came in</span>
        <Pills
          label="Came in"
          value={value.addedDays}
          onChange={(v) => set('addedDays', v)}
          options={[
            { value: null, label: 'Any time' },
            { value: 1, label: 'Today' },
            { value: 7, label: 'Last 7 days' },
            { value: 30, label: 'Last 30 days' },
          ]}
        />
      </div>
      <div className={row}>
        <span className={name}>Event date</span>
        <div className="flex flex-wrap items-center gap-2">
          <DateField
            aria-label="Event from"
            placeholder="From"
            value={value.eventFrom ?? ''}
            onChange={(e) => set('eventFrom', e.target.value || null)}
            className="h-8 w-36"
          />
          <span className="text-xs text-muted-foreground">to</span>
          <DateField
            aria-label="Event to"
            placeholder="To"
            value={value.eventTo ?? ''}
            onChange={(e) => set('eventTo', e.target.value || null)}
            className="h-8 w-36"
          />
        </div>
      </div>
      <div className={row}>
        <span className={name}>Budget (₹)</span>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            inputMode="numeric"
            aria-label="Budget from"
            placeholder="From"
            value={value.budgetMin ?? ''}
            onChange={(e) => set('budgetMin', money(e.target.value))}
            className="h-8 w-28"
          />
          <span className="text-xs text-muted-foreground">to</span>
          <Input
            inputMode="numeric"
            aria-label="Budget to"
            placeholder="To"
            value={value.budgetMax ?? ''}
            onChange={(e) => set('budgetMax', money(e.target.value))}
            className="h-8 w-28"
          />
        </div>
      </div>
      <div className={row}>
        <span className={name}>Reached</span>
        <Pills
          label="Reached"
          value={value.contacted}
          onChange={(v) => set('contacted', v)}
          options={[
            { value: null, label: 'Any' },
            { value: 'never', label: 'Never contacted' },
            { value: 'yes', label: 'Contacted' },
          ]}
        />
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={value.hotOnly} onChange={(e) => set('hotOnly', e.target.checked)} />
          Hot only
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={showArchived} onChange={(e) => onShowArchived(e.target.checked)} />
          Show archived
        </label>
        <button type="button" className="ml-auto text-sm font-medium text-primary hover:underline" onClick={onClearAll}>
          Clear all filters
        </button>
      </div>
    </div>
  )
}

/**
 * The lead tools a studio opens now and then, under one "More": Reports,
 * Setup, Import leads (it once lived only on Setup, where the owner could not
 * find it) and Download leads (every lead as Excel or CSV -- the same server
 * file as Form & QR, /leads-export; it needs CRM Export).
 */
function MoreLeadTools({ count }: { count: number }) {
  const navigate = useNavigate()
  const access = useAccess()
  const canExport = access.hasModule('crm_export')
  const canCreate = access.hasAction('crm', 'create')
  const [open, setOpen] = useState<'import' | 'download' | null>(null)
  const items: RowMenuItem[] = [
    { label: 'Reports', icon: <BarChart3 className="size-4" />, onSelect: () => void navigate({ to: '/follow-ups/reports' }) },
    { label: 'Setup', icon: <Settings2 className="size-4" />, onSelect: () => void navigate({ to: '/follow-ups/setup' }) },
    ...(canCreate
      ? [{ label: 'Import leads', icon: <FileUp className="size-4" />, onSelect: () => setOpen('import'), divider: true }]
      : []),
    ...(canExport
      ? [{ label: 'Download leads', icon: <Download className="size-4" />, onSelect: () => setOpen('download'), divider: !canCreate }]
      : []),
  ]
  return (
    <>
      <RowMenu label="More lead tools" variant="outline" items={items}>
        <Ellipsis /> More
      </RowMenu>
      <Dialog open={open === 'import'} onOpenChange={(v) => setOpen(v ? 'import' : null)}>
        <DialogContent title="Import leads" description="Upload a CSV from Excel or Google Sheets. You see every row before anything is saved." className="sm:max-w-3xl">
          <CsvImport />
        </DialogContent>
      </Dialog>
      <Dialog open={open === 'download'} onOpenChange={(v) => setOpen(v ? 'download' : null)}>
        <DialogContent title="Download all your leads" description={`Every lead${count ? ` (${count} open now)` : ''}, won and lost too, with phone, email, event, source and stage.`}>
          <DownloadButtons query={{}} />
          <p className="text-sm text-muted-foreground">
            <strong>Google Sheets</strong> saves the file and opens a new sheet: there press <strong>File → Import → Upload</strong>.
          </p>
        </DialogContent>
      </Dialog>
    </>
  )
}

/**
 * The follow-up board, one tap from Leads, with how many of mine are late
 * (amber: the next thing to do).
 */
function FollowUpsButton() {
  const { session } = useAuth()
  // The board's Overdue column, in the board's scope, counted on the server
  // (the board itself is 1,000 follow-ups; this is one number).
  const late = useLateFollowUps(boardScopeFor(session?.role)).data?.late ?? 0
  return (
    <Link to="/follow-ups/board" className="inline-flex items-center gap-1.5 px-3 text-sm font-medium hover:bg-muted">
      <AlarmClock className="size-4" aria-hidden /> Follow-ups
      {late > 0 && (
        <span className="rounded-full bg-tone-amber px-1.5 text-[0.7rem] font-bold text-card tabular-nums">{late} late</span>
      )}
    </Link>
  )
}


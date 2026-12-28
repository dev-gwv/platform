import { useEffect, useMemo, useState } from 'react'
import { Award, Check, ChevronRight, Download, FileUp, Link2, ListFilter, Plus, QrCode, RefreshCw, Search, X } from 'lucide-react'
import { toast } from 'sonner'
import type { StBatch, StMember } from '@ipc/contracts'
import { useUrlParam } from '@/shared/hooks/use-url-param'
import { Button } from '@/shared/ui/button'
import { Dialog, DialogContent, DialogFooter } from '@/shared/ui/dialog'
import { Input } from '@/shared/ui/input'
import { IconTile } from '@/shared/ui/icon-tile'
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui/popover'
import { RowMenu } from '@/shared/ui/row-menu'
import { Segmented } from '@/shared/ui/segmented'
import { ErrorState } from '@/shared/ui/states'
import { SkeletonCards } from '@/shared/ui/skeleton'
import { downloadCsv, toCsv } from '@/shared/ui/csv'
import { TONE_BG, TONE_CHIP, type ToneName } from '@/shared/ui/tones'
import { cn } from '@/shared/ui/cn'
import { afterWrite, useOverview } from '../api'
import { fetchCertificateDocs, useEditStudent, useIssueReady, useStudents, useSyncSheet } from '../api-graduation'
import { certificatesPdf, saveFile } from '../certificate/render'
import { istDay } from '../format'
import { copyText, JoinQr, sayError, useGoTo } from './settings/kit'
import { ImportDialog, StudentDialog } from './StudentDialogs'
import { StudentDrawer } from './StudentDrawer'
import {
  barPct,
  barWords,
  exportName,
  exportTable,
  filterStudents,
  givenWords,
  initials,
  joinLink,
  openAfterRemove,
  readShow,
  readyWords,
  SHOW_ALL,
  showCounts,
  showOn,
  sortStudents,
  stageChip,
  STAGE_FILTERS,
  writeShow,
  type ReadyWords,
  type SortBy,
  type StageFilter,
} from './students-logic'

const FILTER: Record<StageFilter, { label: string; tone: ToneName }> = {
  graduated: { label: 'Graduated', tone: 'green' },
  ready: { label: 'Ready', tone: 'amber' },
  close: { label: 'Close', tone: 'blue' },
  behind: { label: 'Behind', tone: 'rose' },
}

/**
 * The batch's students and how far each is from graduating (0344): one row a
 * student, a drawer for everything about one, and the certificates given
 * from here. The filter lives in the address (`?show=`), so This week can
 * link straight to "Ready".
 */
export function StudentsTab({ batch }: { batch: StBatch }) {
  const q = useStudents(batch.id)
  const ov = useOverview(batch.id)
  const overview = ov.data
  const sync = useSyncSheet()
  const go = useGoTo()
  const [showParam, setShowParam] = useUrlParam('show')
  const show = readShow(showParam)
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState<SortBy>('name')
  const [filterOpen, setFilterOpen] = useState(false)
  const [openId, setOpenId] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [importing, setImporting] = useState(false)
  const [giving, setGiving] = useState(false)
  const [qr, setQr] = useState(false)
  const [removedOpen, setRemovedOpen] = useState(false)
  const [pdf, setPdf] = useState<{ done: number; of: number } | null>(null)

  // Until the server knows graduation, nothing here speaks of it (it is updated after the website).
  const fresh = !!overview && overview.graduation.rule !== ''
  const work = batch.settings.graduation.work
  const all = useMemo(() => q.data ?? [], [q.data])
  const students = useMemo(() => all.filter((m) => !m.removed_at), [all])
  const removed = useMemo(() => all.filter((m) => m.removed_at), [all])
  const rows = useMemo(() => sortStudents(filterStudents(students, fresh ? show : { ...show, stage: null }, search), sort), [students, show, search, sort, fresh])
  const counts = useMemo(() => showCounts(students), [students])
  const ready = fresh ? readyWords(students) : null
  const open = students.find((m) => m.id === openId) ?? null
  const link = joinLink(window.location.origin, batch.join_code)
  const hasSheet = !!batch.paid_sheet_url && !!batch.paid_sheet_map
  const filtering = showOn(show) > 0
  const setShow = (next: typeof show) => setShowParam(writeShow(next))

  // A dialog or drawer whose subject has gone (certificates given, the student removed, here or by someone
  // else) is shut for good: left "open", it would come up by itself the next time anyone is ready or brought back.
  const nobodyReady = !ready
  const openGone = !!openId && !!q.data && !open
  useEffect(() => {
    if (nobodyReady) setGiving(false)
    if (openGone) setOpenId(null)
  }, [nobodyReady, openGone])

  // The overview says whether the server knows graduation yet: wait for it, so rows do not change shape under the eye.
  if (q.isPending || ov.isPending) return <SkeletonCards count={4} />
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />

  const syncNow = () =>
    sync.mutate(batch.id, {
      onSuccess: (r) => (r.ok ? toast.success(r.message) : toast.error(r.message)),
      onError: (e) => toast.error(sayError(e, 'The sheet could not be read.')),
    })
  const copyJoin = () => void copyText(link, 'Join link copied. Send it to your students.')

  async function downloadAll() {
    if (pdf) return
    setPdf({ done: 0, of: 0 })
    try {
      const docs = await fetchCertificateDocs(batch.id)
      if (!docs.length) {
        toast.info('No certificates to download yet.')
        return
      }
      setPdf({ done: 0, of: docs.length })
      saveFile(await certificatesPdf(docs, `${batch.name} certificates`, (done) => setPdf({ done, of: docs.length })))
    } catch (e) {
      toast.error(sayError(e, 'Could not make the certificates. Check your internet and try again.'))
    } finally {
      setPdf(null)
    }
  }

  function exportList() {
    const t = exportTable(rows, work, window.location.origin)
    downloadCsv(exportName(batch.name, show), toCsv(t.headers, t.rows))
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[200px] flex-1 basis-full lg:basis-0">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Find a student by name or number" aria-label="Find a student" className="pl-9" />
        </div>
        <Button variant="outline" aria-expanded={filterOpen || filtering} onClick={() => setFilterOpen((o) => !o || filtering)}>
          <ListFilter aria-hidden /> Filter
          {filtering && <span className="rounded-full bg-primary px-1.5 text-xs font-semibold text-primary-foreground">{showOn(show)}</span>}
        </Button>
        <Segmented
          label="Sort the students"
          value={sort}
          onChange={setSort}
          options={[
            { value: 'name', label: 'By name' },
            { value: 'points', label: 'By points' },
          ]}
        />
        {/* What changes the list: one row with the rest on a laptop, its own row on a phone. */}
        <div className="flex basis-full items-center justify-end gap-2 sm:basis-auto sm:flex-1 lg:flex-none">
          {fresh && (
            <Popover>
              <PopoverTrigger asChild>
                <Button variant="outline" className="hidden sm:inline-flex" onClick={copyJoin}>
                  <Link2 aria-hidden /> Copy join link
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-64">
                <JoinQr link={link} title={`${batch.program_name} · ${batch.name}`} />
                <p className="mt-2 break-all text-center text-xs text-muted-foreground">{link}</p>
              </PopoverContent>
            </Popover>
          )}
          {hasSheet && (
            <Button variant="outline" className="hidden sm:inline-flex" disabled={sync.isPending} onClick={syncNow}>
              <RefreshCw className={cn(sync.isPending && 'animate-spin')} aria-hidden /> Sync now
            </Button>
          )}
          <Button variant="outline" className="hidden sm:inline-flex" onClick={() => setImporting(true)}>
            <FileUp aria-hidden /> Import list
          </Button>
          <Button variant="outline" className="hidden sm:inline-flex" disabled={!rows.length} onClick={exportList}>
            <Download aria-hidden /> Export list
          </Button>
          <Button className="flex-1 sm:flex-none" onClick={() => setAdding(true)}>
            <Plus aria-hidden /> Add student
          </Button>
          <RowMenu
            label="More for the student list"
            variant="outline"
            className="h-9 sm:hidden"
            items={[
              ...(fresh ? [{ label: 'Copy join link', icon: <Link2 aria-hidden />, onSelect: copyJoin }, { label: 'Show the join QR', icon: <QrCode aria-hidden />, onSelect: () => setQr(true) }] : []),
              { label: 'Import list', icon: <FileUp aria-hidden />, onSelect: () => setImporting(true) },
              { label: 'Export list', icon: <Download aria-hidden />, onSelect: exportList },
              ...(hasSheet ? [{ label: 'Sync now', icon: <RefreshCw aria-hidden />, onSelect: syncNow }] : []),
            ]}
          >
            More
          </RowMenu>
        </div>
      </div>

      {(filterOpen || filtering) && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card p-2.5">
          {fresh &&
            STAGE_FILTERS.map((k) => (
              <FilterChip key={k} label={FILTER[k].label} tone={FILTER[k].tone} count={counts[k]} on={show.stage === k} onClick={() => setShow({ ...show, stage: show.stage === k ? null : k })} />
            ))}
          <FilterChip label="Not paid" tone="slate" count={counts.unpaid} on={show.unpaid} onClick={() => setShow({ ...show, unpaid: !show.unpaid })} />
          {/* Offered only when someone did: most batches have nobody who joined by themselves. */}
          {(counts.self > 0 || show.self) && (
            <FilterChip label="Joined themselves" tone="violet" count={counts.self} on={show.self} onClick={() => setShow({ ...show, self: !show.self })} />
          )}
          {filtering && (
            <button type="button" onClick={() => setShow(SHOW_ALL)} className="inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-sm text-muted-foreground hover:text-foreground">
              <X className="size-3.5" aria-hidden /> Clear
            </button>
          )}
          <span className="flex-1" />
          {fresh && show.stage === 'graduated' && counts.graduated > 0 && (
            <Button size="sm" variant="outline" disabled={!!pdf} onClick={() => void downloadAll()}>
              <Download aria-hidden /> {pdf ? (pdf.of ? `Drawing ${Math.min(pdf.done + 1, pdf.of)} of ${pdf.of}…` : 'Getting them…') : 'Download all certificates'}
            </Button>
          )}
        </div>
      )}

      {ready && (
        <ReadyBanner
          words={ready}
          designSaved={batch.certificate_saved}
          onGive={() => setGiving(true)}
          onDesign={() => go({ tab: 'settings', section: 'certificate' })}
          onName={() => setOpenId(ready.unnamedId)}
        />
      )}

      {rows.length > 0 ? (
        <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
          {rows.map((m) => (
            <li key={m.id}>
              <StudentRow m={m} work={work} fresh={fresh} byPoints={sort === 'points'} onOpen={() => setOpenId(m.id)} />
            </li>
          ))}
        </ul>
      ) : (
        <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-border bg-card px-4 py-12 text-center">
          <p className="font-medium">{students.length ? 'Nobody matches.' : 'No students yet.'}</p>
          {students.length ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setSearch('')
                setShow(SHOW_ALL)
              }}
            >
              Show everyone
            </Button>
          ) : (
            <p className="max-w-sm text-sm text-muted-foreground">Add one, import a list, or send the join link to your students.</p>
          )}
        </div>
      )}

      <p className="flex flex-wrap items-center gap-x-1.5 text-sm text-muted-foreground">
        <span>
          {rows.length === students.length ? `${students.length} student${students.length === 1 ? '' : 's'}` : `${rows.length} of ${students.length} students`}
        </span>
        {removed.length > 0 && (
          <>
            <span aria-hidden>·</span>
            <span>{removed.length} removed</span>
            <span aria-hidden>·</span>
            <button type="button" aria-expanded={removedOpen} onClick={() => setRemovedOpen((o) => !o)} className="font-medium text-foreground underline underline-offset-4">
              {removedOpen ? 'Hide' : 'Show'}
            </button>
          </>
        )}
      </p>
      {removedOpen && removed.length > 0 && <Removed rows={removed} />}

      <StudentDrawer
        member={open}
        batch={batch}
        overview={overview ?? null}
        fresh={fresh}
        of={students.length}
        onClose={() => setOpenId(null)}
        onRemoved={(id) => setOpenId((now) => openAfterRemove(now, id))}
      />
      <StudentDialog open={adding} member={null} batchId={batch.id} onClose={() => setAdding(false)} />
      <ImportDialog open={importing} batchId={batch.id} onClose={() => setImporting(false)} />
      {ready && ready.count > 0 && <GiveDialog open={giving} words={ready} batch={batch} onClose={() => setGiving(false)} />}
      <Dialog open={qr} onOpenChange={setQr}>
        <DialogContent title="Join QR" className="max-w-xs">
          <JoinQr link={link} title={`${batch.program_name} · ${batch.name}`} />
          <p className="mt-2 break-all text-center text-xs text-muted-foreground">{link}</p>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function FilterChip({ label, tone, count, on, onClick }: { label: string; tone: ToneName; count: number; on: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        'inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-sm font-medium transition-colors',
        on ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card hover:bg-accent',
      )}
    >
      {on ? <Check className="size-3.5" aria-hidden /> : <span className={cn('size-2 rounded-full', TONE_BG[tone])} aria-hidden />}
      {label}
      <span className={cn('tabular-nums', on ? 'text-primary-foreground/80' : 'text-muted-foreground')}>{count}</span>
    </button>
  )
}

/** The one amber thing on the tab: students who finished and wait for their certificate. */
function ReadyBanner({ words, designSaved, onGive, onDesign, onName }: { words: ReadyWords; designSaved: boolean; onGive: () => void; onDesign: () => void; onName: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-tone-amber/40 bg-tone-amber-soft px-4 py-3">
      <IconTile icon={Award} tone="amber" />
      <p className="min-w-0 flex-1 basis-48 text-sm">
        <span className="font-semibold">{words.sentence}</span>{' '}
        <span className="text-muted-foreground">{designSaved ? [words.detail, words.noName].filter(Boolean).join(' ') : 'Look at the certificate once, then give them.'}</span>
      </p>
      {!designSaved ? (
        <Button onClick={onDesign}>Open the certificate</Button>
      ) : words.count > 0 ? (
        <Button onClick={onGive}>{words.count === 1 ? 'Give the certificate' : 'Give their certificates'}</Button>
      ) : (
        // Everyone who finished still has no name: nothing can be given in one go, so the button opens the first of them.
        <Button onClick={onName}>Type the name</Button>
      )}
    </div>
  )
}

function StudentRow({ m, work, fresh, byPoints, onOpen }: { m: StMember; work: 'sent' | 'passed'; fresh: boolean; byPoints: boolean; onOpen: () => void }) {
  const chip = stageChip(m)
  const full = m.work_needed > 0 && m.work_done >= m.work_needed
  return (
    <button
      type="button"
      onClick={onOpen}
      className="grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 px-4 py-3 text-left transition-colors hover:bg-accent/50 focus-visible:bg-accent/50 focus-visible:outline-none sm:grid-cols-[auto_minmax(0,1fr)_13rem_9.5rem_auto]"
    >
      <span className="row-span-2 flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold tabular-nums text-muted-foreground sm:row-span-1" aria-hidden>
        {byPoints ? m.rank : initials(m.name)}
      </span>
      <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <span className="truncate font-semibold">{m.name}</span>
        {m.source === 'self' && <span className={cn('rounded-full border px-2 py-0.5 text-[11px] font-medium', TONE_CHIP.violet)}>Joined themselves</span>}
        {!m.paid && <span className={cn('rounded-full border px-2 py-0.5 text-[11px] font-medium', TONE_CHIP.slate)}>Not paid</span>}
        {byPoints && <span className="text-xs tabular-nums text-muted-foreground">{m.points.toLocaleString('en-IN')} points</span>}
      </span>
      {fresh ? (
        <>
          <span className="col-span-2 col-start-2 row-start-2 flex items-center gap-2 sm:col-span-1 sm:col-start-3 sm:row-start-1">
            <span className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-muted" aria-hidden>
              <span className={cn('block h-full rounded-full', full ? 'bg-tone-green' : 'bg-tone-blue')} style={{ width: `${barPct(m)}%` }} />
            </span>
            <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{barWords(m, work)}</span>
          </span>
          <span className="col-start-3 row-start-1 flex justify-end sm:col-start-4">
            <span className={cn('inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-medium', TONE_CHIP[chip.tone])}>
              {m.stage === 'graduated' && <Check className="size-3" aria-hidden />}
              {chip.label}
            </span>
          </span>
        </>
      ) : (
        <span className="col-start-3 row-start-1 text-sm tabular-nums text-muted-foreground sm:col-start-4 sm:text-right">{m.success_pct}% success</span>
      )}
      <ChevronRight className="hidden size-4 text-muted-foreground sm:col-start-5 sm:block" aria-hidden />
    </button>
  )
}

/** Removed students stay removed until someone brings them back: the sheet, a paste and Pabbly leave them alone. */
function Removed({ rows }: { rows: StMember[] }) {
  const edit = useEditStudent()
  return (
    <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
      {rows.map((m) => (
        <li key={m.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5">
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium">{m.name}</span>
            <span className="block text-xs text-muted-foreground">
              {[m.phone, m.removed_at ? `removed ${istDay(m.removed_at)}` : null].filter(Boolean).join(' · ')}
            </span>
          </span>
          <Button
            size="sm"
            variant="outline"
            disabled={edit.isPending}
            onClick={() =>
              // Bringing back the last one takes this list away before the write is done.
              afterWrite(
                edit.mutateAsync({ id: m.id, archived: false }),
                () => toast.success(`${m.name} is back in the batch.`),
                (e) => toast.error(sayError(e, 'We could not bring them back.')),
              )
            }
          >
            Bring back
          </Button>
        </li>
      ))}
    </ul>
  )
}

function GiveDialog({ open, words, batch, onClose }: { open: boolean; words: ReadyWords; batch: StBatch; onClose: () => void }) {
  const give = useIssueReady()
  // Once they are given nobody is "ready" and this dialog is gone before the write is done: the answer is taken from the promise.
  const run = (include_unpaid: boolean) =>
    afterWrite(
      give.mutateAsync({ batchId: batch.id, include_unpaid }),
      (r) => {
        toast.success(givenWords(r.given))
        onClose()
      },
      (e) => toast.error(sayError(e, 'We could not give the certificates.')),
    )
  // The batch's own rule picks the bold button: only the paid when it asks for the paid list.
  const paidFirst = batch.settings.graduation.paid_only
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={words.title} description={[words.detail, words.noName, 'A certificate stays theirs unless you take it back.'].filter(Boolean).join(' ')}>
        <DialogFooter className="mt-2 flex-wrap">
          <Button variant="outline" className="mr-auto" onClick={onClose}>
            Cancel
          </Button>
          {words.onlyPaid && (
            <Button variant={paidFirst ? 'default' : 'outline'} disabled={give.isPending} onClick={() => run(false)}>
              {words.onlyPaid}
            </Button>
          )}
          <Button variant={words.onlyPaid && paidFirst ? 'outline' : 'default'} disabled={give.isPending} onClick={() => run(true)}>
            {words.all}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

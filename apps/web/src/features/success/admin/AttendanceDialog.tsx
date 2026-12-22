import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, Hand, RefreshCw, Search, Undo2, Upload } from 'lucide-react'
import { toast } from 'sonner'
import type { StBatch } from '@ipc/contracts'
import { ApiError } from '@/shared/api/client'
import { Avatar } from '@/shared/ui/avatar'
import { Button } from '@/shared/ui/button'
import { useConfirm } from '@/shared/ui/confirm'
import { Dialog, DialogContent, DialogFooter } from '@/shared/ui/dialog'
import { Input, Select } from '@/shared/ui/input'
import { QuickSelect } from '@/shared/ui/quick-select'
import { Skeleton } from '@/shared/ui/skeleton'
import { ErrorState } from '@/shared/ui/states'
import { cn } from '@/shared/ui/cn'
import {
  useAttendance,
  useAttendanceCsv,
  useCloseAttendance,
  useIgnoreUndo,
  useLinkAttendance,
  useMarkAttendance,
  useOverview,
} from '../api'
import { istTime, istWhen, minutesText, plural } from '../format'
import {
  canUploadEarly,
  closeOffer,
  ignoredItems,
  isUnsaved,
  likeliest,
  linkedWords,
  markOf,
  previewWords,
  readAsk,
  savedWords,
  studentLines,
  summaryWords,
  unmatchedRows,
  type IgnoredItem,
  type Mark,
  type PartLine,
  type Row,
  type StudentLine,
} from './attendance'
import { Pill } from './parts'
import { liveClock, zoomReads } from './week'
import { useZoomRead } from './zoom-read'

const ZONES = [
  { label: 'India time', offset: 330 },
  { label: 'UTC / GMT', offset: 0 },
  { label: 'UK summer time', offset: 60 },
  { label: 'Dubai time', offset: 240 },
  { label: 'Singapore time', offset: 480 },
  { label: 'US Eastern time', offset: -300 },
  { label: 'US Pacific time', offset: -480 },
]

const MARKS: { mark: Mark; label: string }[] = [
  { mark: 'present', label: 'Came' },
  { mark: 'left', label: 'Left early' },
  { mark: 'absent', label: 'Absent' },
]

const UNLINK = '__unlink__'

const say = (e: unknown, fallback: string) => toast.error(e instanceof ApiError ? e.message : fallback)

export interface ZoomFile {
  name: string
  text: string
}

/** Read a Zoom participants file the admin picked; null (with a word why) when it cannot be one. */
export async function readZoomFile(f: File | undefined): Promise<ZoomFile | null> {
  if (!f) return null
  if (f.size > 3_000_000) {
    toast.error('That file is too big. Export just this meeting’s participants.')
    return null
  }
  return { name: f.name, text: await f.text() }
}

/**
 * A mission's attendance (0324, rebuilt in 0344). Three ways in -- Zoom, the
 * Zoom file, by hand -- then every student of the batch in one line each, the
 * Zoom names nobody could match on top ("Who is this?"), and the names marked
 * "not a student" folded away with an Undo.
 */
export function AttendanceDialog({
  batch,
  missionId,
  initialFile = null,
  onClose,
}: {
  batch: StBatch
  missionId: string | null
  /** A Zoom file picked before the dialog opened: it opens on its preview. */
  initialFile?: ZoomFile | null
  onClose: () => void
}) {
  const open = !!missionId
  const q = useAttendance(missionId)
  const o = useOverview(batch.id).data
  const confirm = useConfirm()
  // Links and marks are made quickly, one after another: every one that fails is said, not only the last one pressed.
  // A link the server refuses ("Someone else changed this row just now…") is said in its words, and the class read again.
  const link = useLinkAttendance(missionId, (e) => say(e, 'We could not save that change.'))
  const mark = useMarkAttendance(missionId, (e) => say(e, 'We could not save that mark.'))
  const close = useCloseAttendance(missionId)
  const zoom = useZoomRead()
  const undo = useIgnoreUndo()
  const csv = useAttendanceCsv()
  const picker = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<ZoomFile | null>(null)
  const [offset, setOffset] = useState(330)
  const [zones, setZones] = useState(false)
  const [search, setSearch] = useState('')
  const [hand, setHand] = useState(false)
  const [openRow, setOpenRow] = useState<string | null>(null)
  const [showIgnored, setShowIgnored] = useState(false)
  const [startedWith, setStartedWith] = useState(0)

  const view = q.data
  const mission = view?.mission ?? o?.missions.find((m) => m.id === missionId) ?? null
  const preview = csv.data && !csv.data.saved && file ? csv.data : null
  const toLink = useMemo(() => (view ? unmatchedRows(view.rows) : []), [view])
  const lines = useMemo(() => (view && mission ? studentLines(view, mission) : []), [view, mission])
  const ignored = useMemo(() => (view ? ignoredItems(view) : []), [view])

  function readFile(next: ZoomFile, off = offset, save = false) {
    if (!missionId) return
    csv.mutate(
      { missionId, csv: next.text, offset_min: off, save },
      {
        onSuccess: (r) => {
          if (!r.saved) return
          toast.success(savedWords(r.rows, r.stored?.rows))
          setFile(null)
          setStartedWith(0)
        },
      },
    )
  }

  // Each opening starts clean; a file picked on the way in goes straight to its preview.
  useEffect(() => {
    setSearch('')
    setHand(false)
    setOpenRow(null)
    setShowIgnored(false)
    setZones(false)
    setStartedWith(0)
    csv.reset()
    setFile(open ? initialFile : null)
    if (open && initialFile) readFile(initialFile, 330)
    // Only when the dialog opens on a mission; nothing else may restart it.
  }, [missionId])

  // "5 of 8 linked": counted from the most names there were to link while this is open.
  useEffect(() => {
    setStartedWith((n) => Math.max(n, toLink.length))
  }, [toLink.length])

  async function pick(f: File | undefined) {
    const next = await readZoomFile(f)
    if (picker.current) picker.current.value = ''
    if (!next) return
    setFile(next)
    readFile(next)
  }

  /** Before a file is saved or Zoom is read: ask when it replaces something, or will change nobody. */
  async function sure(how: 'file' | 'zoom'): Promise<boolean> {
    const ask = view && mission ? readAsk(view, mission, how) : null
    return !ask || confirm(ask)
  }

  async function save() {
    if (!file || !(await sure('file'))) return
    readFile(file, offset, true)
  }

  async function fromZoom() {
    if (!mission || !(await sure('zoom'))) return
    zoom.read(mission)
  }

  function setMark(l: StudentLine, m: Mark | 'clear') {
    mark.mutate({ member_id: l.id, name: l.name, mark: m })
    if (!hand) setOpenRow(null)
  }

  /** `part`: on a row joined from several Zoom names, the one name meant (its place, and the name shown there); the rest of the row stays. */
  function linkTo(r: Row, to: { id: string; name: string } | null, how?: { ignore?: boolean; remember?: boolean; part?: PartLine }) {
    link.mutate({
      id: r.key,
      member_id: to?.id ?? null,
      member_name: to?.name,
      ignore: how?.ignore ?? false,
      remember: how?.remember ?? true,
      part: how?.part?.index,
      part_name: how?.part?.name,
    })
  }

  function undoIgnored(item: IgnoredItem) {
    if (item.row) link.mutate({ id: item.row.key, member_id: null, ignore: false })
    if (item.remembered) undo.mutate({ batchId: batch.id, name: item.remembered }, { onError: (e: unknown) => say(e, 'We could not undo that.') })
  }

  async function everyoneElse(rest: number) {
    const yes = await confirm({
      title: rest > 0 ? `Mark the other ${plural(rest, 'student')} as did not come?` : `Finish Mission ${mission?.number ?? ''}’s attendance?`,
      description: `${rest > 0 ? `This finishes Mission ${mission?.number ?? ''}’s attendance. ` : 'Everyone is marked. '}You can still change anyone afterwards.`,
      confirmLabel: 'Yes, finish it',
    })
    if (!yes) return
    close.mutate(undefined, {
      onSuccess: () => toast.success('Attendance finished.'),
      onError: (e) => say(e, 'We could not finish the attendance.'),
    })
  }

  const started = mission ? liveClock(mission, Date.now()).started : false
  // Held earlier than planned that day: the file can come in now, and the mission moves to when it ran.
  const early = !!mission && !started && canUploadEarly(mission, Date.now())
  const zoomOn = !!o && !!mission && zoomReads(o, mission)
  const rest = view && mission ? closeOffer(view, mission) : null
  const needle = search.trim().toLowerCase()
  const shown = needle ? lines.filter((l) => l.name.toLowerCase().includes(needle)) : lines
  // The picker offers the students who are not in yet first: an unmatched name is most likely one of them.
  const pickList = [...lines.filter((l) => !l.row), ...lines.filter((l) => l.row)].map((l) => ({ value: l.id, label: l.name, hint: l.row ? 'in already' : undefined }))
  const zone = ZONES.find((z) => z.offset === offset) ?? ZONES[0]!
  const fileError = csv.isError ? (csv.error instanceof ApiError ? csv.error.message : 'We could not read that file.') : null
  // Before its planned time a class can only be saved as one that already ran, at another time: never one still to come.
  const tooSoon = !!preview && !started && !preview.moved

  // How to export the file, and whose clock its times are on.
  const zoneLine = (
    <>
      <p className="text-xs text-muted-foreground">
        In Zoom: Reports › Usage › this meeting › Participants › Export, with Show unique users unticked. Times are {zone.label} ·{' '}
        <button
          type="button"
          aria-expanded={zones}
          className="rounded-full border border-border bg-card px-2 py-0.5 font-medium text-foreground hover:bg-accent"
          onClick={() => setZones(!zones)}
        >
          Change
        </button>
      </p>
      {zones && (
        <Select
          value={String(offset)}
          aria-label="The time zone of the Zoom account"
          className="h-9 w-56"
          onChange={(e) => {
            const v = Number(e.target.value)
            setOffset(v)
            if (file) readFile(file, v)
          }}
        >
          {ZONES.map((z) => (
            <option key={z.offset} value={z.offset}>
              {z.label}
            </option>
          ))}
        </Select>
      )}
    </>
  )

  return (
    <Dialog open={open} onOpenChange={(x) => !x && onClose()}>
      <DialogContent
        title={mission ? `Mission ${mission.number} · attendance` : 'Attendance'}
        description={view && mission ? `${summaryWords(view, mission)}${view.session_minutes ? ` · the class ran ${minutesText(view.session_minutes)}` : ''}` : undefined}
        // The list scrolls inside; the title and the buttons at the foot stay where they are.
        className="flex max-w-2xl flex-col overflow-hidden pb-0"
      >
        <div className="-mx-4 min-h-0 flex-1 overflow-y-auto px-4 pb-1">
        <input ref={picker} type="file" accept=".csv,text/csv" className="sr-only" aria-label="Zoom participants file" onChange={(e) => void pick(e.target.files?.[0])} />
        {!started && mission ? (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-border bg-muted px-3 py-2">
              <p className="min-w-0 flex-1 basis-56 text-sm text-muted-foreground">
                {mission.live_at ? `Attendance comes in after the live class on ${istWhen(mission.live_at)}.` : 'This mission has no date yet.'}
              </p>
              {early && !file && (
                <Button variant="outline" size="sm" className="bg-card" onClick={() => picker.current?.click()}>
                  <Upload aria-hidden /> Held earlier? Upload the Zoom file
                </Button>
              )}
            </div>
            {file && zoneLine}
          </div>
        ) : (
          <div className="space-y-2">
            <div className="flex flex-wrap gap-2">
              {zoomOn && (
                <Button variant="outline" disabled={zoom.busy} onClick={() => void fromZoom()}>
                  <RefreshCw className={cn(zoom.busy && 'animate-spin')} aria-hidden /> Get from Zoom
                </Button>
              )}
              <Button variant="outline" onClick={() => picker.current?.click()}>
                <Upload aria-hidden /> Upload Zoom file
              </Button>
              <Button variant={hand ? 'default' : 'outline'} aria-pressed={hand} onClick={() => setHand(!hand)}>
                <Hand aria-hidden /> {hand ? 'Done marking' : 'Mark by hand'}
              </Button>
            </div>
            {zoneLine}
          </div>
        )}

        {file && (
          <section className="mt-3 rounded-xl border border-tone-amber/50 bg-tone-amber-soft/50 p-3" aria-label="The Zoom file, before it is saved">
            {csv.isPending && !preview ? (
              <p className="text-sm text-muted-foreground">Reading {file.name}…</p>
            ) : fileError ? (
              <p className="text-sm font-medium text-tone-rose" role="alert">
                {fileError}
              </p>
            ) : preview ? (
              <>
                <p className="text-sm font-medium">{previewWords(preview)}</p>
                {preview.moved && <p className="mt-1 text-sm text-tone-amber">{preview.moved.note}</p>}
                {tooSoon && <p className="mt-1 text-sm text-tone-amber">By these times the class has not started yet. Check the time zone, or save it after the class.</p>}
              </>
            ) : null}
            <div className="mt-2 flex flex-wrap gap-2">
              {preview && (
                <Button disabled={csv.isPending || tooSoon} onClick={() => void save()} className="bg-tone-amber text-white hover:bg-tone-amber/90">
                  {preview.moved && mission ? `Save it and move Mission ${mission.number} to ${istTime(preview.moved.live_at)}` : 'Save attendance'}
                </Button>
              )}
              <Button
                variant="outline"
                onClick={() => {
                  setFile(null)
                  csv.reset()
                }}
              >
                {preview ? 'Do not save' : 'Close this file'}
              </Button>
            </div>
          </section>
        )}

        {!started && mission ? null : q.isPending && open ? (
          <div className="mt-4 space-y-2" role="status" aria-label="Loading">
            <Skeleton className="h-10" />
            <Skeleton className="h-10" />
            <Skeleton className="h-10" />
          </div>
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => void q.refetch()} />
        ) : view && !preview && started ? (
          <>
            {toLink.length > 0 && (
              <section className="mt-4 rounded-xl border border-tone-amber/50 bg-tone-amber-soft/40 p-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-semibold">Who is this?</h3>
                  <Pill tone="amber">{linkedWords(startedWith, toLink.length)}</Pill>
                </div>
                <ul className="mt-2 divide-y divide-tone-amber/20">
                  {toLink.map((r) => {
                    const guess = likeliest(r.zoom_name, lines)
                    // A name taken off a joined row a moment ago: shown at once, but it has no row of its own to link until the class is read again.
                    const saving = isUnsaved(r)
                    return (
                      <li key={r.key} className="py-2.5">
                        <p className="font-medium">
                          {r.zoom_name || 'No name'}
                          <span className="ml-2 text-sm font-normal text-muted-foreground">
                            {r.zoom_email ? `${r.zoom_email} · ` : ''}
                            {r.joined_at && r.left_at ? `${istTime(r.joined_at)}–${istTime(r.left_at)} · ` : ''}
                            {minutesText(r.minutes)}
                          </span>
                          {saving && (
                            <span className="ml-2 align-middle" role="status">
                              <Pill>Saving…</Pill>
                            </span>
                          )}
                        </p>
                        <div className="mt-1.5 flex flex-wrap gap-2">
                          {guess && (
                            <Button size="sm" disabled={saving} onClick={() => linkTo(r, guess)}>
                              {guess.name}?
                            </Button>
                          )}
                          <QuickSelect
                            value={null}
                            disabled={saving}
                            onChange={(v) => {
                              const to = lines.find((l) => l.id === v)
                              if (to) linkTo(r, to)
                            }}
                            options={pickList}
                            placeholder={guess ? 'Someone else' : 'Pick the student'}
                            aria-label={`The student who joined as ${r.zoom_name}`}
                            className="h-8 border-solid border-border bg-card px-3.5 text-sm text-foreground"
                          />
                          <Button size="sm" variant="outline" disabled={saving} onClick={() => linkTo(r, null, { ignore: true, remember: true })}>
                            Not a student
                          </Button>
                          <Button size="sm" variant="outline" disabled={saving} onClick={() => linkTo(r, null, { ignore: true, remember: false })}>
                            Don’t know
                          </Button>
                        </div>
                      </li>
                    )
                  })}
                </ul>
              </section>
            )}

            {ignored.length > 0 && (
              <div className="mt-3 text-sm">
                <button
                  type="button"
                  aria-expanded={showIgnored}
                  onClick={() => setShowIgnored(!showIgnored)}
                  className="inline-flex items-center gap-1 rounded-full border border-border bg-muted px-3 py-1 text-muted-foreground hover:text-foreground"
                >
                  {ignored.length} marked not a student · {showIgnored ? 'Hide' : 'Show'}
                  <ChevronDown className={cn('size-3.5 transition-transform', showIgnored && 'rotate-180')} aria-hidden />
                </button>
                {showIgnored && (
                  <ul className="mt-2 divide-y divide-border rounded-xl border border-border">
                    {ignored.map((x) => (
                      <li key={x.key} className="flex items-center justify-between gap-3 px-3 py-2">
                        <span className="min-w-0 truncate">{x.name}</span>
                        <Button size="sm" variant="outline" disabled={link.isPending || undo.isPending} onClick={() => undoIgnored(x)}>
                          <Undo2 aria-hidden /> Undo
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            <div className="relative mt-4">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={`Find one of ${plural(lines.length, 'student')}`} aria-label="Find a student" className="pl-9" />
            </div>
            <ul className="mt-2 divide-y divide-border rounded-xl border border-border">
              {shown.map((l) => {
                const expanded = hand || openRow === l.id
                const on = markOf(l)
                return (
                  <li key={l.id} className="px-3 py-2">
                    <div className="flex flex-wrap items-center justify-end gap-x-2 gap-y-2">
                      <button
                        type="button"
                        aria-expanded={expanded}
                        onClick={() => setOpenRow(openRow === l.id ? null : l.id)}
                        className="flex min-w-0 flex-1 basis-52 items-center gap-3 rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <Avatar name={l.name} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium">{l.name}</span>
                          <span className={cn('flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-sm', l.state === 'came' ? 'text-tone-green' : 'text-muted-foreground')}>
                            {l.state === 'came' && <Check className="size-3.5" aria-hidden />}
                            {l.sentence}
                            {l.byHand && <Pill>by hand</Pill>}
                          </span>
                        </span>
                      </button>
                      {expanded && (
                        <div className="flex flex-wrap gap-1.5" role="group" aria-label={`Mark ${l.name}`}>
                          {MARKS.map((m) => (
                            <Button key={m.mark} size="sm" variant={on === m.mark ? 'default' : 'outline'} aria-pressed={on === m.mark} onClick={() => setMark(l, m.mark)}>
                              {m.label}
                            </Button>
                          ))}
                        </div>
                      )}
                      {l.byHand && (
                        <Button size="sm" variant="outline" onClick={() => setMark(l, 'clear')}>
                          <Undo2 aria-hidden /> Undo
                        </Button>
                      )}
                      {!hand && (
                        <button
                          type="button"
                          aria-label={expanded ? `Close ${l.name}` : `Mark ${l.name}`}
                          onClick={() => setOpenRow(openRow === l.id ? null : l.id)}
                          className="flex size-8 shrink-0 items-center justify-center rounded-full border border-border bg-card text-muted-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <ChevronDown className={cn('size-4 transition-transform', expanded && 'rotate-180')} aria-hidden />
                        </button>
                      )}
                    </div>
                    {l.as && l.row && (
                      <p className="mt-1 flex flex-wrap items-center gap-2 pl-11 text-sm text-muted-foreground">
                        as “{l.as}”
                        <QuickSelect
                          value={null}
                          // A name given to this student a moment ago is not a row the server knows yet.
                          disabled={isUnsaved(l.row)}
                          onChange={(v) => {
                            if (v === UNLINK) return linkTo(l.row!, null)
                            const to = lines.find((x) => x.id === v)
                            if (to && to.id !== l.id) linkTo(l.row!, to)
                          }}
                          options={[{ value: UNLINK, label: 'Not this student · ask me again' }, ...pickList]}
                          placeholder="Change"
                          aria-label={`Change who joined as ${l.as}`}
                          className="h-7 border-solid border-border bg-card text-foreground"
                        />
                      </p>
                    )}
                    {/* A second device joined into this row: each name comes off alone, so the student's own time stays. */}
                    {l.row &&
                      l.parts.map((p) => (
                        <p key={p.index} className="mt-1 flex flex-wrap items-center gap-2 pl-11 text-sm text-muted-foreground">
                          as “{p.name}” · {p.detail}
                          <QuickSelect
                            value={null}
                            onChange={(v) => {
                              if (v === UNLINK) return linkTo(l.row!, null, { part: p })
                              const to = lines.find((x) => x.id === v)
                              if (to && to.id !== l.id) linkTo(l.row!, to, { part: p })
                            }}
                            options={[{ value: UNLINK, label: 'Nobody yet · ask me again' }, ...pickList.filter((o) => o.value !== l.id)]}
                            placeholder="Not theirs"
                            aria-label={`${p.name} is not ${l.name}’s: give it to someone else`}
                            className="h-7 border-solid border-border bg-card text-foreground"
                          />
                        </p>
                      ))}
                  </li>
                )
              })}
              {!shown.length && (
                <li className="px-3 py-8 text-center text-sm text-muted-foreground">
                  {lines.length ? 'No student by that name.' : 'No students in this batch yet.'}
                </li>
              )}
            </ul>
          </>
        ) : null}

        </div>
        <DialogFooter className="mb-0 mt-0 flex-wrap">
          {rest !== null && started && !preview && (
            <Button disabled={close.isPending} onClick={() => void everyoneElse(rest)} className="mr-auto bg-tone-amber text-white hover:bg-tone-amber/90">
              {rest > 0 ? `Done · everyone else did not come (${rest})` : 'Done · everyone is marked'}
            </Button>
          )}
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

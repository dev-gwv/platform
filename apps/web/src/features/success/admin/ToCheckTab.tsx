import { useEffect, useRef, useState } from 'react'
import { useQueryClient, type InfiniteData } from '@tanstack/react-query'
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  FileText,
  HardDrive,
  ImageOff,
  Link2,
  Loader2,
  Play,
  RotateCcw,
  Sparkles,
  UserCheck,
} from 'lucide-react'
import { toast } from 'sonner'
import { shortLink, videoLink } from '@ipc/domain'
import type { StBatch, StLinkCheck, StQueueItem } from '@ipc/contracts'
import { ApiError } from '@/shared/api/client'
import { useUrlParam } from '@/shared/hooks/use-url-param'
import { Avatar } from '@/shared/ui/avatar'
import { Button } from '@/shared/ui/button'
import { useConfirm } from '@/shared/ui/confirm'
import { Select, Textarea } from '@/shared/ui/input'
import { Segmented } from '@/shared/ui/segmented'
import { SkeletonCards } from '@/shared/ui/skeleton'
import { ErrorState } from '@/shared/ui/states'
import { cn } from '@/shared/ui/cn'
import { afterWrite, useOverview } from '../api'
import { queueItems, useQueue, useRecheck, useReview, workKeys, type QueuePage, type QueueWhich } from '../api-work'
import { usePhotoUrl } from '../photo'
import { callName, sentWords } from '../format'
import { Panel, Pill } from './parts'
import { canRecheck, coachSummary, decidedWords, missionOfChip, photosGoSoon, queueChips, removedWords, scoreBy, waitingNote } from './sends'

/**
 * "To check" (0326, 0344): the sends that wait for a mentor, thirty at a
 * time, by mission when more than one has something waiting. Photos load as
 * a card comes into view; after Pass the next card moves up into view. A
 * mentor's Pass or Ask to redo overrides the AI and the student sees who
 * confirmed it.
 */
export function ToCheckTab({ batch }: { batch: StBatch }) {
  const [whichParam, setWhich] = useUrlParam('which')
  const [chip, setChip] = useUrlParam('m')
  const which: QueueWhich = whichParam === 'all' ? 'all' : 'to_check'
  const mission = missionOfChip(chip)
  const overview = useOverview(batch.id).data
  const q = useQueue(batch.id, which, mission)
  const qc = useQueryClient()
  const chips = overview ? queueChips(overview, which) : []
  const items = queueItems(q.data)

  // A mission picked from a link that has nothing left to pick: back to all of them.
  const gone = !!overview && !!chip && !chips.some((c) => c.value === chip)
  useEffect(() => {
    if (gone) setChip('')
  }, [gone, setChip])

  /** After a decision on "Waiting for your check" the card goes and the next one comes into view. */
  function decided(id: string) {
    if (which !== 'to_check') return
    const next = items[items.findIndex((x) => x.id === id) + 1]?.id
    qc.setQueryData<InfiniteData<QueuePage>>(workKeys.queue(batch.id, which, mission), (old) =>
      old ? { ...old, pages: old.pages.map((p) => ({ ...p, items: p.items.filter((x) => x.id !== id) })) } : old,
    )
    if (!next) return
    requestAnimationFrame(() => document.getElementById(`send-${next}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Segmented
          label="Which sends"
          value={which}
          onChange={(v) => setWhich(v === 'all' ? 'all' : '')}
          options={[
            { value: 'to_check', label: 'Waiting for your check' },
            { value: 'all', label: 'Every send' },
          ]}
        />
        {chips.map((c) => {
          const on = c.value === chip
          return (
            <button
              key={c.value || 'all'}
              type="button"
              aria-pressed={on}
              onClick={() => setChip(c.value)}
              className={cn(
                'inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-sm font-medium transition-colors',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                on ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card hover:bg-accent',
              )}
            >
              {c.label}
              <span className={cn('rounded-full px-1.5 text-xs tabular-nums', on ? 'bg-primary-foreground/20' : 'bg-muted text-muted-foreground')}>{c.count}</span>
            </button>
          )
        })}
      </div>
      {q.isPending ? (
        <SkeletonCards count={2} />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : items.length === 0 ? (
        <Panel className="px-5 py-12 text-center">
          <CheckCircle2 className="mx-auto size-8 text-tone-green" aria-hidden />
          <p className="mt-2 font-medium">{which === 'to_check' ? 'Nothing waiting for you.' : 'No sends yet.'}</p>
        </Panel>
      ) : (
        <>
          {items.map((x) => (
            <SendCard key={x.id} x={x} keepDays={batch.settings.keep_files_days} onDecided={() => decided(x.id)} onStale={() => void q.refetch()} />
          ))}
          {q.hasNextPage && (
            <Button variant="outline" className="self-center" disabled={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>
              {q.isFetchingNextPage ? 'Loading…' : 'Show more'}
            </Button>
          )}
        </>
      )}
    </div>
  )
}

const STATUS: Record<StQueueItem['status'], { word: string; tone: 'green' | 'neutral' }> = {
  needs_review: { word: 'Waiting for you', tone: 'neutral' },
  ai_checking: { word: 'AI is checking', tone: 'neutral' },
  submitted: { word: 'Sent', tone: 'neutral' },
  passed: { word: 'Passed', tone: 'green' },
  needs_redo: { word: 'Redo asked', tone: 'neutral' },
}

/** True once the element has come near the screen: a card's photos are fetched only then. */
function useSeen<T extends Element>(): [React.RefObject<T | null>, boolean] {
  const ref = useRef<T>(null)
  const [seen, setSeen] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el || seen) return
    if (typeof IntersectionObserver === 'undefined') {
      setSeen(true)
      return
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setSeen(true)
      },
      { rootMargin: '300px 0px' },
    )
    io.observe(el)
    return () => {
      io.disconnect()
    }
  }, [seen])
  return [ref, seen]
}

const TILE = 'flex aspect-[4/3] items-center justify-center rounded-xl bg-muted text-sm text-muted-foreground'

function Photo({ id, n, mime }: { id: string; n: number; mime?: string }) {
  const { url, failed } = usePhotoUrl(id, 'studio')
  if (!url) {
    return <span className={TILE}>{failed ? 'Could not load' : <Loader2 className="size-5 animate-spin" aria-label="Loading" />}</span>
  }
  if (mime === 'application/pdf')
    return (
      <a href={url} target="_blank" rel="noreferrer" className={cn(TILE, 'flex-col gap-1 border border-border')}>
        <FileText className="size-7 text-muted-foreground" aria-hidden /> Open PDF {n}
      </a>
    )
  return (
    <a href={url} target="_blank" rel="noreferrer" title="Open full size">
      <img src={url} alt={`Photo ${n}`} className="aspect-[4/3] w-full rounded-xl bg-muted object-contain" />
    </a>
  )
}

/** A link the student sent, with what the server found at it. */
function LinkRow({ url, check }: { url: string; check: StLinkCheck | undefined }) {
  const kind = videoLink(url)?.kind ?? 'web'
  const Icon = kind === 'youtube' ? Play : kind === 'drive' ? HardDrive : Link2
  return (
    <a href={url} target="_blank" rel="noreferrer" className="flex min-h-12 items-center gap-3 rounded-xl border border-border bg-card px-3.5 py-2 hover:bg-accent">
      <Icon className="size-5 shrink-0 text-muted-foreground" aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{check?.title || shortLink(url)}</span>
        <span className={cn('block truncate text-sm', check?.opens === false ? 'text-tone-rose' : 'text-muted-foreground')}>
          {check?.opens === false ? (check.note ?? 'This link does not open') : check?.title ? shortLink(url) : (check?.note ?? '')}
        </span>
      </span>
      <Pill>{kind === 'youtube' ? 'YouTube' : kind === 'drive' ? 'Drive' : 'Link'}</Pill>
    </a>
  )
}

function SendCard({ x, keepDays, onDecided, onStale }: { x: StQueueItem; keepDays: number; onDecided: () => void; onStale: () => void }) {
  const review = useReview()
  const recheck = useRecheck()
  const confirm = useConfirm()
  const [redo, setRedo] = useState(false)
  const [note, setNote] = useState('')
  // The mentor's pick stands only for the AI check it was made against: a newer score shows again.
  const [picked, setPicked] = useState<{ at: string | null; score: number | null } | null>(null)
  const [ref, seen] = useSeen<HTMLElement>()
  const mine = picked && picked.at === x.ai_checked_at ? picked.score : null
  const busy = review.isPending || recheck.isPending
  // "Student 0006 will see you confirmed it": a student with no name yet is called by the whole stand-in, as the list shows them.
  const first = callName(x.member_name)
  const checking = x.status === 'ai_checking'
  const goSoon = photosGoSoon(x, keepDays)
  const summary = coachSummary(x.ai_summary)
  // The AI's box holds only what the AI said: its own score, and why it left the send to the coach while it still waits.
  const whose = scoreBy(x)
  const waiting = waitingNote(x)
  const decided = decidedWords(x)

  const failed = (e: unknown, fallback: string) => {
    toast.error(e instanceof ApiError ? e.message : fallback)
    // They sent a new version, or someone else decided: show what is there now.
    if (e instanceof ApiError && e.status === 409) onStale()
  }

  function decide(decision: 'pass' | 'redo') {
    // The queue re-reads without this send, and the card goes before the write is done: the answer is taken from the promise.
    afterWrite(
      review.mutateAsync({ id: x.id, decision, note, score: decision === 'pass' ? mine : null, submitted_at: x.submitted_at }),
      () => {
        toast.success(decision === 'pass' ? `Passed. ${first} will see you confirmed it.` : 'Sent back to redo, with your note.')
        setRedo(false)
        setNote('')
        onDecided()
      },
      (e) => failed(e, 'We could not save that.'),
    )
  }

  async function askRedo() {
    // Taking back a pass costs the student its points until it passes again: ask first.
    if (x.status === 'passed') {
      const yes = await confirm({
        title: `Ask ${first} to send it again?`,
        description: 'This one has passed. Its points go until the new one passes.',
        confirmLabel: 'Ask to redo',
      })
      if (!yes) return
    }
    setRedo(true)
  }

  const st = STATUS[x.status]
  return (
    <article id={`send-${x.id}`} ref={ref} className="scroll-mt-20 rounded-2xl border border-border bg-card p-4 shadow-sm sm:p-5">
      <header className="flex flex-wrap items-center gap-3">
        <Avatar name={x.member_name} size="lg" />
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold">{x.member_name}</p>
          <p className="truncate text-sm text-muted-foreground">
            {x.kind === 'monthly' ? 'Monthly' : `Mission ${x.mission_number}`} · {x.assignment_title}
          </p>
        </div>
        <Pill tone={st.tone}>{st.word}</Pill>
      </header>
      <p className="mt-2 text-sm text-muted-foreground">
        {sentWords(x.submitted_at, x.due_at)}
        {x.attempts > 1 ? ` · sent ${x.attempts} times` : ''}
      </p>

      {/* One column on a phone, and it may shrink: a long link is cut short, it never pushes the card off the screen. */}
      <div className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-3">
          {x.files_removed ? (
            <p className="flex items-center gap-2 rounded-xl border border-border bg-muted px-4 py-3 text-sm text-muted-foreground">
              <ImageOff className="size-4 shrink-0" aria-hidden /> {removedWords(x.files_removed)}
            </p>
          ) : (
            x.files.length > 0 && (
              <div className={cn('grid gap-2', x.files.length === 1 ? 'grid-cols-1 sm:max-w-lg' : 'grid-cols-2')}>
                {x.files.map((f, i) => (seen ? <Photo key={f.id} id={f.id} n={i + 1} mime={f.mime} /> : <span key={f.id} className={TILE} />))}
              </div>
            )
          )}
          {goSoon && <Pill tone="amber">{goSoon}</Pill>}
          {x.links.map((l) => (
            <LinkRow key={l} url={l} check={x.link_checks.find((k) => k.url === l)} />
          ))}
          {x.note && <p className="rounded-xl bg-muted px-4 py-3 text-sm">“{x.note}”</p>}
          {!x.files.length && !x.files_removed && !x.links.length && !x.note && <p className="text-sm text-muted-foreground">Nothing attached.</p>}
        </div>

        <div className="min-w-0 space-y-3">
          <section className="rounded-xl border border-border bg-muted/40 p-4">
            <div className="flex items-center gap-2">
              <Sparkles className="size-4 text-tone-violet" aria-hidden />
              <p className="flex-1 font-semibold">AI check</p>
              {whose === 'ai' && !checking && <Pill>{x.ai_score}/10</Pill>}
            </div>
            {checking && <p className="mt-1.5 text-sm text-muted-foreground">The AI is checking it now.</p>}
            {waiting && <p className="mt-1.5 text-sm text-muted-foreground">{waiting}</p>}
            {x.ai_checks.length > 0 && (
              <ul className="mt-2 space-y-1.5 text-sm">
                {x.ai_checks.map((c) => (
                  <li key={c.criterion} className="flex items-start gap-2">
                    {c.ok ? (
                      <Check className="mt-0.5 size-4 shrink-0 text-tone-green" aria-label="Yes" />
                    ) : (
                      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-tone-amber" aria-label="No" />
                    )}
                    <span>
                      {c.criterion}
                      {c.note && <span className="text-muted-foreground"> · {c.note}</span>}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {!x.ai_checks.length && x.criteria.length > 0 && (
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
                {x.criteria.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            )}
            {summary && <p className="mt-2 text-sm">{summary}</p>}
            {!checking && !waiting && !x.ai_checks.length && !summary && <p className="mt-1.5 text-sm text-muted-foreground">The AI has not checked this one.</p>}
          </section>

          {decided && (
            <p className="flex items-start gap-1.5 text-sm text-muted-foreground">
              <UserCheck className="mt-0.5 size-4 shrink-0" aria-hidden /> <span className="min-w-0 break-words">{decided}</span>
            </p>
          )}

          {redo ? (
            <div className="space-y-2">
              <Textarea
                autoFocus
                rows={3}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="What to change, in a line the student will read"
                aria-label="What to change"
                className={cn(note.trim() ? 'border-tone-green/50' : 'border-tone-amber')}
              />
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    // A note typed and cancelled is gone: it must never ride along with a later Pass.
                    setRedo(false)
                    setNote('')
                  }}
                >
                  Cancel
                </Button>
                <Button disabled={busy || !note.trim()} onClick={() => decide('redo')}>
                  Send back to redo
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              {x.status !== 'passed' && (
                <label className="flex items-center gap-2 text-sm">
                  Quality
                  <Select
                    value={mine === null ? '' : String(mine)}
                    onChange={(e) => setPicked({ at: x.ai_checked_at, score: e.target.value === '' ? null : Number(e.target.value) })}
                    className="h-9 w-48"
                    aria-label="Quality score out of 10"
                    disabled={checking}
                  >
                    {/* Left alone, a pass keeps the AI's newest score. */}
                    <option value="">{whose === 'ai' ? `The AI’s ${x.ai_score}/10` : whose === 'coach' ? `Keep ${x.ai_score}/10` : 'No score'}</option>
                    {Array.from({ length: 11 }, (_, i) => 10 - i).map((n) => (
                      <option key={n} value={n}>
                        {n}/10
                      </option>
                    ))}
                  </Select>
                </label>
              )}
              <div className="flex flex-wrap gap-2">
                {x.status !== 'passed' && (
                  <Button variant="success" disabled={busy || checking} onClick={() => decide('pass')}>
                    <Check aria-hidden /> Pass
                  </Button>
                )}
                <Button variant="outline" disabled={busy || checking} onClick={() => void askRedo()}>
                  Ask to redo
                </Button>
                {canRecheck(x) && (
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() =>
                      recheck.mutate(x.id, {
                        onSuccess: () => toast.success('The AI is checking it again.'),
                        onError: (e) => failed(e, 'We could not start the check.'),
                      })
                    }
                  >
                    <RotateCcw aria-hidden /> Check again with AI
                  </Button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </article>
  )
}

import { useState } from 'react'
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  FileText,
  Loader2,
  RotateCcw,
  Sparkles,
  UserCheck,
} from 'lucide-react'
import { toast } from 'sonner'
import type { StBatch, StQueueItem } from '@ipc/contracts'
import { ApiError } from '@/shared/api/client'
import { Button } from '@/shared/ui/button'
import { Select, Textarea } from '@/shared/ui/input'
import { Segmented } from '@/shared/ui/segmented'
import { ErrorState } from '@/shared/ui/states'
import { SkeletonCards } from '@/shared/ui/skeleton'
import { cn } from '@/shared/ui/cn'
import { useQueue, useRecheck, useReview } from '../api-work'
import { usePhotoUrl } from '../photo'
import { istDay, sentWords } from '../format'
import { SentLink } from '../student/WorkCards'
import { Initials, toneFor } from '../student/StudentShell'
import { initials } from './work-chips'

/**
 * "To check" (0326): every send the AI was unsure of (or that came in with no
 * AI key), photos large, links with what the server found, the AI's note on
 * each check, and the mentor's Pass or Ask to redo -- which overrides the AI
 * and shows the student "Mentor <name> confirmed".
 */
export function ToCheckTab({ batch }: { batch: StBatch }) {
  const [which, setWhich] = useState<'to_check' | 'all'>('to_check')
  const q = useQueue(batch.id, which)
  return (
    <div className="flex flex-col gap-4">
      <Segmented
        label="Which sends"
        value={which}
        onChange={setWhich}
        options={[
          { value: 'to_check', label: 'Waiting for your check' },
          { value: 'all', label: 'Every send' },
        ]}
        className="self-start"
      />
      {q.isPending ? (
        <SkeletonCards count={2} />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : q.data.length === 0 ? (
        <section className="rounded-2xl border border-border bg-card px-5 py-12 text-center shadow-sm">
          <CheckCircle2 className="mx-auto size-8 text-tone-green" aria-hidden />
          <p className="mt-2 font-medium">
            {which === 'to_check' ? 'Nothing waiting for you.' : 'No sends yet.'}
          </p>
          {which === 'to_check' && (
            <p className="text-sm text-muted-foreground">
              The AI passes or asks for a redo by itself; what it is unsure of comes here.
            </p>
          )}
        </section>
      ) : (
        q.data.map((x) => <SendCard key={x.id} x={x} />)
      )}
    </div>
  )
}

const STATUS: Record<StQueueItem['status'], { word: string; tone: string }> = {
  needs_review: { word: 'Waiting for you', tone: 'bg-tone-violet-soft text-tone-violet' },
  ai_checking: { word: 'AI checking', tone: 'bg-muted text-muted-foreground' },
  submitted: { word: 'Sent', tone: 'bg-muted text-muted-foreground' },
  passed: { word: 'Passed', tone: 'bg-tone-green-soft text-tone-green' },
  needs_redo: { word: 'Redo asked', tone: 'bg-tone-amber-soft text-tone-amber' },
}

function Photo({ id, n, mime }: { id: string; n: number; mime?: string }) {
  const { url, failed } = usePhotoUrl(id, 'studio')
  if (!url) {
    return (
      <span className="flex aspect-[4/3] items-center justify-center rounded-xl bg-muted text-sm text-muted-foreground">
        {failed ? (
          'Could not load'
        ) : (
          <Loader2 className="size-5 animate-spin" aria-label="Loading" />
        )}
      </span>
    )
  }
  if (mime === 'application/pdf')
    return (
      <a
        href={url}
        target="_blank"
        rel="noreferrer"
        className="flex aspect-[4/3] flex-col items-center justify-center gap-1 rounded-xl border border-border bg-muted text-sm text-muted-foreground"
      >
        <FileText className="size-7 text-tone-rose" aria-hidden /> Open PDF {n}
      </a>
    )
  return (
    <a href={url} target="_blank" rel="noreferrer" title="Open full size">
      <img
        src={url}
        alt={`Photo ${n}`}
        className="aspect-[4/3] w-full rounded-xl bg-muted object-contain"
      />
    </a>
  )
}

function SendCard({ x }: { x: StQueueItem }) {
  const review = useReview()
  const recheck = useRecheck()
  const [redo, setRedo] = useState(false)
  const [note, setNote] = useState('')
  const [score, setScore] = useState<number | null>(x.ai_score)
  const busy = review.isPending || recheck.isPending
  const decide = (decision: 'pass' | 'redo') =>
    review.mutate(
      { id: x.id, decision, note, score: decision === 'pass' ? score : null },
      {
        onSuccess: () =>
          toast.success(
            decision === 'pass'
              ? `Passed. ${x.member_name.split(' ')[0]} will see you confirmed it.`
              : 'Sent back to redo, with your note.',
          ),
        onError: (e) => toast.error(e instanceof ApiError ? e.message : 'We could not save that.'),
      },
    )
  const st = STATUS[x.status]
  return (
    <article className="rounded-2xl border border-border bg-card p-5 shadow-sm">
      <header className="flex flex-wrap items-center gap-3">
        <Initials text={initials(x.member_name)} tone={toneFor(x.member_name)} size={40} />
        <div className="min-w-0 flex-1">
          <p className="font-semibold">{x.member_name}</p>
          <p className="text-sm text-muted-foreground">
            {x.kind === 'monthly' ? 'Monthly' : `M${x.mission_number}`} · {x.assignment_title}
          </p>
        </div>
        <span className={cn('rounded-full px-2.5 py-0.5 text-sm font-medium', st.tone)}>
          {st.word}
        </span>
      </header>
      <p className={cn('mt-2 text-sm', x.on_time ? 'text-muted-foreground' : 'text-tone-rose')}>
        {sentWords(x.submitted_at, x.due_at)}
        {x.attempts > 1 ? ` · sent ${x.attempts} times` : ''}
        {!x.on_time ? ' · late' : ''}
      </p>

      <div className="mt-4 grid gap-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <div className="space-y-3">
          {x.files.length > 0 && (
            <div className={cn('grid gap-2', x.files.length === 1 ? 'grid-cols-1' : 'grid-cols-2')}>
              {x.files.map((f, i) => (
                <Photo key={f.id} id={f.id} n={i + 1} mime={f.mime} />
              ))}
            </div>
          )}
          {x.links.map((l) => {
            const c = x.link_checks.find((k) => k.url === l)
            return (
              <div key={l} className="space-y-1">
                <SentLink url={l} check={c} />
                {c?.title && (
                  <p className="px-1 text-sm text-muted-foreground">
                    Title: “{c.title}”{c.note && c.opens ? ` · ${c.note}` : ''}
                  </p>
                )}
              </div>
            )
          })}
          {x.note && <p className="rounded-xl bg-muted px-4 py-3 text-sm">“{x.note}”</p>}
          {!x.files.length && !x.links.length && !x.note && (
            <p className="text-sm text-muted-foreground">Nothing attached.</p>
          )}
        </div>

        <div className="space-y-3">
          <section className="rounded-xl border border-tone-violet/30 bg-tone-violet-soft p-4">
            <div className="flex items-center gap-2">
              <Sparkles className="size-4 text-tone-violet" aria-hidden />
              <p className="flex-1 font-semibold text-tone-violet">AI check</p>
              {x.ai_score !== null && (
                <span className="rounded-full bg-card px-2 py-0.5 text-sm font-semibold text-tone-violet">
                  {x.ai_score}/10
                </span>
              )}
            </div>
            {x.ai_error && <p className="mt-1.5 text-sm text-muted-foreground">{x.ai_error}</p>}
            {x.ai_checks.length > 0 && (
              <ul className="mt-2 space-y-1.5 text-sm">
                {x.ai_checks.map((c) => (
                  <li key={c.criterion} className="flex items-start gap-2">
                    {c.ok ? (
                      <Check className="mt-0.5 size-4 shrink-0 text-tone-green" aria-label="Yes" />
                    ) : (
                      <AlertTriangle
                        className="mt-0.5 size-4 shrink-0 text-tone-amber"
                        aria-label="No"
                      />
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
            {x.ai_summary && <p className="mt-2 text-sm">{x.ai_summary}</p>}
          </section>

          {x.reviewed_at ? (
            <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
              <UserCheck className="size-4" aria-hidden /> {x.reviewed_by_name} decided on{' '}
              {istDay(x.reviewed_at)}
              {x.review_note ? `: “${x.review_note}”` : ''}
            </p>
          ) : null}

          {redo ? (
            <div className="space-y-2">
              <Textarea
                autoFocus
                rows={3}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="What to change, in a line the student will read"
                className={cn(!note.trim() && 'border-tone-amber')}
              />
              <div className="flex gap-2">
                <Button variant="outline" onClick={() => setRedo(false)} disabled={busy}>
                  Cancel
                </Button>
                <Button
                  disabled={busy || !note.trim()}
                  onClick={() => decide('redo')}
                  className="bg-tone-amber text-white hover:bg-tone-amber/90"
                >
                  Send back to redo
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              <label className="flex items-center gap-2 text-sm">
                Quality
                <Select
                  value={score === null ? '' : String(score)}
                  onChange={(e) => setScore(e.target.value === '' ? null : Number(e.target.value))}
                  className="h-9 w-32"
                  aria-label="Quality score out of 10"
                >
                  <option value="">No score</option>
                  {Array.from({ length: 11 }, (_, i) => 10 - i).map((n) => (
                    <option key={n} value={n}>
                      {n}/10
                    </option>
                  ))}
                </Select>
              </label>
              <div className="flex flex-wrap gap-2">
                <Button
                  disabled={busy || x.status === 'passed'}
                  onClick={() => decide('pass')}
                  className="bg-tone-green text-white hover:bg-tone-green/90"
                >
                  <Check aria-hidden /> Pass
                </Button>
                <Button variant="outline" disabled={busy} onClick={() => setRedo(true)}>
                  Ask to redo
                </Button>
                <Button
                  variant="ghost"
                  disabled={busy || x.status === 'ai_checking'}
                  onClick={() =>
                    recheck.mutate(x.id, {
                      onSuccess: () => toast.success('The AI is checking it again.'),
                      onError: (e) =>
                        toast.error(
                          e instanceof ApiError ? e.message : 'We could not start the check.',
                        ),
                    })
                  }
                >
                  <RotateCcw aria-hidden /> Check again with AI
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>
    </article>
  )
}

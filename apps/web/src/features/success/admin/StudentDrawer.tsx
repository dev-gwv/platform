import { useMemo, useState } from 'react'
import { MessageCircle, Pencil, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import type { StBatch, StMember, StOverview } from '@ipc/contracts'
import { waLink } from '@ipc/domain'
import { Button } from '@/shared/ui/button'
import { useConfirm } from '@/shared/ui/confirm'
import { Sheet, SheetContent } from '@/shared/ui/sheet'
import { Skeleton } from '@/shared/ui/skeleton'
import { Switch } from '@/shared/ui/switch'
import { TONE_CHIP } from '@/shared/ui/tones'
import { cn } from '@/shared/ui/cn'
import { afterWrite } from '../api'
import { useAssignments } from '../api-work'
import { useBatchSends, useEditStudent } from '../api-graduation'
import { ago, callName } from '../format'
import { useReminders } from './api-reminders'
import { maySwitch, stoppedToast, stoppedWords } from './remind-logic'
import { sayError } from './settings/kit'
import { StudentCertificate } from './StudentCertificate'
import { StudentDialog } from './StudentDialogs'
import {
  cameWords,
  initials,
  joinLink,
  missionStrip,
  nudgeText,
  paidGives,
  scoreWords,
  sendNow,
  stageChip,
  stateWords,
  studentWork,
  toGoWords,
  type TileState,
} from './students-logic'

/** One look per state, never amber: nothing here is the admin's next thing. */
const TILE: Record<TileState, string> = {
  done: 'border-tone-green/40 bg-tone-green-soft text-tone-green',
  checking: 'border-tone-blue/40 bg-tone-blue-soft text-tone-blue',
  again: 'border-tone-violet/40 bg-tone-violet-soft text-tone-violet',
  late: 'border-tone-rose/40 bg-tone-rose-soft text-tone-rose',
  open: 'border-border bg-card text-foreground',
  later: 'border-dashed border-border bg-transparent text-muted-foreground/70',
  none: 'border-transparent bg-muted text-muted-foreground',
}
const TILE_ORDER: TileState[] = ['done', 'checking', 'again', 'late', 'open', 'later', 'none']

/**
 * Everything about one student, opened from their row: where they stand,
 * what is still to send (with a WhatsApp nudge), and their certificate.
 */
export function StudentDrawer({
  member,
  batch,
  overview,
  fresh,
  of,
  onClose,
  onRemoved,
}: {
  member: StMember | null
  batch: StBatch
  overview: StOverview | null
  /** The server knows graduation (it is updated after the website). */
  fresh: boolean
  /** How many students the batch has, for "rank 3 of 14". */
  of: number
  onClose: () => void
  /** A student was removed, said once the lists have re-read: close their drawer, and only theirs. */
  onRemoved: (id: string) => void
}) {
  return (
    <Sheet open={!!member} onOpenChange={(o) => !o && onClose()}>
      <SheetContent title={member?.name ?? 'Student'} className="sm:max-w-lg">
        {member && <Body member={member} batch={batch} overview={overview} fresh={fresh} of={of} onRemoved={onRemoved} />}
      </SheetContent>
    </Sheet>
  )
}

function Body({ member: m, batch, overview, fresh, of, onRemoved }: { member: StMember; batch: StBatch; overview: StOverview | null; fresh: boolean; of: number; onRemoved: (id: string) => void }) {
  const confirm = useConfirm()
  const edit = useEditStudent()
  // Reminders from the studio's own number (0349). Null on an older server: the switch is not drawn and `no_reminders` is not sent.
  const reminders = useReminders(batch.id).data ?? null
  const [editing, setEditing] = useState(false)
  const first = callName(m.name)
  const stopped = stoppedWords(m)
  const chip = stageChip(m)
  const held = m.certificate && !m.certificate.revoked_at ? m.certificate : null

  async function setPaid(next: boolean) {
    if (!next) {
      const ok = await confirm({ title: `Mark ${first} not paid?`, description: `${first} will stay not paid even if the sheet says paid.`, confirmLabel: 'Mark not paid' })
      if (!ok) return
    } else if (fresh && paidGives(m, batch)) {
      // Asked only when being paid is all that is left: otherwise nothing would be given, whatever the button said.
      const ok = await confirm({ title: `Mark ${first} paid and give the certificate?`, description: 'A certificate stays theirs unless you take it back.', confirmLabel: 'Mark paid and give' })
      if (!ok) return
    }
    edit.mutate(
      { id: m.id, paid: next },
      {
        onSuccess: () => toast.success(next ? `${first} is marked paid.` : `${first} is marked not paid.`),
        onError: (e) => toast.error(sayError(e, 'We could not save that.')),
      },
    )
  }

  /** Stop, or allow again, WhatsApp reminders to this student's number: every row of that number in the studio. */
  function setStopped(next: boolean) {
    edit.mutate(
      { id: m.id, no_reminders: next },
      {
        onSuccess: () => toast.success(stoppedToast(first, next)),
        onError: (e) => toast.error(sayError(e, 'We could not save that.')),
      },
    )
  }

  async function remove() {
    const ok = await confirm({
      title: `Remove ${m.name} from ${batch.name}?`,
      description: `${held ? `${first} holds certificate ${held.number}. It stays valid unless you take it back. ` : ''}${first} will not be able to open the app. You can bring them back from the foot of the list.`,
      confirmLabel: 'Remove',
      destructive: true,
    })
    if (!ok) return
    // The list re-reads without them and this drawer goes with them: the answer is taken from the promise.
    // By then another student's drawer may be the open one: only this student's is closed.
    afterWrite(
      edit.mutateAsync({ id: m.id, archived: true }),
      () => {
        toast.success(`${m.name} removed.`)
        onRemoved(m.id)
      },
      (e) => toast.error(sayError(e, 'We could not remove the student.')),
    )
  }

  return (
    <>
      <header className="flex items-start gap-3 border-b border-border px-5 py-4 pr-12">
        <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-semibold text-muted-foreground" aria-hidden>
          {initials(m.name)}
        </span>
        <div className="min-w-0">
          <h2 className="flex flex-wrap items-center gap-2 text-lg font-semibold leading-tight">
            <span className="min-w-0 break-words">{m.name}</span>
            {fresh && <span className={cn('rounded-full border px-2.5 py-0.5 text-xs font-medium', TONE_CHIP[chip.tone])}>{chip.label}</span>}
          </h2>
          <p className="mt-0.5 text-sm text-muted-foreground">{scoreWords(m, of)}</p>
        </div>
      </header>

      <div className="flex-1 space-y-6 overflow-y-auto px-5 py-4">
        <section className="space-y-3">
          <p className="text-sm">
            <span className="font-medium tabular-nums">{m.phone ?? 'No mobile number'}</span>
            {m.email && <span className="text-muted-foreground"> · {m.email}</span>}
            <span className="block text-muted-foreground">
              {m.source === 'self' ? 'Joined by themselves · ' : ''}
              {m.last_seen_at ? `Opened the app ${ago(m.last_seen_at)}` : m.linked_at ? `Signed in ${ago(m.linked_at)}` : 'Has not opened the app yet'}
            </span>
          </p>
          <div className="rounded-xl border border-border bg-card px-3 py-2.5">
            <Switch checked={m.paid} disabled={edit.isPending} onChange={(next) => void setPaid(next)} label="Paid" description={m.paid ? 'On the paid list' : 'Not marked paid'} />
          </div>
          {maySwitch(reminders) && (
            <div className="rounded-xl border border-border bg-card px-3 py-2.5">
              <Switch checked={!!m.no_reminders_at} disabled={edit.isPending} onChange={setStopped} label="No WhatsApp reminders" {...(stopped ? { description: stopped } : {})} />
            </div>
          )}
        </section>

        <section className="space-y-3">
          <h3 className="text-sm font-semibold text-muted-foreground">Live classes and assignments</h3>
          <p className="text-sm">{cameWords(m)}</p>
          {overview && <Work member={m} batch={batch} overview={overview} fresh={fresh} />}
        </section>

        {fresh && (
          <section className="space-y-3">
            <h3 className="text-sm font-semibold text-muted-foreground">Certificate</h3>
            <StudentCertificate member={m} batch={batch} />
          </section>
        )}
      </div>

      <footer className="flex flex-wrap items-center gap-2 border-t border-border px-5 py-3">
        <Button variant="outline" onClick={() => setEditing(true)}>
          <Pencil aria-hidden /> Edit student
        </Button>
        <Button variant="outline" className="ml-auto hover:border-destructive hover:text-destructive" disabled={edit.isPending} onClick={() => void remove()}>
          <Trash2 aria-hidden /> Remove
        </Button>
      </footer>
      <StudentDialog open={editing} member={m} batchId={batch.id} onClose={() => setEditing(false)} />
    </>
  )
}

/** The missions as a strip, one state each, then what is still to send and a WhatsApp nudge. */
function Work({ member: m, batch, overview, fresh }: { member: StMember; batch: StBatch; overview: StOverview; fresh: boolean }) {
  const assignments = useAssignments(batch.id)
  const sends = useBatchSends(batch.id, true)
  const work = batch.settings.graduation.work
  const lines = useMemo(() => {
    if (!assignments.data || !sends.data) return null
    return studentWork({
      assignments: assignments.data,
      sends: sends.data.filter((x) => x.member_id === m.id),
      ran: new Set(overview.missions.filter((x) => x.past).map((x) => x.number)),
      work,
      now: Date.now(),
    })
  }, [assignments.data, sends.data, overview.missions, m.id, work])

  if (assignments.isError || sends.isError) {
    return (
      <p className="text-sm text-muted-foreground">
        Their assignments did not load.{' '}
        <button type="button" className="font-medium text-foreground underline underline-offset-4" onClick={() => void Promise.all([assignments.refetch(), sends.refetch()])}>
          Try again
        </button>
      </p>
    )
  }
  if (!lines) return <Skeleton className="h-9 w-full" />

  const strip = missionStrip(overview.missions, lines, work)
  const shown = TILE_ORDER.filter((k) => strip.some((t) => t.state === k))
  const monthly = lines.filter((l) => l.mission === null)
  // Before the server knows graduation the count of what is left is worked out here.
  const left = fresh ? Math.max(0, m.work_needed - m.work_done) : lines.filter((l) => l.state !== 'done').length
  const toGo = toGoWords(left, lines)
  const canSend = sendNow(lines)
  const nudge = canSend.length
    ? waLink(m.phone, nudgeText({ name: m.name, program: batch.program_name, batch: batch.name, lines, link: fresh ? joinLink(window.location.origin, batch.join_code) : `${window.location.origin}/success` }))
    : null

  return (
    <>
      {strip.length > 0 && (
        <div>
          <ul className="flex flex-wrap gap-1.5" aria-label="Missions">
            {strip.map((t) => (
              <li key={t.number} title={t.words} className={cn('flex size-8 items-center justify-center rounded-lg border text-xs font-semibold tabular-nums', TILE[t.state])}>
                <span aria-hidden>{t.number}</span>
                <span className="sr-only">{t.words}</span>
              </li>
            ))}
          </ul>
          {/* One colour needs no key when it is the green of "done". */}
          {!(shown.length === 1 && shown[0] === 'done') && (
            <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground" aria-hidden>
              {shown.map((k) => (
                <span key={k} className="inline-flex items-center gap-1.5">
                  <span className={cn('size-2.5 rounded-sm border', TILE[k])} />
                  {stateWords(k, work)}
                </span>
              ))}
            </p>
          )}
        </div>
      )}
      {monthly.length > 0 && (
        <ul className="space-y-1 text-sm">
          {monthly.map((l) => (
            <li key={l.id} className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 truncate">{l.label}</span>
              <span className="shrink-0 text-muted-foreground">{stateWords(l.state, work)}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <p className="min-w-0 flex-1 basis-56 text-sm font-medium">{toGo ?? (lines.length ? `Everything is ${work === 'passed' ? 'passed' : 'sent'}.` : 'This batch has no assignments yet.')}</p>
        {nudge && (
          <Button asChild variant="outline" size="sm">
            <a href={nudge} target="_blank" rel="noreferrer">
              <MessageCircle aria-hidden /> WhatsApp
            </a>
          </Button>
        )}
      </div>
    </>
  )
}

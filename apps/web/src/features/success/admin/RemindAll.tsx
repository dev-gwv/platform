import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { CircleCheck, Pencil, Send, Square } from 'lucide-react'
import { toast } from 'sonner'
import type { StBatch, StRemindResponse } from '@ipc/contracts'
import { Button } from '@/shared/ui/button'
import { cn } from '@/shared/ui/cn'
import { useRemind, useReminders, useStopReminders } from './api-reminders'
import { Pill } from './parts'
import {
  counterWords,
  drawsRemind,
  leftOutLine,
  linedUpWords,
  markWords,
  messagesLine,
  notSendingWords,
  remindBody,
  remindCounts,
  remindOffer,
  rowMarks,
  stopBody,
  WHATSAPP_SETTINGS,
  WHATSAPP_SETTINGS_WORDS,
  type Mark,
  type RemindTarget,
} from './remind-logic'
import { sayError } from './settings/kit'
import { WordsDialog } from './WordsDialog'

/**
 * Each student's reminder about what a sheet is about, for the sheet to
 * write on their row. Empty on an older server, so nothing new is drawn.
 */
export function useRemindMarks(batchId: string | null, target: RemindTarget | null): ReadonlyMap<string, Mark> {
  const state = useReminders(batchId, true).data
  return rowMarks(target ? state : null, target ?? { kind: 'at_risk' }, Date.now())
}

/** A student's row: "On the way", "Reminded today", or "Did not go: <why>" (red: it is a real problem, and their own WhatsApp button is the way). */
export function RemindMark({ mark }: { mark: Mark | undefined }) {
  if (!mark) return null
  if (mark.state === 'failed') return <span className="block basis-full break-words text-xs font-medium text-tone-rose">{markWords(mark)}</span>
  return <Pill tone={mark.state === 'sent' ? 'green' : 'neutral'}>{markWords(mark)}</Pill>
}

/**
 * Send a reminder to everyone on a sheet from the studio's own WhatsApp
 * number (0349), one message at a time. Before anything goes the admin reads
 * the exact message the first student gets, how many go and when the last
 * one leaves, and who is left out, all worked out by the server; then Send.
 * After it the counter follows the server, with Stop the rest.
 *
 * Draws nothing on an older server, and for a studio whose number is not a
 * Wasender one. When the phone is unlinked only Send is held back: the
 * counter, why it is not sending and Stop the rest stay.
 */
export function RemindAll({
  batch,
  target,
  memberIds,
  className,
}: {
  batch: Pick<StBatch, 'id' | 'program_name' | 'reminder_words'>
  target: RemindTarget
  /** The students on the sheet a reminder can reach, as far as the page knows (`whoCanGet`). */
  memberIds: ReadonlyArray<string>
  className?: string
}) {
  const batchId = batch.id
  const [editing, setEditing] = useState(false)
  const state = useReminders(batchId, true).data
  const look = useRemind(batchId)
  const send = useRemind(batchId)
  const stop = useStopReminders(batchId)
  // What a Send would do, as the server worked it out: on screen until Send or Cancel.
  const [dry, setDry] = useState<StRemindResponse | null>(null)
  // Pressed and not answered yet: the counter moves at once, as "lined up".
  const [lined, setLined] = useState<number | null>(null)

  if (!drawsRemind(state)) return null
  const now = Date.now()
  const marks = rowMarks(state, target, now)
  const counts = remindCounts(marks)
  const offer = remindOffer(memberIds, marks)
  const stuck = notSendingWords(state)
  const counter = lined !== null ? linedUpWords(lined) : counterWords(counts)
  // Green only when it is true: everyone reminded, and the number is sending.
  const done = offer?.kind === 'done' && !stuck ? offer.text : null
  if (!counter && !stuck && !offer && !dry) return null

  async function ask() {
    try {
      setDry(await look.mutateAsync(remindBody(target, true)))
    } catch (e) {
      toast.error(sayError(e, 'We could not work out who gets it. Try again.'))
    }
  }

  async function go(n: number) {
    setLined(n)
    try {
      const sent = await send.mutateAsync(remindBody(target, false))
      setDry(null)
      if (sent.queued === 0) toast.message('Nobody was left to send to.')
    } catch (e) {
      toast.error(sayError(e, 'We could not send them. Look at the count, then try again.'))
    } finally {
      setLined(null)
    }
  }

  function stopRest() {
    stop.mutate(stopBody(target), {
      onSuccess: (r) => toast.success(r.stopped > 0 ? `${r.stopped} stopped. They will not be sent.` : 'Nothing was left to stop.'),
      onError: (e) => toast.error(sayError(e, 'We could not stop them. Try again.')),
    })
  }

  const left = dry ? leftOutLine(dry) : null
  return (
    <section
      aria-label="Send from your number"
      className={cn('flex flex-col gap-2.5 rounded-xl border p-3 text-sm', done ? 'border-tone-green/30 bg-tone-green-soft/40' : 'border-border bg-card', className)}
    >
      {counter && (
        <div className="flex flex-wrap items-center gap-2">
          <p className="min-w-0 flex-1 font-medium tabular-nums" aria-live="polite">
            {counter}
          </p>
          {counts.waiting > 0 && lined === null && (
            <Button size="sm" variant="outline" disabled={stop.isPending} onClick={stopRest}>
              <Square aria-hidden /> Stop the rest
            </Button>
          )}
        </div>
      )}

      {stuck && (
        <p className="text-tone-rose">
          <span className="font-medium">{stuck}.</span>{' '}
          <Link to={WHATSAPP_SETTINGS} className="font-medium underline underline-offset-4">
            {WHATSAPP_SETTINGS_WORDS}
          </Link>
        </p>
      )}

      {dry ? (
        <div className="flex flex-col gap-2.5">
          {dry.sample && (
            <p aria-label="The message the first student gets" className="whitespace-pre-wrap break-words rounded-lg border border-border bg-muted/40 px-3 py-2">
              {dry.sample}
            </p>
          )}
          {dry.sample && batch.reminder_words && (
            <Button size="sm" variant="outline" className="w-fit" disabled={send.isPending} onClick={() => setEditing(true)}>
              <Pencil aria-hidden /> Edit the words
            </Button>
          )}
          <p className="font-medium">{messagesLine(dry, state.pause, now)}</p>
          {left && <p className="text-muted-foreground">{left}</p>}
          <div className="flex flex-wrap gap-2">
            {dry.queued > 0 && state.available && (
              <Button disabled={send.isPending} onClick={() => void go(dry.queued)}>
                <Send aria-hidden /> {send.isPending ? 'Sending…' : 'Send'}
              </Button>
            )}
            <Button variant="outline" disabled={send.isPending} onClick={() => setDry(null)}>
              {dry.queued > 0 && state.available ? 'Cancel' : 'Close'}
            </Button>
          </div>
        </div>
      ) : offer?.kind === 'send' && state.available ? (
        <Button className="h-auto min-h-9 w-full whitespace-normal py-2" disabled={look.isPending} onClick={() => void ask()}>
          <Send aria-hidden /> {offer.label}
        </Button>
      ) : done ? (
        <p className="flex items-center gap-1.5 font-medium text-tone-green">
          <CircleCheck className="size-4 shrink-0" aria-hidden /> {done}
        </p>
      ) : null}
      {batch.reminder_words && (
        <WordsDialog
          batch={batch}
          words={batch.reminder_words}
          start={target.kind}
          open={editing}
          onClose={() => setEditing(false)}
          onSaved={() => void ask()}
        />
      )}
    </section>
  )
}

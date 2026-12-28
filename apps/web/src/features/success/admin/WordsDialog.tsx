import { useEffect, useRef, useState } from 'react'
import { Plus, RotateCcw } from 'lucide-react'
import { toast } from 'sonner'
import type { StBatch, StReminderWords } from '@ipc/contracts'
import { REMINDER_DETAILS, REMINDER_TEXT_MAX, reminderTemplate, reminderTextProblem, type ReminderText } from '@ipc/domain'
import { Button } from '@/shared/ui/button'
import { cn } from '@/shared/ui/cn'
import { Dialog, DialogContent, DialogFooter } from '@/shared/ui/dialog'
import { Textarea } from '@/shared/ui/input'
import { Segmented } from '@/shared/ui/segmented'
import { useSaveBatch } from '../api-graduation'
import { sayError } from './settings/kit'
import { asWords, DETAIL_LABELS, LANGUAGES, MESSAGES, sampleOf, withText, wordsProblem } from './words-logic'

/**
 * What the WhatsApp reminders say (0352): English or Hindi, and the studio's
 * own words for each of the four messages. Saved by itself, so it can be
 * opened wherever a message is seen: Settings, and the preview before Send.
 */
export function WordsDialog({ batch, words, start = 'class', open, onClose, onSaved }: { batch: Pick<StBatch, 'id' | 'program_name'>; words: StReminderWords; start?: ReminderText; open: boolean; onClose: () => void; onSaved?: () => void }) {
  const save = useSaveBatch()
  const [w, setW] = useState(words)
  const [key, setKey] = useState<ReminderText>(start)
  // The box as it is typed: it may be empty for a moment, which would otherwise read as "ours again".
  const [text, setText] = useState('')
  const box = useRef<HTMLTextAreaElement>(null)
  const show = (next: StReminderWords, k: ReminderText) => {
    setW(next)
    setKey(k)
    setText(reminderTemplate(asWords(next), k))
  }
  useEffect(() => {
    if (open) show(words, start)
    // Only when it opens: a refetch behind it must not take away what is being typed.
  }, [open])

  const type = (next: string) => {
    setText(next)
    setW(withText(w, key, next))
  }
  function insert(detail: string) {
    const el = box.current
    const from = el?.selectionStart ?? text.length
    const token = `{{${detail}}}`
    type(text.slice(0, from) + token + text.slice(el?.selectionEnd ?? from))
    requestAnimationFrame(() => {
      el?.focus()
      el?.setSelectionRange(from + token.length, from + token.length)
    })
  }
  const own = !!w[w.language][key]
  const wrong = own ? reminderTextProblem(key, text) : null
  const changed = JSON.stringify(w) !== JSON.stringify(words)

  function submit() {
    const bad = wordsProblem(w)
    if (bad) return show({ ...w, language: bad.language }, bad.key)
    save.mutate(
      { id: batch.id, patch: { reminder_words: w } },
      {
        onSuccess: () => {
          toast.success('Words saved.')
          onSaved?.()
          onClose()
        },
        onError: (e) => toast.error(sayError(e, 'We could not save the words. Try again.')),
      },
    )
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title="Reminder words" className="max-w-xl">
        <div className="flex flex-col gap-3">
          <Segmented label="Language" options={LANGUAGES} value={w.language} onChange={(language) => show({ ...w, language }, key)} className="w-fit" />
          <div role="group" aria-label="Message" className="flex flex-wrap gap-1.5">
            {MESSAGES.map((m) => (
              <button
                key={m.key}
                type="button"
                aria-pressed={m.key === key}
                onClick={() => show(w, m.key)}
                className={cn('rounded-full border px-3 py-1 text-sm font-medium', m.key === key ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card hover:bg-accent')}
              >
                {m.label}
              </button>
            ))}
          </div>
          <Textarea ref={box} rows={6} maxLength={REMINDER_TEXT_MAX} value={text} onChange={(e) => type(e.target.value)} aria-label="The words" aria-invalid={!!wrong} />
          <div role="group" aria-label="Add a detail" className="flex flex-wrap gap-1.5">
            {REMINDER_DETAILS[key].map((d) => (
              <button key={d} type="button" onClick={() => insert(d)} className="inline-flex items-center gap-1 rounded-full border border-border bg-muted px-2.5 py-1 text-xs font-medium hover:bg-accent">
                <Plus className="size-3" aria-hidden /> {DETAIL_LABELS[d]}
              </button>
            ))}
          </div>
          {wrong && (
            <p role="alert" className="text-sm font-medium text-tone-rose">
              {wrong}
            </p>
          )}
          <div>
            <p className="mb-1 text-xs font-medium text-muted-foreground">What a student gets</p>
            <p className="whitespace-pre-wrap break-words rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm">{sampleOf(w, key, batch.program_name, Date.now())}</p>
          </div>
        </div>
        <DialogFooter className="mt-4">
          {own && (
            <Button variant="outline" className="sm:mr-auto" onClick={() => show(withText(w, key, ''), key)}>
              <RotateCcw aria-hidden /> Use our words
            </Button>
          )}
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={!changed || !!wrong || save.isPending} onClick={submit}>
            {save.isPending ? 'Saving…' : 'Save'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

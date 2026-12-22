import { useCallback, useRef, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import type { StBatch } from '@ipc/contracts'
import { Button } from '@/shared/ui/button'
import { useConfirm } from '@/shared/ui/confirm'
import { cn } from '@/shared/ui/cn'
import { dryRunBatch, useSaveBatch, type BatchPatch, type SaveAnswer } from '../../api-graduation'
import { sayError } from './kit'
import { dryRunAsk, same, type Ask } from './logic'

/**
 * A section's form. It follows the server until something is typed, then
 * keeps what was typed -- through another section's save, the hourly sync, a
 * refetch -- until this section is saved (a save elsewhere used to wipe it).
 */
export function useDraft<T>(server: T): { value: T; set: (next: T | ((prev: T) => T)) => void; dirty: boolean; reset: () => void } {
  const [base, setBase] = useState(server)
  const [value, setValue] = useState(server)
  const latest = useRef(server)
  latest.current = server
  if (!same(server, base)) {
    // The server moved. Follow it only where nothing was typed.
    if (same(value, base)) setValue(server)
    setBase(server)
  }
  // After this section's own save: back to following the server (which may have tidied what was typed).
  const reset = useCallback(() => setValue(latest.current), [])
  return { value, set: setValue, dirty: !same(value, server), reset }
}

/** One Settings section: its heading, its groups, and its one Save. */
export function SectionFrame({
  title,
  children,
  dirty,
  busy,
  onSave,
  canSave = true,
  saveLabel = 'Save',
  idle = 'Saved',
}: {
  title: string
  children: ReactNode
  dirty: boolean
  busy: boolean
  onSave: () => void
  /** False while a box that must be filled is empty. */
  canSave?: boolean
  saveLabel?: string
  /** What the bar says while there is nothing to save. */
  idle?: string
}) {
  return (
    <section aria-label={title} className="rounded-2xl border border-border bg-card shadow-sm">
      <h2 className="border-b border-border px-5 py-3.5 text-lg font-semibold">{title}</h2>
      <div className="flex flex-col gap-7 p-5">{children}</div>
      <div data-sticky-actions className="sticky bottom-0 z-10 flex flex-wrap items-center gap-3 rounded-b-2xl border-t border-border bg-card px-5 py-3">
        <p className={cn('min-w-0 flex-1 text-sm', dirty ? 'font-medium text-foreground' : 'text-muted-foreground')} aria-live="polite">
          {dirty ? 'Not saved yet' : idle}
        </p>
        <Button disabled={!dirty || busy || !canSave} onClick={onSave}>
          {busy ? 'Saving…' : saveLabel}
        </Button>
      </div>
    </section>
  )
}

/** A few things under one small heading: at most three or four. */
export function Group({ title, children, aside }: { title: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-muted-foreground">{title}</h3>
        {aside}
      </div>
      {children}
    </div>
  )
}

/** A quiet "More" that opens the rarely changed boxes. */
export function More({ open, onToggle, children, label = 'More' }: { open: boolean; onToggle: () => void; children: ReactNode; label?: string }) {
  return (
    <>
      <button type="button" aria-expanded={open} onClick={onToggle} className="w-fit rounded-full border border-border bg-card px-3 py-1 text-sm font-medium hover:bg-accent">
        {open ? 'Less' : label}
      </button>
      {open && children}
    </>
  )
}

/**
 * Save a batch the careful way: ask what has to be asked, find out what the
 * save would set off at once (certificates given, photos removed) and ask
 * that too, then save. Resolves with the server's answer once it is saved,
 * and with null when it was not (declined, or it failed and said so).
 */
export function useCarefulSave(
  batch: StBatch,
  fresh: boolean,
): { save: (patch: BatchPatch, opts?: { done?: string; asks?: (Ask | null)[] }) => Promise<SaveAnswer | null>; busy: boolean } {
  const confirm = useConfirm()
  const write = useSaveBatch()
  const [checking, setChecking] = useState(false)
  const save = useCallback(
    async (patch: BatchPatch, opts: { done?: string; asks?: (Ask | null)[] } = {}) => {
      for (const ask of opts.asks ?? []) {
        if (ask && !(await confirm(ask))) return null
      }
      // Only these can give a certificate or remove a file; an older server knows neither.
      if (fresh && (patch.settings || patch.certificate || patch.status)) {
        setChecking(true)
        try {
          const ask = dryRunAsk(await dryRunBatch(batch.id, patch))
          if (ask && !(await confirm(ask))) return null
        } catch (e) {
          toast.error(sayError(e, 'We could not check what saving would do, so nothing was saved. Try again.'))
          return null
        } finally {
          setChecking(false)
        }
      }
      try {
        const answer = await write.mutateAsync({ id: batch.id, patch })
        const given = answer.issued > 0 ? ` ${answer.issued === 1 ? '1 certificate was given.' : `${answer.issued} certificates were given.`}` : ''
        if (opts.done) toast.success(`${opts.done}${given}`)
        return answer
      } catch (e) {
        toast.error(sayError(e, 'We could not save that.'))
        return null
      }
    },
    [batch.id, confirm, fresh, write],
  )
  return { save, busy: checking || write.isPending }
}

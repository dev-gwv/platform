import { createContext, use, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import type { StBatch } from '@ipc/contracts'
import { DraftRestoredBanner, useFormDraft } from '@/shared/hooks/use-form-draft'
import { Button } from '@/shared/ui/button'
import { useConfirm } from '@/shared/ui/confirm'
import { cn } from '@/shared/ui/cn'
import { dryRunBatch, useSaveBatch, type BatchPatch, type SaveAnswer } from '../../api-graduation'
import { carefulSave, type CarefulOpts } from './careful'
import { sayError } from './kit'
import { followServer, nothingTyped, same, typedFields, withTyped } from './logic'

/** What a section shows when boxes typed earlier were put back: when they were typed, and the two ways to close the line. */
export interface Kept {
  at: number | null
  /** Throw away what was typed: the form is the server's again. */
  discard: () => void
  dismiss: () => void
}

/**
 * A section's form. Each box follows the server until it is typed in, then
 * keeps what was typed -- through another section's save, the hourly sync, a
 * refetch -- until this section is saved (a save elsewhere used to wipe it).
 *
 * With `keep` (`draftKey`), the typed boxes are also kept on the device, by
 * person: leaving Settings by a menu link or the browser's Back, a refresh or
 * a closed tab no longer loses them. Opening the section again puts them back
 * over the server's form as it is by then, and says so (`kept`). Only the
 * boxes that were typed are kept, never the whole form, so nothing the server
 * changed meanwhile is written back by this section's Save.
 */
export function useDraft<T extends object>(server: T, keep: string | null = null): { value: T; set: (next: T | ((prev: T) => T)) => void; dirty: boolean; reset: () => void; kept: Kept } {
  const [base, setBase] = useState(server)
  const [value, setValue] = useState(server)
  const latest = useRef(server)
  latest.current = server
  if (!same(server, base)) {
    // The server moved. Follow it wherever nothing was typed.
    setValue(followServer(server, base, value))
    setBase(server)
  }
  const dirty = !same(value, server)
  const typed = useMemo(() => typedFields(value, server), [value, server])
  const stored = useFormDraft<Partial<T>>(keep, typed, (found) => setValue((now) => withTyped(now, found)), { isBlank: nothingTyped })
  const { clear, restoredAt, dismissRestored } = stored
  // What was kept is already what the server holds (saved from another device, say): there is nothing to bring back.
  const stale = restoredAt !== null && !dirty
  useEffect(() => {
    if (stale) clear()
  }, [stale, clear])
  // After this section's own save: back to following the server (which may have tidied what was typed).
  const reset = useCallback(() => {
    setValue(latest.current)
    clear()
  }, [clear])
  return { value, set: setValue, dirty, reset, kept: { at: dirty ? restoredAt : null, discard: reset, dismiss: dismissRestored } }
}

/**
 * How a section tells Settings that it holds something typed and not saved,
 * so the rail can mark it and the page can ask before another tab or batch
 * takes the section off the screen.
 */
export const UnsavedContext = createContext<((key: string, unsaved: boolean) => void) | null>(null)

/** One Settings section: its heading, its groups, and its one Save. */
export function SectionFrame({
  title,
  children,
  dirty,
  unsaved = dirty,
  busy,
  onSave,
  canSave = true,
  saveLabel = 'Save',
  idle = 'Saved',
  kept,
}: {
  title: string
  children: ReactNode
  dirty: boolean
  /** Something was typed here and is not saved. The same as `dirty`, unless Save is also offered with nothing typed. */
  unsaved?: boolean
  busy: boolean
  onSave: () => void
  /** False while a box that must be filled is empty. */
  canSave?: boolean
  saveLabel?: string
  /** What the bar says while there is nothing to save. */
  idle?: string
  /** Boxes typed on an earlier visit were put back: said once at the top, with a way to start fresh. */
  kept?: Kept
}) {
  const report = use(UnsavedContext)
  useEffect(() => {
    report?.(title, unsaved)
    return () => {
      report?.(title, false)
    }
  }, [report, title, unsaved])
  return (
    <section aria-label={title} className="rounded-2xl border border-border bg-card shadow-sm">
      <h2 className="border-b border-border px-5 py-3.5 text-lg font-semibold">{title}</h2>
      <div className="flex flex-col gap-7 p-5">
        {kept && <DraftRestoredBanner at={kept.at} onDiscard={kept.discard} onDismiss={kept.dismiss} />}
        {children}
      </div>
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
export function useCarefulSave(batch: StBatch, fresh: boolean): { save: (patch: BatchPatch, opts?: CarefulOpts) => Promise<SaveAnswer | null>; busy: boolean } {
  const confirm = useConfirm()
  const write = useSaveBatch()
  const [checking, setChecking] = useState(false)
  const save = useCallback(
    (patch: BatchPatch, opts: CarefulOpts = {}) =>
      carefulSave(
        {
          fresh,
          confirm,
          dryRun: (p) => dryRunBatch(batch.id, p),
          write: (p) => write.mutateAsync({ id: batch.id, patch: p }),
          ok: toast.success,
          bad: (e, fallback) => toast.error(sayError(e, fallback)),
          checking: setChecking,
        },
        patch,
        opts,
      ),
    [batch.id, confirm, fresh, write],
  )
  return { save, busy: checking || write.isPending }
}

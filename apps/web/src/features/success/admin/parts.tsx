import { useCallback, type ReactNode } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { toast } from 'sonner'
import { cn } from '@/shared/ui/cn'
import type { Tone } from './week'

/**
 * Small pieces the tracker's admin screens share (0344): the jump to another
 * tab by its address, the tones of a step, a section's card.
 */

/**
 * Tabs and their filters live in the address: `go({ tab: 'students', show: 'ready' })`; null takes a key off.
 * A jump is a step Back can undo; `replace` is for a tab pressed in place.
 */
export function useGo(): (params: Record<string, string | null>, how?: { replace?: boolean }) => void {
  const navigate = useNavigate()
  return useCallback(
    (params, how) => {
      void navigate({
        to: '.',
        search: (prev: Record<string, unknown>) => {
          const out = { ...prev }
          for (const [k, v] of Object.entries(params)) {
            if (v) out[k] = v
            else delete out[k]
          }
          return out
        },
        replace: how?.replace ?? false,
      } as never)
    },
    [navigate],
  )
}

/** Neutral by default; green = done; amber = the one next thing; red only for a real problem. */
export const TONE_BOX: Record<Tone, string> = {
  green: 'border-tone-green/30 bg-tone-green-soft/40',
  amber: 'border-tone-amber/50 bg-tone-amber-soft/50',
  neutral: 'border-border bg-card',
  red: 'border-tone-rose/40 bg-tone-rose-soft/50',
}
export const TONE_TILE: Record<Tone, 'green' | 'amber' | 'muted' | 'rose'> = {
  green: 'green',
  amber: 'amber',
  neutral: 'muted',
  red: 'rose',
}
export const TONE_WORD: Record<Tone, string> = {
  green: 'text-tone-green',
  amber: 'text-tone-amber',
  neutral: 'text-muted-foreground',
  red: 'text-tone-rose',
}

export function Panel({ className, children }: { className?: string; children: ReactNode }) {
  return <section className={cn('rounded-2xl border border-border bg-card shadow-sm', className)}>{children}</section>
}

/** A small word in a pill: "Not paid", "by hand". */
export function Pill({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-xs font-medium',
        tone === 'neutral' ? 'border-border bg-muted text-muted-foreground' : cn(TONE_BOX[tone], TONE_WORD[tone]),
      )}
    >
      {children}
    </span>
  )
}

/** Copy words and say so; a browser that will not copy says that instead. */
export async function copyWords(text: string, done: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
    toast.success(done)
  } catch {
    toast.error('Your browser did not let us copy that. Select the text and copy it by hand.')
  }
}

/** A labelled box in a dialog. */
export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="space-y-1">
      <span className="block text-sm font-medium">{label}</span>
      {children}
    </div>
  )
}

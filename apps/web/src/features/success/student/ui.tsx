import { useEffect, useState, type ReactNode } from 'react'
import * as AlertDialog from '@radix-ui/react-alert-dialog'
import { Mail, MessageCircle, type LucideIcon } from 'lucide-react'
import type { StStudentState } from '@ipc/contracts'
import { cn } from '@/shared/ui/cn'
import { coachLink } from './coach'
import { W } from './words'

/**
 * The student app's few shapes, in one place: a phone's thumb needs 44 px and
 * more, and every button is a filled or bordered box (never grey words alone).
 */
export const CARD = 'rounded-2xl border border-border bg-card p-4 shadow-sm'
const BIG = 'flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl px-4 text-center text-[16px] font-semibold leading-tight'
export const PRIMARY = cn(BIG, 'bg-tone-blue text-white active:opacity-90 disabled:opacity-50')
export const OUTLINE = cn(BIG, 'border border-border bg-card text-foreground active:bg-muted disabled:opacity-50')
/** A quiet second action: still a box you can see, just lighter. */
export const QUIET = 'inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-border bg-card px-3.5 text-[15px] font-medium text-foreground active:bg-muted'
/**
 * A sheet's Close in the student app: the shared one is a bare 24 px icon,
 * right for a mouse; a thumb gets 44 px and a box it can see. In px, since
 * the app's root is 14 px.
 */
export const CLOSE_44 = 'flex size-[44px] items-center justify-center border border-border bg-card p-0'
export const EYEBROW = 'text-[13px] font-semibold uppercase tracking-[0.08em] text-muted-foreground'

/** The time, kept fresh: "Today 8 pm · in 2 hours" must not sit still on an open screen. */
export function useNow(everyMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const tick = () => setNow(Date.now())
    const id = window.setInterval(tick, everyMs)
    document.addEventListener('visibilitychange', tick)
    return () => {
      window.clearInterval(id)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [everyMs])
  return now
}

/** A tile with an icon, in one of the tones. */
const TILE = {
  blue: 'bg-tone-blue-soft text-tone-blue',
  green: 'bg-tone-green-soft text-tone-green',
  amber: 'bg-tone-amber-soft text-tone-amber',
  violet: 'bg-tone-violet-soft text-tone-violet',
  muted: 'bg-muted text-muted-foreground',
  solid: 'bg-tone-blue text-white',
} as const
export type TileTone = keyof typeof TILE

export function Tile({ icon: Icon, tone = 'muted', className }: { icon: LucideIcon; tone?: TileTone; className?: string }) {
  return (
    <span className={cn('flex size-[44px] shrink-0 items-center justify-center rounded-xl', TILE[tone], className)} aria-hidden>
      <Icon className="size-5" />
    </span>
  )
}

/**
 * "Message your coach": WhatsApp with a sentence already typed, else an
 * email. With neither set for the batch there is no button at all.
 */
export function CoachButton({
  s,
  about,
  label = W.common.coach,
  className = QUIET,
  fallbackEmail,
  children,
}: {
  s: Pick<StStudentState, 'me' | 'batch_name' | 'help'>
  /** What the message goes on to say after "Hi, I am ... from Batch 7". */
  about: string
  label?: string
  className?: string
  fallbackEmail?: string | null
  children?: ReactNode
}) {
  const link = coachLink(s, about, fallbackEmail)
  if (!link) return null
  const Icon = link.by === 'whatsapp' ? MessageCircle : Mail
  return (
    <a href={link.href} target="_blank" rel="noreferrer" className={className}>
      {children ?? (
        <>
          <Icon className="size-[18px] shrink-0" aria-hidden /> {label}
        </>
      )}
    </a>
  )
}

/**
 * "In Zoom, keep your name as Priya Nair. That is how you are counted." With
 * no name of their own yet, the same advice with none in it: the list's
 * "Student 2210" is never shown as theirs, least of all as the name to keep.
 */
export function ZoomNameLine({ name, className }: { name: string | null; className?: string }) {
  return (
    <p className={className}>
      {name ? (
        <>
          {W.next.zoomName.before}
          <strong className="font-semibold">{name}</strong>
          {W.next.zoomName.after}
        </>
      ) : (
        W.next.zoomNoName
      )}
    </p>
  )
}

/** The journey's ring: how far along the way to graduating. */
export function Ring({ pct, label, sub, className }: { pct: number; label: string; sub: string; className?: string }) {
  const r = 44
  const c = 2 * Math.PI * r
  return (
    <div className={cn('relative size-[104px] shrink-0', className)} role="img" aria-label={sub}>
      <svg viewBox="0 0 104 104" className="size-full -rotate-90" aria-hidden>
        <circle cx="52" cy="52" r={r} fill="none" stroke="currentColor" strokeOpacity={0.22} strokeWidth="9" />
        <circle
          cx="52"
          cy="52"
          r={r}
          fill="none"
          stroke="currentColor"
          strokeWidth="9"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - Math.max(0, Math.min(100, pct)) / 100)}
          className="transition-[stroke-dashoffset] duration-700"
        />
      </svg>
      <div className="absolute inset-0 flex items-center justify-center px-3 text-center">
        <span className="text-[21px] font-bold leading-none tracking-tight" aria-hidden>
          {label}
        </span>
      </div>
    </div>
  )
}

/** A small certificate drawn in CSS: no canvas and no fonts on Home. */
export function MiniCertificate({ name, className }: { name: string; className?: string }) {
  return (
    <div className={cn('flex aspect-[1.414] w-[104px] shrink-0 flex-col items-center justify-center rounded-md border-[3px] border-double border-[#b8892b] bg-[#fbf7ee] px-2 text-center shadow-md', className)} aria-hidden>
      <span className="h-[3px] w-8 rounded-full bg-[#b8892b]" />
      <span className="mt-1.5 max-w-full truncate font-serif text-[11px] font-semibold italic leading-tight text-[#1f2937]">{name}</span>
      <span className="mt-1 h-[2px] w-12 rounded-full bg-[#1f2937]/25" />
      <span className="mt-0.5 h-[2px] w-9 rounded-full bg-[#1f2937]/25" />
      <span className="mt-1.5 size-3 rounded-full border-2 border-[#b8892b] bg-[#b8892b]/25" />
    </div>
  )
}

/**
 * A question before something that cannot be undone, sized for a thumb: the
 * studio's own confirm has 32 px buttons, which is right for a mouse and too
 * small here. The same dialog underneath, so focus and Escape behave alike.
 */
export function Ask({
  open,
  title,
  note,
  yes,
  no = W.common.cancel,
  onYes,
  onNo,
}: {
  open: boolean
  title: string
  note?: string
  yes: string
  no?: string
  onYes: () => void
  onNo: () => void
}) {
  return (
    <AlertDialog.Root open={open} onOpenChange={(o) => !o && onNo()}>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="ipc-overlay fixed inset-0 z-50 bg-black/40" />
        <AlertDialog.Content className="ipc-dialog fixed left-1/2 top-1/2 z-50 w-[92vw] max-w-[400px] -translate-x-1/2 -translate-y-1/2 space-y-3 rounded-2xl border border-border bg-card p-5 shadow-lg">
          <AlertDialog.Title className="text-[18px] font-semibold leading-snug">{title}</AlertDialog.Title>
          {note ? <AlertDialog.Description className="text-[15px] text-muted-foreground">{note}</AlertDialog.Description> : <AlertDialog.Description className="sr-only">{title}</AlertDialog.Description>}
          <div className="space-y-2.5 pt-1">
            <AlertDialog.Action asChild>
              <button type="button" className={PRIMARY} onClick={onYes}>
                {yes}
              </button>
            </AlertDialog.Action>
            <AlertDialog.Cancel asChild>
              <button type="button" className={OUTLINE}>
                {no}
              </button>
            </AlertDialog.Cancel>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  )
}

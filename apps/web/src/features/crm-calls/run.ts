import type { CallQueueItem, LeadStrip } from '@ipc/contracts'
import type { ToneName } from '@/shared/ui/tones'

/**
 * Today's calls, one after another (CRM step 2). The pure parts: the chip on
 * each row, the header's line, and which row a run dials next.
 */

const IST = 330 * 60_000
const istDay = (t: number) => new Date(t + IST).toISOString().slice(0, 10)
const dayGap = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000)

/** "5 pm", "5:30 pm" in India time. */
export function istTime(iso: string): string {
  const d = new Date(Date.parse(iso) + IST)
  const h = d.getUTCHours()
  const m = d.getUTCMinutes()
  const h12 = h % 12 === 0 ? 12 : h % 12
  return `${h12}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'am' : 'pm'}`
}

/**
 * The reason chip, in the approved picture's words and tones: rose when it
 * is late, amber when due today, blue for a new enquiry, slate for "try
 * again", green when it is simply ready to call. The queue (0201) decides the
 * order; this only says it.
 */
export function reasonChip(
  item: Pick<CallQueueItem, 'priority' | 'follow_up_at' | 'reason'>,
  now: Date = new Date(),
): { label: string; tone: ToneName } {
  const p = item.priority
  const late = item.follow_up_at ? dayGap(istDay(Date.parse(item.follow_up_at)), istDay(now.getTime())) : 0
  if (p >= 120) {
    return late > 0 ? { label: `Overdue ${late} day${late === 1 ? '' : 's'}`, tone: 'rose' } : { label: 'Call back now', tone: 'amber' }
  }
  if (p > 100) {
    const n = late > 0 ? late : p - 100
    return { label: `Overdue ${n} day${n === 1 ? '' : 's'}`, tone: 'rose' }
  }
  if (p === 80) return { label: item.follow_up_at ? `Due today ${istTime(item.follow_up_at)}` : 'Due today', tone: 'amber' }
  if (p === 75) return { label: 'New, never called', tone: 'blue' }
  if (p === 65) return { label: 'Never called', tone: 'blue' }
  if (p === 60) return { label: 'Quote gone quiet', tone: 'green' }
  if (p === 55) return { label: 'Try again', tone: 'slate' }
  return { label: 'Ready to call', tone: 'green' }
}

/** "18 of 40 calls done · 11 spoke to · 2 quotes sent · 1 booked today". */
export function headerLine(s: Pick<LeadStrip, 'calls_today' | 'call_target' | 'spoke_today' | 'quotes_sent_today' | 'booked_today'>): string {
  return [
    `${s.calls_today} of ${s.call_target} calls done`,
    `${s.spoke_today} spoke to`,
    `${s.quotes_sent_today} ${s.quotes_sent_today === 1 ? 'quote' : 'quotes'} sent`,
    `${s.booked_today} booked today`,
  ].join(' · ')
}

/** The bar under it, 0-100. */
export function callShare(s: Pick<LeadStrip, 'calls_today' | 'call_target'>): number {
  return s.call_target > 0 ? Math.min(100, Math.round((s.calls_today / s.call_target) * 100)) : 0
}

/**
 * The next row a run dials: the first one after `current` (or from the top)
 * that this run has not handled yet and has a number. The list reorders as
 * calls are saved, so "after" is by what is handled, not by position alone.
 */
export function nextInRun(
  items: readonly Pick<CallQueueItem, 'id' | 'phone'>[],
  handled: ReadonlySet<string>,
): string | null {
  for (const it of items) {
    if (!handled.has(it.id) && it.phone) return it.id
  }
  return null
}

/** A run kept across a reload of the tab (sessionStorage; nice to have, never required). */
export interface CallRun {
  current: string | null
  handled: string[]
}

const KEY = 'calls-run'

export function loadRun(): CallRun | null {
  try {
    const raw = globalThis.sessionStorage?.getItem(KEY)
    if (!raw) return null
    const v = JSON.parse(raw) as Partial<CallRun>
    if (!Array.isArray(v.handled)) return null
    return { current: typeof v.current === 'string' ? v.current : null, handled: v.handled.filter((x) => typeof x === 'string') }
  } catch {
    return null
  }
}

export function saveRun(run: CallRun | null): void {
  try {
    if (run) globalThis.sessionStorage?.setItem(KEY, JSON.stringify(run))
    else globalThis.sessionStorage?.removeItem(KEY)
  } catch {
    // Private windows and blocked storage: the run just does not survive a reload.
  }
}

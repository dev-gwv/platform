import type { TermsSend } from '@ipc/contracts'

export type SendStage = 'signed' | 'opened' | 'waiting' | 'lapsed' | 'stopped'

const when = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })
const at = (iso: string) => when.format(new Date(iso))

/** Where one person's copy stands, in one line. */
export function sendState(s: TermsSend, now = Date.now()): { stage: SendStage; line: string } {
  if (s.signed_at) return { stage: 'signed', line: `Signed by ${s.signed_name ?? s.client_name} · ${at(s.signed_at)}${s.signed_here ? ' · in person' : ''}` }
  if (s.stopped_at) return { stage: 'stopped', line: 'Link stopped' }
  if (new Date(s.expires_at).getTime() <= now) return { stage: 'lapsed', line: 'The link has run out. Send again to open it.' }
  if (s.email_error) return { stage: 'waiting', line: `The email did not go: ${s.email_error}` }
  if (s.views > 0 && s.last_viewed_at) return { stage: 'opened', line: `Opened ${s.views === 1 ? 'once' : `${s.views} times`} · ${at(s.last_viewed_at)}` }
  return { stage: 'waiting', line: `${s.emailed_at ? 'Emailed' : 'Link made'} ${at(s.emailed_at ?? s.created_at)} · not opened yet` }
}

export interface SendGroup {
  first: TermsSend
  others: TermsSend[]
}
/** Everyone signing the same words, together; newest first, as the server sends them. */
export function groupSends(all: readonly TermsSend[]): SendGroup[] {
  const ids = new Set(all.map((s) => s.id))
  const roots = all.filter((s) => !s.copy_of || !ids.has(s.copy_of))
  return roots.map((first) => ({ first, others: all.filter((s) => s.copy_of === first.id).reverse() }))
}

export type SentFilter = 'all' | 'waiting' | 'signed'
export const inFilter = (s: TermsSend, f: SentFilter): boolean => f === 'all' || (f === 'signed' ? !!s.signed_at : !s.signed_at && !s.stopped_at)

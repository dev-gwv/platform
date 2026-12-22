import type { StStudentAssignment } from '@ipc/contracts'
import { W } from './words'

/**
 * What can be checked before a single byte is uploaded, is: how many files,
 * how big together, the link, the answer. A send is never refused after
 * minutes of uploading for something the phone already knew.
 */
export const MAX_FILE_BYTES = 8 * 1024 * 1024
/** The server takes 40 MB a send. */
export const MAX_SEND_BYTES = 40 * 1024 * 1024

export interface Picks {
  files: number
  bytes: number
  /** Photos still being made small. */
  busy: number
  link: 'none' | 'ok' | 'bad'
  note: boolean
}

type Asks = Pick<StStudentAssignment, 'photos_min' | 'photos_max' | 'link_rule' | 'text_rule'>

/** Why Send is not ready yet, in one line; null when it is. */
export function sendHint(a: Asks, p: Picks): string | null {
  if (p.busy > 0) return W.send.preparing
  if (p.files > a.photos_max && a.photos_max > 0) return W.send.full(a.photos_max)
  if (p.files < a.photos_min) return W.send.morePhotos(a.photos_min - p.files)
  if (p.link === 'bad') return W.send.linkBad
  if (a.link_rule === 'required' && p.link !== 'ok') return W.send.needLink
  if (a.text_rule === 'required' && !p.note) return W.send.needAnswer
  if (p.files === 0 && p.link !== 'ok' && !p.note) return W.send.atLeastOne
  if (p.bytes > MAX_SEND_BYTES) return W.send.totalTooBig
  return null
}

/** How many more files may be picked now, counting the ones still being made small. */
export const roomFor = (a: Pick<StStudentAssignment, 'photos_max'>, p: Pick<Picks, 'files' | 'busy'>): number => Math.max(0, a.photos_max - p.files - p.busy)

/** What was typed and not sent yet, kept on the phone per assignment until it is Sent. */
export interface Draft {
  link: string
  note: string
}
const draftKey = (assignmentId: string) => `success-draft:${assignmentId}`

export function readDraft(assignmentId: string): Draft | null {
  try {
    const raw = localStorage.getItem(draftKey(assignmentId))
    if (!raw) return null
    const v = JSON.parse(raw) as Partial<Draft>
    return { link: typeof v.link === 'string' ? v.link : '', note: typeof v.note === 'string' ? v.note : '' }
  } catch {
    return null
  }
}

export function writeDraft(assignmentId: string, d: Draft): void {
  try {
    if (d.link.trim() || d.note.trim()) localStorage.setItem(draftKey(assignmentId), JSON.stringify({ link: d.link.slice(0, 2000), note: d.note.slice(0, 2000) }))
    else localStorage.removeItem(draftKey(assignmentId))
  } catch {
    /* a private window: the draft lasts as long as the page */
  }
}

export function clearDraft(assignmentId: string): void {
  try {
    localStorage.removeItem(draftKey(assignmentId))
  } catch {
    /* nothing kept */
  }
}

/** A new id for a press of Send; the same one goes again on a retry. */
export function newSendId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  // An old in-app browser: the same shape, made by hand.
  const hex = (n: number) => Array.from({ length: n }, () => Math.floor(Math.random() * 16).toString(16)).join('')
  return `${hex(8)}-${hex(4)}-4${hex(3)}-${'89ab'[Math.floor(Math.random() * 4)]}${hex(3)}-${hex(12)}`
}

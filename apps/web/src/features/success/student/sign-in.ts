/**
 * The small rules of the sign-in screen, pure so they can be tested: what a
 * typed or pasted number means, which step the screen is on, where a link
 * was heading, and what a join code looks like.
 */

/**
 * The ten digits of whatever was typed or pasted: "+91 98765 43210",
 * "098765 43210" and "9876543210" are one number. The box asks on every key,
 * so eleven digits that start with 91 are kept as they are: cut to ten, a
 * country code typed in front became the start of another, valid-looking
 * number, and the real last two digits were thrown away.
 */
export function mobileDigits(raw: string): string {
  const d = raw.replace(/\D/g, '').replace(/^0+/, '')
  if (d.startsWith('91')) {
    if (d.length >= 12) return d.slice(2, 12)
    // The twelfth digit decides: it is the country code and ten digits, or one digit too many.
    if (d.length === 11) return d
  }
  return d.slice(0, 10)
}

/** As it is shown in the box: "98765 43210". */
export const mobileShown = (digits: string): string => (digits.length > 5 ? `${digits.slice(0, 5)} ${digits.slice(5)}` : digits)

/** `typing`: fewer than ten digits, or "91" and nine of the ten. `bad`: ten digits that are not an Indian mobile. */
export function mobileState(digits: string): 'empty' | 'typing' | 'ready' | 'bad' {
  if (!digits) return 'empty'
  if (digits.length < 10 || (digits.length === 11 && digits.startsWith('91'))) return 'typing'
  return /^[6-9]\d{9}$/.test(digits) ? 'ready' : 'bad'
}

/**
 * Is the one line under the box due? For ten digits that are not an Indian
 * mobile, and for eleven. Eleven is "91" and nine of the ten for someone
 * typing the country code (the line is gone at their next key), and one key
 * too many for a number that itself begins with 91: there Continue stays
 * off, and without the line nothing on the screen said why.
 */
export const mobileHint = (digits: string): boolean => mobileState(digits) === 'bad' || digits.length > 10

/** A batch as the sign-in names it. */
export interface SignInBatch {
  batch_id: string
  batch_name: string
  program_name: string
}

/** What the sign-in screen holds: the number, and what the server asked next. */
export interface SignInScreen {
  digits: string
  name: string
  /** More than one batch knows the number: which? */
  batches: SignInBatch[] | null
  /** The batch whose name step is on: a new number joining it, or (`known`) a student of it already. */
  joining: SignInBatch | null
  /**
   * The number is a student's already; the list that brought them in had no
   * name for them. They are asked who they are, not whether they want to join.
   */
  known: boolean
  error: string | null
}

export const SIGN_IN_START: SignInScreen = { digits: '', name: '', batches: null, joining: null, known: false, error: null }

export type SignInEvent =
  | { type: 'number'; raw: string }
  | { type: 'name'; raw: string }
  | { type: 'sending' }
  | { type: 'which'; batches: SignInBatch[] }
  | { type: 'who'; batch: SignInBatch; known?: boolean }
  | { type: 'failed'; message: string }
  | { type: 'another' }

export function signInScreen(s: SignInScreen, e: SignInEvent): SignInScreen {
  switch (e.type) {
    case 'number':
      return { ...s, digits: mobileDigits(e.raw), error: null }
    case 'name':
      return { ...s, name: e.raw }
    case 'sending':
      return { ...s, error: null }
    case 'which':
      return { ...s, joining: null, known: false, batches: e.batches }
    case 'who':
      return { ...s, batches: null, joining: e.batch, known: e.known === true }
    case 'failed':
      return { ...s, error: e.message }
    case 'another':
      // "Use another number" is for a number typed wrong: the box comes back empty, so the wrong one can never be sent again by itself.
      return SIGN_IN_START
  }
}

/** The step on screen: the name of a new student, which batch, or the number. */
export const signInStep = (s: Pick<SignInScreen, 'batches' | 'joining'>): 'name' | 'batch' | 'number' => (s.joining ? 'name' : s.batches ? 'batch' : 'number')

/** A join code from `?j=`: letters and digits only, as the server stores it; null when it is not one. */
export function joinCodeOf(raw: string | null | undefined): string | null {
  const code = (raw ?? '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '')
  return code.length >= 4 && code.length <= 40 ? code : null
}

/**
 * What the `?j=` of the address is. `none`: the plain address. `batch`: a
 * batch's link (or one whose batch is still being read). `dead`: a link that
 * is no batch's any more -- its batch was archived, **New link** replaced
 * it, or what is left of it is not a code at all. A dead link is never the
 * plain address by another name: to the server a code no batch has is no
 * code, so a number typed under it would be offered whatever batch the plain
 * address takes ("You are joining Batch 7"), on a link that was sent for
 * another one. The screen says the link no longer works, and stops.
 *
 * `noBatch`: the server was asked whose link this is and answered "nobody's".
 */
export function openedLink(jParam: string | null | undefined, noBatch: boolean): 'none' | 'batch' | 'dead' {
  if (!(jParam ?? '').trim()) return 'none'
  return noBatch || joinCodeOf(jParam) === null ? 'dead' : 'batch'
}

/**
 * "Already a student? Sign in", pressed on a link that no longer works, is a
 * sign-in and nothing more. A number no batch knows is answered there with
 * "What is your name?" to join whatever batch the plain address takes: that
 * is not offered to someone who came for another batch and said they are a
 * student already (a graduate of an archived batch is the usual one). They
 * are told the number was not found. `known`: a student already, whose list
 * had no name for them -- that question is theirs to answer.
 */
export const offersAnotherBatch = (answer: { status: string; known?: boolean }, fromOldLink: boolean): boolean =>
  fromOldLink && answer.status === 'name' && answer.known !== true

/** Where a link was heading before it met the sign-in page: only ever a page of the student app. */
export function safeNext(raw: string | null | undefined): string | null {
  if (!raw) return null
  if (!/^\/success\/app(\/[A-Za-z0-9\-_/]*)?$/.test(raw) || raw.includes('//')) return null
  return raw
}

/**
 * A name as it is sent: spaces tidied, and what cannot be seen taken out (a
 * pasted name can carry a text-direction mark). The server's own rule, so the
 * box never refuses a name the server would take.
 */
export { tidyName } from '@ipc/domain'

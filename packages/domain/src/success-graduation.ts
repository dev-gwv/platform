import { isPlaceholderName } from './success-roster'

/**
 * Graduating from a Success Tracker batch (owner, 22 Dec: "once they upload
 * all the assignment, they will be graduated ... they will be given
 * certificates"). The rule is the batch's own and every part can be changed;
 * by default it is the owner's sentence -- every assignment sent, nothing
 * else asked. Pure: the API, the student app and the admin screens call this.
 */

export interface GraduationRule {
  /**
   * What makes an assignment count: `sent` = sent and not waiting on a redo
   * (the owner's rule); `passed` = the AI or a mentor has passed it.
   */
  work: 'sent' | 'passed'
  /** How many assignments may be missing. 0 = every one. */
  may_miss: number
  /** The least share of the lives they must have come to, 0-100. 0 = attendance is not asked. */
  min_attendance_pct: number
  /** Only students marked paid get the certificate; the others wait for the admin. */
  paid_only: boolean
  /** Certificates are given by themselves the moment the rule is met. */
  auto_issue: boolean
}

// The owner's sentence has no condition: every student who sends everything graduates, paid list or not.
export const DEFAULT_GRADUATION_RULE: GraduationRule = { work: 'sent', may_miss: 0, min_attendance_pct: 0, paid_only: false, auto_issue: true }

const int = (v: unknown, lo: number, hi: number, dflt: number): number => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : dflt
}

/** A stored rule with every missing or broken value set to its default. */
export function graduationRule(raw: unknown): GraduationRule {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const d = DEFAULT_GRADUATION_RULE
  return {
    work: r['work'] === 'passed' ? 'passed' : 'sent',
    may_miss: int(r['may_miss'], 0, 60, d.may_miss),
    min_attendance_pct: int(r['min_attendance_pct'], 0, 100, d.min_attendance_pct),
    paid_only: typeof r['paid_only'] === 'boolean' ? r['paid_only'] : d.paid_only,
    auto_issue: typeof r['auto_issue'] === 'boolean' ? r['auto_issue'] : d.auto_issue,
  }
}

/**
 * Where one assignment stands for one student. `checking`: sent, and the AI
 * has not answered yet -- it counts in what the student sees, but no
 * certificate is given while a check is still running (its answer may be
 * "send it again").
 */
export type WorkState = 'none' | 'checking' | 'sent' | 'redo' | 'passed'

/** A send's status as the database holds it, as a WorkState. */
export function workStateOf(status: string | null | undefined): WorkState {
  if (!status) return 'none'
  if (status === 'passed') return 'passed'
  if (status === 'needs_redo') return 'redo'
  if (status === 'submitted' || status === 'ai_checking') return 'checking'
  return 'sent'
}

export interface GraduationInput {
  /** Every assignment of the batch, in the order students meet them. */
  work: ReadonlyArray<{ id: string; state: WorkState }>
  /** Lives they came to, of the lives that count for them so far (attendance in, and they had joined). */
  attended: number
  lives: number
  /** On the paid list. */
  paid?: boolean
  /**
   * The course has run: every mission the batch plans has been made and its
   * live class is over (or the batch is marked finished). Left out = true.
   * Nobody graduates from a course still going, however much they have sent.
   */
  course_done?: boolean
  /** The studio has looked at and saved the certificate's design. Left out = true. */
  design_saved?: boolean
  /**
   * The student has a name of their own. False while their row still holds
   * the stand-in a list wrote for a missing one ("Student 2210"): a
   * certificate is never printed under that. Left out = true.
   */
  named?: boolean
}

export interface Graduation {
  /** Assignments in the batch, and how many of them count as done under the rule. */
  total: number
  done: number
  /** How many of them they need: total less the ones they may miss. */
  needed: number
  /** Assignments still to do before they graduate (0 once there are enough). */
  left: number
  /** The ones not done yet, in order: what to show as "left to send". */
  missing: string[]
  attendance_pct: number
  attendance_ok: boolean
  /** Everything the rule asks is met. A batch with no assignment at all graduates nobody. */
  ready: boolean
  /** Sends the AI is still checking: no certificate is given while there are any. */
  checking: number
  /**
   * The work is done but the certificate waits: the course is still running,
   * a check is still running, attendance is short, the student has no name
   * yet, the student is not on the paid list, the certificate has not been
   * designed, or the coach gives them by hand.
   */
  blocked: 'course' | 'checking' | 'attendance' | 'name' | 'unpaid' | 'design' | 'coach' | null
  /** 0-100: how far along the way to graduating. */
  pct: number
}

const counts = (state: WorkState, rule: GraduationRule): boolean =>
  rule.work === 'passed' ? state === 'passed' : state === 'sent' || state === 'checking' || state === 'passed'

export function graduationOf(rule: GraduationRule, input: GraduationInput): Graduation {
  const total = input.work.length
  const missing = input.work.filter((w) => !counts(w.state, rule)).map((w) => w.id)
  const done = total - missing.length
  // At least one is always asked, so "may miss 5" on a five-mission course cannot shut everyone out.
  const needed = total > 0 ? Math.max(1, total - rule.may_miss) : 0
  const left = Math.max(0, needed - done)
  const checking = input.work.filter((w) => w.state === 'checking').length
  const attendance_pct = input.lives > 0 ? Math.min(100, Math.floor((input.attended / input.lives) * 100)) : 0
  const attendance_ok = rule.min_attendance_pct <= 0 || attendance_pct >= rule.min_attendance_pct
  const workDone = total > 0 && needed > 0 && left === 0
  const courseDone = input.course_done !== false
  const ready = workDone && attendance_ok && courseDone && checking === 0
  const blocked: Graduation['blocked'] = !workDone
    ? null
    : !courseDone
      ? 'course'
      : checking > 0
        ? 'checking'
        : !attendance_ok
          ? 'attendance'
          : // Who they are comes before the studio's own conditions: marking a nameless student paid must not promise a certificate.
            input.named === false
            ? 'name'
            : rule.paid_only && input.paid === false
              ? 'unpaid'
              : input.design_saved === false
                ? 'design'
                : !rule.auto_issue
                  ? 'coach'
                  : null
  return {
    total,
    done,
    needed,
    left,
    missing,
    attendance_pct,
    attendance_ok,
    ready,
    checking,
    blocked,
    pct: needed > 0 ? Math.min(100, Math.floor((Math.min(done, needed) / needed) * 100)) : 0,
  }
}

/** The rule in one plain sentence, for the student and for Settings. */
export function graduationWords(rule: GraduationRule): string {
  const what = rule.work === 'passed' ? 'pass' : 'send'
  const many = rule.may_miss > 0 ? `all but ${rule.may_miss} of the assignments` : 'every assignment'
  const lives = rule.min_attendance_pct > 0 ? ` and come to ${rule.min_attendance_pct}% of the lives` : ''
  return `To graduate, ${what} ${many}${lives}.`
}

// ── The certificate's number and its public code ────────────────────────

/** "IPC-0042": a short prefix from the program's name and the count, padded. */
export function certificateNumber(programName: string, seq: number): string {
  const letters = programName
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((w) => w[0]!.toUpperCase())
    .join('')
    .slice(0, 4)
  return `${letters || 'C'}-${String(Math.max(1, Math.round(seq))).padStart(4, '0')}`
}

/** No 0/O, 1/I/L: a code someone reads off a printed certificate and types. */
export const CERT_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'

/** A code as it is stored and looked up: upper case, only its own letters. */
export function normalCertCode(raw: string): string | null {
  const s = raw.toUpperCase().replace(/[^A-Z0-9]/g, '')
  return s.length >= 8 && s.length <= 16 && [...s].every((c) => CERT_CODE_ALPHABET.includes(c)) ? s : null
}

/** Where a student stands on the way, for the admin's list. */
export type GraduationStage = 'graduated' | 'taken_back' | 'ready' | 'close' | 'on_way' | 'behind'

/**
 * `graduated` holds a certificate; `taken_back` held one an admin took back
 * (only the admin can give it back, so it is never counted as ready); `ready`
 * meets the rule and waits for the certificate; `close` has one or two
 * assignments left; `behind` has an open assignment past its deadline.
 */
export function graduationStage(
  g: Pick<Graduation, 'ready' | 'left'>,
  certificate: 'held' | 'taken_back' | null,
  overdue: number,
): GraduationStage {
  if (certificate === 'held') return 'graduated'
  if (certificate === 'taken_back') return 'taken_back'
  if (g.ready) return 'ready'
  if (overdue > 0) return 'behind'
  return g.left > 0 && g.left <= 2 ? 'close' : 'on_way'
}

/**
 * A name as it is stored: no control characters, spaces tidied, and nothing
 * that cannot be seen (a text-direction mark a paste brought along, a soft
 * hyphen, a blank "letter") -- but for the two joiners, which are part of how
 * some names are spelt in Indian scripts and Urdu; `validPrintedName` says
 * where those may stand. One rule for the server and for the box a name is
 * typed in, so nobody is refused on their phone for something they cannot see.
 */
export const tidyName = (raw: string): string =>
  raw
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b\u2028\u2029\ufeff]/g, ' ')
    .replace(/(?![\u200c\u200d])\p{Default_Ignorable_Code_Point}/gu, '')
    .replace(/\s+/g, ' ')
    .trim()

/**
 * A name as it is printed on a certificate: spaces tidied, and a name typed
 * all in capitals or all in small letters given its capitals ("PRIYA NAIR",
 * "priya nair" -> "Priya Nair"). A name that already mixes cases is left as
 * the person wrote it ("McDonald", "D'Souza").
 */
export function printedName(raw: string): string {
  const name = raw.replace(/\s+/g, ' ').trim()
  if (!name) return name
  const letters = name.replace(/[^\p{L}]/gu, '')
  if (!letters || (letters !== letters.toUpperCase() && letters !== letters.toLowerCase())) return name
  // Only where the script has cases at all.
  if (letters.toUpperCase() === letters.toLowerCase()) return name
  return name.toLowerCase().replace(/(^|[\s.'-])(\p{L})/gu, (_, sep: string, ch: string) => sep + ch.toUpperCase())
}

/** The sign that joins two consonants, in each Indian script that has one (Devanagari to Sinhala). */
const VIRAMA = /[\u094d\u09cd\u0a4d\u0acd\u0b4d\u0bcd\u0c4d\u0ccd\u0d4d\u0dca]/
const ARABIC = /\p{Script_Extensions=Arabic}/u
const JOINERS = /[\u200c\u200d]/g

/**
 * The two joiners (U+200C, U+200D) cannot be seen, but in Indian scripts and
 * in Urdu they are part of how a name is spelt (the half "र" of "दर्‍या", the
 * "‍্য" of "র‍্যাচেল", the final "ന്‍" an older Malayalam keyboard types,
 * "علی‌رضا"). They are taken only there: right after a joining sign, between a
 * letter and a joining sign, or between two letters of the Arabic script.
 * Anywhere else one is padding nobody can see.
 */
function joinersInPlace(name: string): boolean {
  const chars = [...name]
  return chars.every((c, i) => {
    if (c !== '\u200c' && c !== '\u200d') return true
    const before = chars[i - 1] ?? ''
    const after = chars[i + 1] ?? ''
    if (VIRAMA.test(before)) return true
    if (VIRAMA.test(after) && /\p{L}/u.test(before)) return true
    return c === '\u200c' && ARABIC.test(before) && ARABIC.test(after)
  })
}

/**
 * May a name go on a certificate as the student typed it? Words only: 2 to 60
 * letters of any script with their own marks, spaces, and . ' ’ - between
 * them. Everything else is refused by not being on that list -- digits of any
 * script, emoji, brackets, commas, links, symbols, and whatever cannot be
 * seen (a text-direction override, a blank "letter"), so a name is never made
 * of marks or of nothing. Nor is it the "Student" a list wrote where it had
 * no name: that one is replaced by the person's own, never printed.
 */
export function validPrintedName(raw: string): boolean {
  const name = raw.replace(/\s+/g, ' ').trim()
  if (name.length < 2 || name.length > 60 || !joinersInPlace(name) || isPlaceholderName(name)) return false
  // With the joiners that belong set aside, everything left has to be on the list, and has to be seen.
  const seen = name.replace(JOINERS, '')
  if (!/^[\p{L}\p{Mn}\p{Mc} .'’-]+$/u.test(seen) || !/\p{L}/u.test(seen)) return false
  // Unicode's own list of what draws nothing; some of it is classed as a letter or a mark.
  if (/\p{Default_Ignorable_Code_Point}/u.test(seen)) return false
  // A mark sits on the letter before it: never first, never after a space or a dot, never piled four deep.
  return !/(?:^|[ .'’-])\p{M}/u.test(seen) && !/\p{M}{4,}/u.test(seen)
}

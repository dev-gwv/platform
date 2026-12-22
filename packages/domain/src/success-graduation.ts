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

export const DEFAULT_GRADUATION_RULE: GraduationRule = { work: 'sent', may_miss: 0, min_attendance_pct: 0, paid_only: true, auto_issue: true }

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

/** Where one assignment stands for one student. */
export type WorkState = 'none' | 'sent' | 'redo' | 'passed'

/** A send's status as the database holds it, as a WorkState. */
export function workStateOf(status: string | null | undefined): WorkState {
  if (!status) return 'none'
  if (status === 'passed') return 'passed'
  if (status === 'needs_redo') return 'redo'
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
  /**
   * The work is done but the certificate waits: attendance is short, the
   * student is not on the paid list, or the coach gives certificates by hand.
   */
  blocked: 'attendance' | 'unpaid' | 'coach' | null
  /** 0-100: how far along the way to graduating. */
  pct: number
}

const counts = (state: WorkState, rule: GraduationRule): boolean =>
  rule.work === 'passed' ? state === 'passed' : state === 'sent' || state === 'passed'

export function graduationOf(rule: GraduationRule, input: GraduationInput): Graduation {
  const total = input.work.length
  const missing = input.work.filter((w) => !counts(w.state, rule)).map((w) => w.id)
  const done = total - missing.length
  const needed = Math.max(0, total - rule.may_miss)
  const left = Math.max(0, needed - done)
  const attendance_pct = input.lives > 0 ? Math.min(100, Math.floor((input.attended / input.lives) * 100)) : 0
  const attendance_ok = rule.min_attendance_pct <= 0 || attendance_pct >= rule.min_attendance_pct
  const workDone = total > 0 && needed > 0 && left === 0
  const ready = workDone && attendance_ok
  const blocked = !workDone
    ? null
    : !attendance_ok
      ? ('attendance' as const)
      : rule.paid_only && input.paid === false
        ? ('unpaid' as const)
        : !rule.auto_issue
          ? ('coach' as const)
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
export type GraduationStage = 'graduated' | 'ready' | 'close' | 'on_way' | 'behind'

/**
 * `graduated` holds a certificate that was not taken back; `ready` meets the
 * rule and waits for it; `close` has one or two assignments left; `behind`
 * has an open assignment past its deadline (or was asked to redo one).
 */
export function graduationStage(g: Pick<Graduation, 'ready' | 'left'>, hasCertificate: boolean, overdue: number): GraduationStage {
  if (hasCertificate) return 'graduated'
  if (g.ready) return 'ready'
  if (overdue > 0) return 'behind'
  return g.left > 0 && g.left <= 2 ? 'close' : 'on_way'
}

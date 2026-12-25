import {
  SUPPORT_REQUEST_TOPIC_LABEL,
  SUPPORT_REQUEST_URGENCY_LABEL,
  SUPPORT_TICKET_KIND_LABEL,
  SUPPORT_TICKET_STATUS_LABEL,
  type SupportTicket,
} from '@ipc/contracts'

/**
 * The owner's Google Sheet (0319): what each row says, and the Apps Script
 * that writes them. Kept apart from the database so it can be tested; the
 * sending is in ./sheet-sync-store.ts.
 *
 * Every row starts with its key (the audit row, the payment or the ticket), so the script
 * writes a row again in place instead of adding it twice. The script only
 * ever writes the columns below: anything the owner adds to the right of them
 * (a "Paid?" tick, a note) is never touched.
 */

export type SheetTab = 'sales' | 'support'

export const SHEET_TAB_NAME: Record<SheetTab, string> = { sales: 'Sales & access', support: 'Support calls' }

export const SALES_HEADERS = [
  'Key', 'When', 'What', 'Studio', 'Owner', 'Phone', 'Email', 'Plan now', 'To charge (₹, with GST)', 'Access until', 'Given by',
] as const

export const SUPPORT_HEADERS = [
  'Ticket', 'Opened', 'From', 'Studio', 'Person', 'Phone', 'About', 'Urgency', 'Their problem', 'Call',
  'Status', 'Type', 'Summary', 'Next step', 'Due', 'Solved on', 'Link',
] as const

/** The most rows one post carries: Apps Script answers within its 30 s. */
export const SHEET_BATCH = 50

/** A cell Sheets would read as a formula (=, +, -, @) is kept as text. */
export function cell(v: string | number | null | undefined): string | number {
  if (v === null || v === undefined) return ''
  if (typeof v === 'number') return v
  const s = v.replace(/\s+/g, ' ').trim()
  return /^[=+\-@]/.test(s) ? `'${s}` : s
}

const IST = (opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', ...opts })

/** "5 Dec 2026, 6:10 pm" in India's time. */
export function istStamp(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const day = IST({ day: 'numeric', month: 'short', year: 'numeric' }).format(d)
  const time = IST({ hour: 'numeric', minute: '2-digit', hour12: true }).format(d).replace(/\s?([ap])\.?m\.?/i, ' $1m').toLowerCase()
  return `${day}, ${time}`
}

/** "12 Jan 2027", for a date that is a day, not a moment. */
export function istDay(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso}T12:00:00+05:30` : iso)
  return Number.isNaN(d.getTime()) ? '' : IST({ day: 'numeric', month: 'short', year: 'numeric' }).format(d)
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(Number(v)) ? Number(v) : null)
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)

export interface SaleSource {
  id: string
  at: string
  action: string
  after: Record<string, unknown> | null
  studio: string | null
  owner: string | null
  phone: string | null
  email: string | null
  /** The plan the studio is on now, as "Diamond Pro, yearly". */
  plan: string | null
  /** The name of the plan the action gave, when it gave one. */
  givenPlan: string | null
  accessUntil: string | null
  by: string | null
}

/** One action in words, and the amount to charge when there is one. */
export function saleWords(s: Pick<SaleSource, 'action' | 'after' | 'givenPlan'>): { what: string; charge: number | null } {
  const a = s.after ?? {}
  switch (s.action) {
    case 'platform.plan_assign': {
      const plan = s.givenPlan ?? str(a.plan_key) ?? 'a plan'
      const when = a.start_today === false ? 'after the current plan' : 'from today'
      const kind = str(a.kind)
      const how = kind === 'upgrade' ? 'Upgraded to' : kind === 'renew' ? 'Renewed' : 'Gave plan'
      return { what: `${how} ${plan}, ${when}`, charge: num(a.charge) }
    }
    case 'platform.plan_until':
      return { what: `Access until ${istDay(str(a.until))}`, charge: null }
    case 'platform.plan_extend':
    case 'platform.plan_custom': {
      const m = num(a.months)
      return { what: m ? `Extended ${m} month${m === 1 ? '' : 's'}` : 'Extended access', charge: null }
    }
    case 'platform.plan_expire':
      return { what: 'Access ended (revoked)', charge: null }
    case 'platform.plan_trial':
      return { what: 'Trial given', charge: null }
    case 'platform.gallery_photos': {
      const n = num(a.added) ?? 0
      return { what: n < 0 ? `Took back ${Math.abs(n).toLocaleString('en-IN')} gallery photos` : `Added ${n.toLocaleString('en-IN')} gallery photos`, charge: null }
    }
    case 'platform.diamond_grant':
      return { what: 'Made an IPC Diamond member', charge: null }
    case 'platform.diamond_revoke':
      return { what: `Diamond taken back${str(a.reason) ? `: ${str(a.reason)}` : ''}`, charge: null }
    case 'platform.offers_made': {
      const made = num(a.made) ?? 0
      return { what: `Offer of ${num(a.percent) ?? '?'}% sent to ${made} studio${made === 1 ? '' : 's'}${str(a.until) ? `, until ${istDay(str(a.until))}` : ''}`, charge: null }
    }
    case 'platform.wallet_credit': {
      const p = num(a.amount_paise)
      return { what: `Messaging wallet credited${str(a.reference) ? ` (ref ${str(a.reference)})` : ''}`, charge: p === null ? null : p / 100 }
    }
    case 'platform.studio_create':
      return { what: 'New studio made', charge: null }
    case 'platform.payment_credit':
      return { what: `Razorpay payment credited${str(a.payment_id) ? ` (${str(a.payment_id)})` : ''}`, charge: null }
    default:
      return { what: s.action.replace(/^platform\./, '').replace(/_/g, ' '), charge: null }
  }
}

export function saleRow(s: SaleSource): (string | number)[] {
  const { what, charge } = saleWords(s)
  return [
    s.id, istStamp(s.at), what, s.studio, s.owner, s.phone ? (s.phone.startsWith('+') ? s.phone : `+${s.phone}`) : null, s.email,
    s.plan, charge, istDay(s.accessUntil), s.by,
  ].map(cell)
}

/** A plan a studio paid for itself by Razorpay (0348): the money is in, nothing is left to charge. */
export interface PaidSource {
  id: string
  at: string
  /** 'buy', 'renew' or 'upgrade', as the order was priced. */
  kind: string | null
  /** The plan paid for, as "Pro, yearly". */
  paidPlan: string | null
  paymentId: string | null
  amount: number | null
  studio: string | null
  owner: string | null
  phone: string | null
  email: string | null
  plan: string | null
  accessUntil: string | null
}

export const PAID_BY = 'Paid online (Razorpay)'

export function paidRow(p: PaidSource): (string | number)[] {
  const plan = p.paidPlan ?? 'a plan'
  const how = p.kind === 'upgrade' ? `Paid online: upgraded to ${plan}` : p.kind === 'renew' ? `Paid online: renewed ${plan}` : `Paid online: ${plan}`
  return [
    p.id, istStamp(p.at), `${how}${p.paymentId ? ` (${p.paymentId})` : ''}`, p.studio, p.owner,
    p.phone ? (p.phone.startsWith('+') ? p.phone : `+${p.phone}`) : null, p.email, p.plan, p.amount, istDay(p.accessUntil), PAID_BY,
  ].map(cell)
}

const SOURCE: Record<SupportTicket['source'], string> = { call: 'Booked call', chat: 'WhatsApp', form: 'Support form' }

export function supportRow(t: SupportTicket, link: string): (string | number)[] {
  return [
    t.id,
    istStamp(t.asked_at ?? (t.source === 'call' ? t.starts_at : (t.last_in_at ?? t.starts_at))),
    SOURCE[t.source],
    t.studio_name,
    t.name,
    t.contact_phone ? `+${t.contact_phone}` : null,
    t.topic ? SUPPORT_REQUEST_TOPIC_LABEL[t.topic] : null,
    t.urgency ? SUPPORT_REQUEST_URGENCY_LABEL[t.urgency] : null,
    t.problem ?? t.booking_notes,
    t.has_call ? istStamp(t.starts_at) : null,
    SUPPORT_TICKET_STATUS_LABEL[t.status],
    t.kind ? SUPPORT_TICKET_KIND_LABEL[t.kind] : null,
    t.summary,
    t.next_action,
    istDay(t.due_on),
    istDay(t.solved_at),
    link,
  ].map(cell)
}

/**
 * The script the owner pastes into the sheet (Extensions -> Apps Script),
 * with this server's secret already in it. It writes each row in place by its
 * key and adds the tab with bold, frozen headers the first time.
 */
export function appsScript(secret: string): string {
  return `// Studio AutoPilot -> this sheet (sales, access and support calls).
// Paste into Extensions > Apps Script, Save, then Deploy > New deployment >
// Web app: Execute as "Me", Who has access "Anyone". Copy the Web app URL into
// Platform > Support calls > Google Sheet. Keep the secret below private.
const SECRET = '${secret}';

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    const body = JSON.parse(e.postData.contents);
    if (body.secret !== SECRET) return reply({ ok: false, error: 'wrong secret' });
    const book = SpreadsheetApp.getActiveSpreadsheet();
    let written = 0;
    (body.batches || []).forEach(function (b) {
      let sheet = book.getSheetByName(b.name);
      if (!sheet) sheet = book.insertSheet(b.name);
      if (sheet.getLastRow() === 0) {
        sheet.appendRow(b.headers);
        sheet.getRange(1, 1, 1, b.headers.length).setFontWeight('bold');
        sheet.setFrozenRows(1);
      }
      const last = sheet.getLastRow();
      const keys = last > 1 ? sheet.getRange(2, 1, last - 1, 1).getValues().map(function (r) { return String(r[0]); }) : [];
      b.rows.forEach(function (row) {
        const at = keys.indexOf(String(row[0]));
        if (at >= 0) {
          sheet.getRange(at + 2, 1, 1, row.length).setValues([row]);
        } else {
          sheet.appendRow(row);
          keys.push(String(row[0]));
        }
        written++;
      });
    });
    return reply({ ok: true, written: written });
  } catch (err) {
    return reply({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}

function reply(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
`
}

/** What the script answered, read forgivingly: a login page or HTML is a refusal. */
export function readScriptReply(status: number, text: string): { ok: true; written: number } | { ok: false; error: string } {
  if (status >= 400) return { ok: false, error: `The sheet's script answered ${status}. Check the Web app link and that access is "Anyone".` }
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    return { ok: false, error: 'The sheet did not answer like the script. Deploy it as a Web app with access "Anyone", then paste the new link.' }
  }
  const o = body as { ok?: unknown; written?: unknown; error?: unknown }
  if (o.ok === true) return { ok: true, written: typeof o.written === 'number' ? o.written : 0 }
  if (o.error === 'wrong secret') return { ok: false, error: 'The script has a different secret. Copy the script again from here and paste it over the old one, then deploy a new version.' }
  return { ok: false, error: `The script said: ${String(o.error ?? 'no answer').slice(0, 200)}` }
}

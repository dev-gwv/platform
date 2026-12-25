/**
 * WasenderAPI (0346): an ordinary WhatsApp, linked like WhatsApp Web, with an
 * API key of its own. A studio pastes the key of its Wasender session and its
 * messages go out from that phone's number.
 *
 * Every call carries the studio's own key; nothing here has a key of ours.
 * Docs: https://wasenderapi.com/api-docs
 */
// WASENDER_API_URL points at a stand-in in local end-to-end runs and tests;
// production never sets it. The address is never the studio's to choose.
const base = () => (typeof process !== 'undefined' && process.env?.WASENDER_API_URL) || 'https://www.wasenderapi.com'

/**
 * Why Wasender said no:
 *   key      the key is wrong, or the account has no active plan
 *   session  the phone is not linked (scan the QR in Wasender again)
 *   slow     too soon after the last one; `retryAfter` seconds to wait
 *   refused  this message or number was not accepted
 *   unsure   no answer: it may or may not have gone, so never sent again
 *   down     Wasender itself failed
 */
export type WasenderFault = 'key' | 'session' | 'slow' | 'refused' | 'unsure' | 'down'

export class WasenderError extends Error {
  constructor(
    message: string,
    readonly fault: WasenderFault,
    readonly retryAfter = 0,
  ) {
    super(message)
  }
}

interface Answer {
  success?: boolean
  message?: string
  error?: string
  errors?: Record<string, string[]>
  retry_after?: number
  status?: string
  data?: Record<string, unknown>
}

async function call(key: string, path: string, body?: unknown): Promise<Answer> {
  let res: Response
  let text: string
  try {
    res = await fetch(`${base()}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      signal: AbortSignal.timeout(20_000),
      headers: {
        Authorization: `Bearer ${key}`,
        Accept: 'application/json',
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    text = await res.text()
  } catch {
    // A question left unanswered is just that; a message may still have gone.
    throw body === undefined
      ? new WasenderError('We could not reach Wasender. Please try again.', 'down')
      : new WasenderError('Wasender did not answer. Look at the chat before sending it again.', 'unsure')
  }
  let json: Answer = {}
  try {
    json = text ? (JSON.parse(text) as Answer) : {}
  } catch {
    json = {}
  }
  if (res.ok && json.success !== false) return json

  const said = (Object.values(json.errors ?? {})[0]?.[0] ?? json.message ?? json.error ?? '').slice(0, 200)
  if (res.status === 429) {
    const wait = Number(json.retry_after ?? res.headers.get('retry-after') ?? 60)
    const secs = Number.isFinite(wait) ? Math.min(86_400, Math.max(1, Math.ceil(wait))) : 60
    throw new WasenderError(said || 'Wasender asked us to slow down.', 'slow', secs)
  }
  if (/not connected|connect your session/i.test(said)) {
    throw new WasenderError('Your WhatsApp is not linked in Wasender. Open Wasender and scan the QR code again.', 'session')
  }
  if (res.status === 401 || res.status === 403 || /invalid api key|active subscription/i.test(said)) {
    throw new WasenderError(said || 'Wasender did not accept the API key.', 'key')
  }
  // A gateway in front of Wasender gave up after passing the request on (502,
  // 504, Cloudflare's 520 and 524): on a send the message may already have
  // gone, so it is never sent again by itself. Cloudflare's other 52x (521-523,
  // 525, 526) mean it never reached Wasender: those are 'down' and tried again.
  if (body !== undefined && [502, 504, 520, 524].includes(res.status)) {
    throw new WasenderError('Wasender did not answer. Look at the chat before sending it again.', 'unsure')
  }
  if (res.status >= 500) throw new WasenderError('Wasender is not working just now. Try again in a few minutes.', 'down')
  throw new WasenderError(said || `Wasender did not take it (${res.status}).`, 'refused')
}

/** 'connected', 'need_scan', 'logged_out' ... in Wasender's words. */
export async function wasenderStatus(key: string): Promise<string> {
  const r = await call(key, '/api/status')
  return String(r.status ?? r.data?.['status'] ?? 'unknown')
}

/** What a session that is not 'connected' needs, for the person reading. */
export function wasenderStatusWords(status: string): string {
  switch (status) {
    case 'connecting':
      return 'Wasender is still connecting to your WhatsApp. Try again in a minute.'
    case 'need_passkey':
      return 'Wasender is waiting for you to approve the passkey. Finish it in Wasender, then try again.'
    default:
      return 'Your WhatsApp is not linked in Wasender. Open Wasender and scan the QR code, then try again.'
  }
}

/** The linked number (digits, country code first) and its WhatsApp name. */
export async function wasenderUser(key: string): Promise<{ phone: string | null; name: string | null }> {
  const r = await call(key, '/api/user')
  const phone = jidPhone(r.data?.['id'])
  const name = r.data?.['name']
  return { phone, name: typeof name === 'string' && name.trim() ? name.trim().slice(0, 120) : null }
}

/** `to` is the normalised number (digits, country code first). */
export async function sendWasenderText(key: string, to: string, text: string): Promise<{ message_id: string }> {
  const r = await call(key, '/api/send-message', { to: `+${to.replace(/\D/g, '')}`, text })
  const id = r.data?.['msgId']
  return { message_id: id === undefined || id === null ? '' : String(id) }
}

/** "919876543210:42@s.whatsapp.net" -> "919876543210"; a group, a channel or a hidden id -> null. */
export function jidPhone(jid: unknown): string | null {
  if (typeof jid !== 'string') return null
  const m = /^\+?(\d{8,15})(?::\d+)?(?:@(?:s\.whatsapp\.net|c\.us))?$/.exec(jid.trim())
  return m ? m[1]! : null
}

export interface WasenderInbound {
  from: string
  name: string | null
  text: string
  id: string | null
  at: string | null
}

const KINDS: Record<string, string> = {
  imageMessage: '[Photo]',
  videoMessage: '[Video]',
  audioMessage: '[Voice note]',
  documentMessage: '[Document]',
  documentWithCaptionMessage: '[Document]',
  stickerMessage: '[Sticker]',
  locationMessage: '[Location]',
  liveLocationMessage: '[Location]',
  contactMessage: '[Contact card]',
  contactsArrayMessage: '[Contact card]',
}
const RECEIVED = new Set(['messages.received', 'messages-personal.received', 'messages.upsert'])

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})

/**
 * The one-to-one messages people sent, out of a Wasender webhook post. Our
 * own messages, groups, channels and status updates are left out, and so is
 * a sender whose number WhatsApp hides (it cannot be matched to anyone).
 */
export function wasenderInboundMessages(body: unknown): WasenderInbound[] {
  const b = obj(body)
  if (!RECEIVED.has(String(b['event'] ?? ''))) return []
  const raw = obj(b['data'])['messages']
  const out: WasenderInbound[] = []
  for (const item of Array.isArray(raw) ? raw : [raw]) {
    const m = obj(item)
    const key = obj(m['key'])
    if (key['fromMe'] !== false) continue
    const chat = String(key['remoteJid'] ?? '')
    if (/@(g\.us|newsletter|broadcast)$/.test(chat)) continue
    const from = jidPhone(key['cleanedSenderPn']) ?? jidPhone(key['senderPn']) ?? jidPhone(chat)
    if (!from) continue
    const content = obj(m['message'])
    const kind = Object.keys(content).find((k) => k in KINDS)
    const words =
      typeof m['messageBody'] === 'string' && m['messageBody'].trim()
        ? m['messageBody'].trim()
        : typeof content['conversation'] === 'string'
          ? content['conversation'].trim()
          : String(obj(content['extendedTextMessage'])['text'] ?? '').trim()
    // A reaction, a poll vote, a key change: not a message anybody wrote.
    if (!words && !kind) continue
    const sec = Number(m['messageTimestamp'] ?? 0)
    // A clock in the future, or none, is "now"; one years back is not believed either.
    const at = sec > 1_600_000_000 && sec * 1000 <= Date.now() + 60_000 ? new Date(sec * 1000).toISOString() : null
    out.push({
      from,
      name: typeof m['pushName'] === 'string' && m['pushName'].trim() ? m['pushName'].trim().slice(0, 120) : null,
      text: [kind ? KINDS[kind] : null, words || null].filter(Boolean).join(' '),
      id: typeof key['id'] === 'string' && key['id'] ? key['id'].slice(0, 200) : null,
      at,
    })
  }
  return out
}

/** The new state in a session.status post, or null when it is another event. */
export function wasenderSessionEvent(body: unknown): string | null {
  const b = obj(body)
  if (b['event'] !== 'session.status') return null
  const s = obj(b['data'])['status']
  return typeof s === 'string' ? s : null
}

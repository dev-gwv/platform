import type { TransactionSql } from 'postgres'
import { timingSafeEqual, toHex } from './crypto'
import { GRAPH } from './whatsapp'

/**
 * Meta (Facebook/Instagram) lead ads.
 *
 * Meta does not post the lead itself. It posts a notification carrying a
 * `leadgen_id`; the lead's fields are then fetched from the Graph API with
 * the page's access token. Every post is signed with the app secret.
 *
 * Since 0204 each studio connects its own pages: the owner signs in with
 * Facebook (or pastes a long-lived token), we read the pages they manage
 * with each page's own token, and keep those tokens sealed. GRAPH is shared
 * with WhatsApp so one stand-in server covers both in local runs.
 */
export class MetaError extends Error {
  constructor(
    message: string,
    /** Graph's error code (190 = the token is no longer valid). */
    public code: number | null = null,
    public type: string | null = null,
  ) {
    super(message)
  }
}

/**
 * Did Facebook say our token is no good any more -- expired, revoked, or the
 * app removed from the person's or the page's integrations? Code 190 (and
 * its old 102), the permission codes 10 and 200-299, or the words Facebook
 * uses when the app is no longer authorised. A network failure is not one:
 * the connection may be fine, and nothing should be thrown away for it.
 */
export function isMetaAuthError(e: unknown): boolean {
  if (!(e instanceof MetaError)) return false
  const c = e.code
  if (c === 190 || c === 102 || c === 10 || (c !== null && c >= 200 && c < 300)) return true
  return /not authori[sz]ed|has not authori[sz]ed|session has been invalidated|session has expired|access token has expired|error validating access token/i.test(e.message)
}

export async function graph<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${GRAPH}/${path}`, init)
  const text = await res.text()
  let json: unknown = {}
  try {
    json = text ? JSON.parse(text) : {}
  } catch {
    json = {}
  }
  if (!res.ok) {
    const e = (json as { error?: { message?: string; error_user_msg?: string; code?: number; type?: string } }).error
    throw new MetaError(e?.error_user_msg || e?.message || `Facebook said no (${res.status})`, e?.code ?? null, e?.type ?? null)
  }
  return json as T
}

/** X-Hub-Signature-256: "sha256=<hex hmac of the raw body>". */
export async function verifyMetaSignature(raw: string, header: string, appSecret: string): Promise<boolean> {
  if (!appSecret || !header) return false
  const given = header.startsWith('sha256=') ? header.slice(7) : header
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(appSecret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(raw))
  return timingSafeEqual(toHex(mac), given.toLowerCase())
}

interface MetaChange {
  field?: string
  value?: { leadgen_id?: string; form_id?: string; page_id?: string; ad_id?: string; created_time?: number }
}
interface MetaEntry {
  id?: string
  changes?: MetaChange[]
}
export interface MetaLeadgenPayload {
  object: 'page'
  entry: MetaEntry[]
}

/** Whether a webhook body is Meta's leadgen notification shape. */
export function isMetaLeadgenPayload(body: unknown): body is MetaLeadgenPayload {
  if (!body || typeof body !== 'object') return false
  const b = body as { object?: unknown; entry?: unknown }
  return b.object === 'page' && Array.isArray(b.entry)
}

/** Every leadgen id in the notification, with what Meta said about it. */
export function metaLeadgenIds(payload: MetaLeadgenPayload): Array<{ leadgen_id: string; meta: Record<string, unknown> }> {
  const out: Array<{ leadgen_id: string; meta: Record<string, unknown> }> = []
  for (const entry of payload.entry) {
    for (const change of entry.changes ?? []) {
      const id = change.value?.leadgen_id
      if (change.field === 'leadgen' && id) {
        out.push({
          leadgen_id: id,
          meta: {
            leadgen_id: id,
            form_id: change.value?.form_id ?? null,
            page_id: change.value?.page_id ?? entry.id ?? null,
            ad_id: change.value?.ad_id ?? null,
            created_time: change.value?.created_time ?? null,
          },
        })
      }
    }
  }
  return out
}

interface MetaLead {
  name: string | null
  phone: string | null
  email: string | null
  fields: Record<string, string>
}

interface GraphLead {
  id?: string
  created_time?: string
  field_data?: Array<{ name?: string; values?: string[] }>
}

/** Map Graph API field_data to the lead we store. Unknown fields are kept in `fields`. */
export function mapGraphLead(lead: GraphLead): MetaLead {
  // Every answer is kept as sent, custom questions included, under `fields`.
  const fields: Record<string, string> = {}
  for (const f of lead.field_data ?? []) {
    if (f.name && f.values && f.values.length > 0) fields[f.name] = f.values.join(', ')
  }
  // Meta's standard questions are lower-case, but forms built elsewhere are
  // not always: match the keys without case.
  const lower: Record<string, string> = {}
  for (const [k, v] of Object.entries(fields)) if (v.trim()) lower[k.toLowerCase()] = v.trim()
  const pick = (...keys: string[]) => {
    for (const k of keys) if (lower[k]) return lower[k]!
    return null
  }
  const full = pick('full_name', 'name', 'full name')
  const first = pick('first_name', 'first name')
  const last = pick('last_name', 'last name')
  const name = full ?? ([first, last].filter(Boolean).join(' ').trim() || null)
  return {
    name,
    phone: pick('phone_number', 'phone', 'mobile', 'mobile_number', 'phone number', 'contact_number', 'whatsapp_number', 'whatsapp'),
    email: pick('email', 'email_address', 'work_email'),
    fields,
  }
}

/** Fetch one lead's fields with the page's token. Throws on any non-2xx so attempt() logs it. */
export async function fetchMetaLead(pageToken: string, leadgenId: string): Promise<MetaLead> {
  const url = `${GRAPH}/${encodeURIComponent(leadgenId)}?fields=id,created_time,field_data&access_token=${encodeURIComponent(pageToken)}`
  // A hung Graph call held the webhook open until Meta gave up (bug sweep).
  const res = await fetch(url, { signal: AbortSignal.timeout(10_000) })
  if (!res.ok) {
    const detail = await res.text().catch(() => '')
    throw new Error(`meta lead fetch failed ${res.status}: ${detail.slice(0, 200)}`)
  }
  return mapGraphLead((await res.json()) as GraphLead)
}

/**
 * "Connect with Facebook": trade the one-time code Facebook sent the browser
 * back with for a long-lived user token. Nothing is stored at this step.
 */
export async function exchangeUserCode(appId: string, appSecret: string, code: string, redirectUri: string): Promise<string> {
  const short = await graph<{ access_token?: string }>(
    `oauth/access_token?client_id=${encodeURIComponent(appId)}&client_secret=${encodeURIComponent(appSecret)}` +
      `&redirect_uri=${encodeURIComponent(redirectUri)}&code=${encodeURIComponent(code)}`,
  )
  if (!short.access_token) throw new MetaError('Facebook did not return an access token.')
  const long = await graph<{ access_token?: string }>(
    `oauth/access_token?grant_type=fb_exchange_token&client_id=${encodeURIComponent(appId)}` +
      `&client_secret=${encodeURIComponent(appSecret)}&fb_exchange_token=${encodeURIComponent(short.access_token)}`,
  )
  return long.access_token || short.access_token
}

export interface MetaPage {
  id: string
  name: string
  category: string | null
  access_token: string
}

/** Who the token belongs to, and every page they manage with that page's own token. */
export async function readPages(userToken: string): Promise<{ fb_user_id: string | null; pages: MetaPage[] }> {
  const me = await graph<{ id?: string }>(`me?access_token=${encodeURIComponent(userToken)}`)
  const pages: MetaPage[] = []
  let path: string | null = `me/accounts?fields=id,name,category,access_token&limit=100&access_token=${encodeURIComponent(userToken)}`
  for (let n = 0; path && n < 10; n++) {
    const r: { data?: Array<{ id?: string; name?: string; category?: string; access_token?: string }>; paging?: { cursors?: { after?: string }; next?: string } } =
      await graph(path)
    for (const p of r.data ?? []) {
      if (p.id && p.name && p.access_token) pages.push({ id: p.id, name: p.name, category: p.category ?? null, access_token: p.access_token })
    }
    const after = r.paging?.next ? r.paging.cursors?.after : undefined
    path = after ? `me/accounts?fields=id,name,category,access_token&limit=100&after=${encodeURIComponent(after)}&access_token=${encodeURIComponent(userToken)}` : null
  }
  return { fb_user_id: me.id ?? null, pages }
}

/**
 * Is this page token still good? Reads the page itself; Facebook answers
 * 190 (or "not authorized") once the app was removed or the token revoked.
 * 'unknown' when Facebook could not be reached: keep everything then.
 */
export async function checkPageToken(pageToken: string, pageId: string): Promise<'ok' | 'expired' | 'unknown'> {
  try {
    await graph(`${encodeURIComponent(pageId)}?fields=id&access_token=${encodeURIComponent(pageToken)}`, {
      signal: AbortSignal.timeout(8000),
    })
    return 'ok'
  } catch (e) {
    return isMetaAuthError(e) ? 'expired' : 'unknown'
  }
}

/** Ask Meta to post this page's new leads to the app's webhook. */
export async function subscribePage(pageToken: string, pageId: string): Promise<void> {
  await graph(`${encodeURIComponent(pageId)}/subscribed_apps?subscribed_fields=leadgen&access_token=${encodeURIComponent(pageToken)}`, { method: 'POST' })
}

/**
 * Put the app on a Page for its Instagram messages (0342). They come through
 * the app's own Instagram webhook; the Page only has to hold the app, so the
 * plainest field is asked for. This call replaces the Page's whole list, so
 * it is never made for a Page that sends leads (its list holds the app already).
 */
export async function installOnPage(pageToken: string, pageId: string): Promise<void> {
  await graph(`${encodeURIComponent(pageId)}/subscribed_apps?subscribed_fields=feed&access_token=${encodeURIComponent(pageToken)}`, { method: 'POST' })
}

export async function unsubscribePage(pageToken: string, pageId: string): Promise<void> {
  await graph(`${encodeURIComponent(pageId)}/subscribed_apps?access_token=${encodeURIComponent(pageToken)}`, { method: 'DELETE' })
}

/**
 * Keep a page token only while it is useful. Connecting through Facebook seals a
 * token for every page the person manages, but a studio runs lead forms on one
 * or two of them: a token for a page that is not connected is access we hold for
 * nothing. They are dropped once half an hour old -- long enough to finish
 * picking pages after one Facebook login. One studio, or every studio when
 * `companyId` is left out (the hourly cron). Returns how many were removed.
 */
export async function pruneIdlePageTokens(sql: TransactionSql, companyId?: string): Promise<number> {
  const co = companyId ?? null
  const rows = await sql<{ n: number }[]>`
    with gone as (
      delete from fb_page_tokens t
       where (${co}::uuid is null or t.company_id = ${co}::uuid)
         and t.connected_at < now() - interval '30 minutes'
         and not exists (
           select 1 from fb_pages p
            where p.company_id = t.company_id and p.page_id = t.page_id and p.is_connected)
      returning 1)
    select count(*)::int as n from gone`
  return rows[0]?.n ?? 0
}

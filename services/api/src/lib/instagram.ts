import type { TransactionSql } from 'postgres'
import type { Env } from '../context'
import { withService } from './db'
import { describeError, log } from './log'
import { MetaError, graph } from './meta'
import { open } from './secret-box'

/**
 * A studio's Instagram messages (0342), through the Facebook Page the account
 * is joined to. Meta posts them to the same signed webhook as lead ads, with
 * object "instagram"; answers go out with that page's own token.
 */
export interface InstagramMessage {
  /** The studio's Instagram account the message belongs to. */
  igUserId: string
  /** The other person, as this account knows them. */
  igsid: string
  mid: string
  text: string
  at: string | null
  /** The studio's own answer, sent from the Instagram app (or by us). */
  out: boolean
  ad: { title: string | null; ad_id: string | null } | null
}

interface RawMessaging {
  sender?: { id?: string }
  recipient?: { id?: string }
  timestamp?: number
  referral?: RawReferral
  postback?: { mid?: string; title?: string; referral?: RawReferral }
  message?: {
    mid?: string
    text?: string
    is_echo?: boolean
    is_deleted?: boolean
    is_unsupported?: boolean
    attachments?: { type?: string }[]
    referral?: RawReferral
  }
}
interface RawReferral {
  source?: string
  ad_id?: string
  ads_context_data?: { ad_title?: string }
}

const ATTACHMENT: Record<string, string> = {
  image: 'Photo',
  video: 'Video',
  audio: 'Voice message',
  file: 'File',
  share: 'Shared post',
  ig_reel: 'Shared reel',
  reel: 'Shared reel',
  story_mention: 'Mentioned you in their story',
}

export const isInstagramPayload = (body: unknown): boolean =>
  !!body && typeof body === 'object' && (body as { object?: unknown }).object === 'instagram' && Array.isArray((body as { entry?: unknown }).entry)

/** Every message in the post. Read receipts, reactions and deleted messages are not messages. */
export function instagramMessages(body: unknown): InstagramMessage[] {
  if (!isInstagramPayload(body)) return []
  const out: InstagramMessage[] = []
  for (const e of (body as { entry: { id?: unknown; messaging?: unknown }[] }).entry) {
    const account = String(e?.id ?? '')
    if (!account || !Array.isArray(e.messaging)) continue
    for (const m of e.messaging as RawMessaging[]) {
      const msg = m?.message
      const mid = msg?.mid ?? m?.postback?.mid
      if (!mid || msg?.is_deleted) continue
      const echo = !!msg?.is_echo
      const igsid = echo ? m.recipient?.id : m.sender?.id
      if (!igsid || igsid === account) continue
      const files = (msg?.attachments ?? []).map((a) => `[${ATTACHMENT[a?.type ?? ''] ?? 'Attachment'}]`)
      const text = [msg?.text ?? m.postback?.title, ...files].filter(Boolean).join('\n')
      const ref = msg?.referral ?? m.referral ?? m.postback?.referral
      out.push({
        igUserId: account,
        igsid,
        mid,
        text: text || '[A message Instagram does not share. Open Instagram to see it]',
        at: typeof m.timestamp === 'number' ? new Date(m.timestamp).toISOString() : null,
        out: echo,
        ad: !echo && (ref?.source === 'ADS' || ref?.ad_id) ? { title: ref.ads_context_data?.ad_title ?? null, ad_id: ref.ad_id ?? null } : null,
      })
    }
  }
  return out
}

/** Their name and handle. Best effort: a message is never lost for want of a name. */
async function whoIs(token: string, igsid: string): Promise<{ name: string | null; username: string | null }> {
  try {
    const r = await graph<{ name?: string; username?: string }>(`${encodeURIComponent(igsid)}?fields=name,username&access_token=${encodeURIComponent(token)}`, {
      signal: AbortSignal.timeout(5000),
    })
    return { name: r.name?.trim() || null, username: r.username?.trim() || null }
  } catch {
    return { name: null, username: null }
  }
}

/** Put each message on its lead, or make the lead. An account nobody connected changes nothing. */
export async function routeInstagram(env: Env, body: unknown): Promise<{ messages: number; matched: number }> {
  let matched = 0
  const messages = instagramMessages(body)
  for (const m of messages) {
    const [account] = await withService(env, (sql) => sql<{ company_id: string; token_enc: string; known: boolean }[]>`
      select company_id, token_enc, known from crm_instagram_account(${m.igUserId}, ${m.igsid})`)
    if (!account) continue
    // Instagram is asked who they are only the first time, outside any transaction.
    const token = account.known || m.out ? null : await open(env, account.token_enc).catch(() => null)
    const who = token ? await whoIs(token, m.igsid) : { name: null, username: null }
    try {
      const [r] = await withService(env, (sql) => sql<{ r: { matched?: boolean } }[]>`
        select crm_instagram_message(${m.igUserId}, ${m.igsid}, ${m.mid}, ${m.text}, ${m.at}::timestamptz, ${m.out},
                                     ${who.name}, ${who.username}, ${m.ad ? sql.json(m.ad) : null}::jsonb) as r`)
      if (r?.r?.matched) matched += 1
    } catch (err) {
      // The plan holds no more leads (0289): the studio is told, the other messages still go in.
      if ((err as { code?: string }).code !== '54000') throw err
      await withService(env, (sql) => sql`select plan_full_notice(${account.company_id}::uuid, ${`${who.name ?? who.username ?? 'Someone new'} (Instagram)`})`)
    }
  }
  return { messages: messages.length, matched }
}

/** Send one answer from the page the account is joined to. Returns Instagram's id for it. */
async function sendText(token: string, pageId: string, igsid: string, text: string): Promise<string> {
  const r = await graph<{ message_id?: string }>(`${encodeURIComponent(pageId)}/messages?access_token=${encodeURIComponent(token)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ recipient: { id: igsid }, message: { text } }),
    signal: AbortSignal.timeout(10_000),
  })
  if (!r.message_id) throw new MetaError('Instagram did not confirm the message.')
  return r.message_id
}

export type ReplyOutcome = { ok: true } | { ok: false; reason: 'closed' | 'not_connected' | 'refused'; message?: string }

/**
 * Answer a lead on Instagram, within 24 hours of their last message. The lock
 * is the one the webhook takes for this person, held until our own row is in:
 * Meta posts our message back to us, and it must find it already written.
 */
export async function replyOnInstagram(env: Env, sql: TransactionSql, companyId: string, leadId: string, actorId: string, text: string): Promise<ReplyOutcome> {
  const [to] = await sql<{ igsid: string; ig_user_id: string; open: boolean }[]>`
    select igsid, ig_user_id, coalesce(last_in_at > now() - interval '24 hours', false) as open
      from crm_lead_instagram where company_id = ${companyId} and lead_id = ${leadId}
     order by last_in_at desc nulls last limit 1`
  if (!to) return { ok: false, reason: 'not_connected' }
  const [a] = await sql<{ page_id: string; token_enc: string }[]>`
    select page_id, token_enc from company_instagram
     where company_id = ${companyId} and ig_user_id = ${to.ig_user_id} and is_connected and company_can(${companyId}, 'instagram_dm')`
  if (!a) return { ok: false, reason: 'not_connected' }
  if (!to.open) return { ok: false, reason: 'closed' }
  await sql`select pg_advisory_xact_lock(hashtextextended(${`ig:${companyId}:${to.igsid}`}, 0))`
  let mid: string
  try {
    mid = await sendText(await open(env, a.token_enc), a.page_id, to.igsid, text)
  } catch (err) {
    const message = err instanceof MetaError ? err.message : 'We could not reach Instagram.'
    log.warn({ leadId, ...describeError(err) }, 'instagram reply not sent')
    await sql`update company_instagram set last_error = ${message.slice(0, 300)} where company_id = ${companyId} and ig_user_id = ${to.ig_user_id}`
    return { ok: false, reason: 'refused', message }
  }
  await sql`update crm_leads set contacted_status = 'contacted' where id = ${leadId} and company_id = ${companyId}`
  await sql`
    insert into crm_activities (company_id, lead_id, type, direction, subject, body, provider, external_id, started_at, actor_id)
    values (${companyId}, ${leadId}, 'instagram', 'out', 'Instagram reply', ${text}, 'instagram', ${mid}, now(), ${actorId})
    on conflict do nothing`
  await sql`update company_instagram set last_error = null where company_id = ${companyId} and ig_user_id = ${to.ig_user_id} and last_error is not null`
  return { ok: true }
}

export interface FoundInstagram {
  ig_user_id: string
  username: string | null
  page_id: string
  page_name: string
  access_token: string
}

/** Every Instagram professional account joined to a Page this person manages. */
export async function readInstagramAccounts(userToken: string): Promise<FoundInstagram[]> {
  const out: FoundInstagram[] = []
  let after: string | null = null
  for (let n = 0; n < 10; n++) {
    const r: {
      data?: { id?: string; name?: string; access_token?: string; instagram_business_account?: { id?: string; username?: string } }[]
      paging?: { cursors?: { after?: string }; next?: string }
    } = await graph(
      `me/accounts?fields=id,name,access_token,instagram_business_account{id,username}&limit=100${after ? `&after=${encodeURIComponent(after)}` : ''}&access_token=${encodeURIComponent(userToken)}`,
    )
    for (const p of r.data ?? []) {
      const ig = p.instagram_business_account
      if (p.id && p.access_token && ig?.id) out.push({ ig_user_id: ig.id, username: ig.username ?? null, page_id: p.id, page_name: p.name ?? p.id, access_token: p.access_token })
    }
    after = r.paging?.next ? (r.paging.cursors?.after ?? null) : null
    if (!after) break
  }
  return out
}

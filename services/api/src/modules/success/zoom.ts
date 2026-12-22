import type { TransactionSql } from 'postgres'
import { SAME_LIVE_MS, type Registrant, type ZoomApiParticipant } from '@ipc/domain'
import type { Env } from '../../context'
import { indiaDate } from './attendance-words'

/**
 * A small Zoom client for the Success Tracker (0324): Server-to-Server OAuth,
 * the participants report of a past meeting, and who registered for it.
 * The keys come from the environment (ZOOM_ACCOUNT_ID, ZOOM_CLIENT_ID,
 * ZOOM_CLIENT_SECRET) and never from code. They are one Zoom account's keys,
 * so they serve only the studios switched on for them (`zoomAllowed`, 0344);
 * everyone else uploads the Zoom file. `fetchImpl` is the test seam.
 */

type Fetch = (input: string, init?: RequestInit) => Promise<Response>

export type ZoomKeys = Pick<Env, 'ZOOM_ACCOUNT_ID' | 'ZOOM_CLIENT_ID' | 'ZOOM_CLIENT_SECRET'>

/** The server holds Zoom keys at all. Whether a studio may use them is `zoomAllowed`. */
export const zoomConfigured = (env: Partial<ZoomKeys>): boolean =>
  !!env.ZOOM_ACCOUNT_ID?.trim() && !!env.ZOOM_CLIENT_ID?.trim() && !!env.ZOOM_CLIENT_SECRET?.trim()

/**
 * May this studio read attendance from Zoom? The keys are set, and the studio
 * is one of the platform's own (`is_platform_studio`, the December audit) or
 * has been switched on for them (`success_zoom`, Platform → the studio).
 * Before that any studio could read the one Zoom account's participants by
 * typing a meeting ID.
 */
export async function zoomAllowed(env: Partial<ZoomKeys>, sql: TransactionSql, companyId: string): Promise<boolean> {
  if (!zoomConfigured(env)) return false
  const [r] = await sql<{ ok: boolean }[]>`select st_zoom_allowed(${companyId}) as ok`
  return !!r?.ok
}

/** What a studio without Zoom is told: never a key's name. */
export const ZOOM_OFF = 'Zoom is not connected for your studio. Upload the Zoom file after each live class.'

/** The meeting ID inside a join link: `https://zoom.us/j/81234567890?pwd=…` -> 81234567890. */
export function meetingIdFrom(url: string | null | undefined): string | null {
  return /\/j\/(\d{9,12})(?:[/?#]|$)/.exec(url ?? '')?.[1] ?? null
}

export class ZoomError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message)
    this.name = 'ZoomError'
  }
}

/** What a person is told when Zoom says no: a sentence they can act on. */
function zoomMessage(status: number, body: unknown): string {
  const code = (body as { code?: number } | null)?.code
  if (status === 401) return 'Zoom refused the keys we hold for it. Upload the Zoom file for now, and tell us.'
  if (status === 404 || code === 3001) return 'Zoom has no report for this class yet. It comes about 30 minutes after the class ends.'
  if (status === 400 && code === 200) return 'Zoom would not give us this meeting’s report. It may be on another Zoom account. Upload the Zoom file instead.'
  if (status === 429) return 'Zoom asked us to slow down. Try again in a minute.'
  const msg = (body as { message?: string } | null)?.message
  return msg ? `Zoom answered: ${String(msg).slice(0, 200)}` : 'Zoom did not answer properly. Try again in a minute, or upload the Zoom file.'
}

/** A session belongs to a live when it began within 12 hours of it (a weekly class reuses one meeting ID). */
export const isThatLive = (startedAt: number, liveAt: number): boolean => Math.abs(startedAt - liveAt) <= SAME_LIVE_MS

/** A session's own id goes into the path encoded twice when it holds a slash (Zoom's rule). */
export const sessionPath = (uuid: string): string => (/^\/|\/\//.test(uuid) ? encodeURIComponent(encodeURIComponent(uuid)) : encodeURIComponent(uuid))

/** When a list of participants began and ended, from their own times. */
function spanOf(list: ReadonlyArray<ZoomApiParticipant>): { first: number; last: number } | null {
  const joins = list.map((p) => Date.parse(p.join_time ?? '')).filter(Number.isFinite)
  if (!joins.length) return null
  const leaves = list.map((p) => Date.parse(p.leave_time ?? '')).filter(Number.isFinite)
  return { first: Math.min(...joins), last: leaves.length ? Math.max(...leaves) : Math.max(...joins) }
}

export function zoomClient(env: ZoomKeys, fetchImpl: Fetch = fetch) {
  let token: { value: string; until: number } | null = null
  let asking: Promise<string> | null = null

  async function freshToken(): Promise<string> {
    const basic = Buffer.from(`${env.ZOOM_CLIENT_ID}:${env.ZOOM_CLIENT_SECRET}`).toString('base64')
    const res = await fetchImpl(
      `https://zoom.us/oauth/token?grant_type=account_credentials&account_id=${encodeURIComponent(env.ZOOM_ACCOUNT_ID)}`,
      { method: 'POST', headers: { Authorization: `Basic ${basic}` }, signal: AbortSignal.timeout(15_000) },
    )
    const body = (await res.json().catch(() => null)) as { access_token?: string; expires_in?: number } | null
    if (!res.ok || !body?.access_token) throw new ZoomError(zoomMessage(res.status, body), res.status)
    token = { value: body.access_token, until: Date.now() + (body.expires_in ?? 3600) * 1000 }
    return token.value
  }

  /** One token for calls made at the same moment (participants and registrants are asked together). */
  async function accessToken(): Promise<string> {
    if (token && token.until > Date.now() + 60_000) return token.value
    asking ??= freshToken().finally(() => {
      asking = null
    })
    return asking
  }

  /** Every page of a list, following next_page_token. */
  async function pages<T>(path: string, key: string): Promise<T[]> {
    const out: T[] = []
    let next = ''
    for (let i = 0; i < 50; i++) {
      const sep = path.includes('?') ? '&' : '?'
      const res = await fetchImpl(`https://api.zoom.us/v2${path}${sep}page_size=300${next ? `&next_page_token=${encodeURIComponent(next)}` : ''}`, {
        headers: { Authorization: `Bearer ${await accessToken()}` },
        signal: AbortSignal.timeout(20_000),
      })
      const body = (await res.json().catch(() => null)) as Record<string, unknown> | null
      if (!res.ok || !body) throw new ZoomError(zoomMessage(res.status, body), res.status)
      out.push(...((body[key] as T[] | undefined) ?? []))
      next = typeof body['next_page_token'] === 'string' ? (body['next_page_token'] as string) : ''
      if (!next) break
    }
    return out
  }

  const participants = (meetingId: string) =>
    pages<ZoomApiParticipant>(`/report/meetings/${encodeURIComponent(meetingId)}/participants`, 'participants')

  /** A list Zoom may refuse for want of a permission: read as empty, unless the keys or the rate are the trouble. */
  const orNone = (e: unknown): never[] => {
    if (e instanceof ZoomError && e.status !== 401 && e.status !== 429) return []
    throw e
  }

  /**
   * Who came, as the sessions that ran within 12 hours of this live: one
   * list for each time the link was opened. A weekly class keeps one meeting
   * ID and Zoom answers that ID with its latest session only, so an older
   * mission would get another day's people, and a class whose link was
   * opened again that day (the host's connection dropped and the class
   * restarted; a student came back in after it ended) would get only the
   * last part of it. So the first join is checked, and that day's sessions
   * are always asked for by their own ids as well. They are handed on apart,
   * as Zoom keeps them: as one list, a doubts session that ended twenty
   * minutes before class, or another batch's class on the same link, read as
   * part of this class. The caller picks among them (`pickZoomSession`: the
   * one over the planned time, else the longest, with a second one only when
   * it is the same class picked up again). Never another day's attendance --
   * it says so instead.
   */
  async function sessionsOn(meetingId: string, liveAt: number): Promise<ZoomApiParticipant[][]> {
    const latest = await participants(meetingId)
    const span = spanOf(latest)
    const near = !!span && isThatLive(span.first, liveAt)
    const sessions = await pages<{ uuid?: string; start_time?: string }>(`/past_meetings/${encodeURIComponent(meetingId)}/instances`, 'meetings').catch(orNone)
    const thatDay = sessions
      .map((s) => ({ uuid: s.uuid, at: Date.parse(s.start_time ?? '') }))
      .filter((s): s is { uuid: string; at: number } => !!s.uuid && Number.isFinite(s.at) && isThatLive(s.at, liveAt))
      .sort((a, b) => Math.abs(a.at - liveAt) - Math.abs(b.at - liveAt))
      .slice(0, 4)
    const lists: ZoomApiParticipant[][] = near ? [latest] : []
    for (const s of thatDay) {
      const list = await pages<ZoomApiParticipant>(`/report/meetings/${sessionPath(s.uuid)}/participants`, 'participants').catch(orNone)
      const mine = spanOf(list)
      // Zoom's latest session is in its own list of sessions too: not twice.
      const twice = lists.some((have) => have.length === list.length && spanOf(have)?.first === mine?.first)
      if (mine && !twice) lists.push(list)
    }
    if (lists.length) return lists
    throw new ZoomError(
      span === null
        ? 'Zoom has nobody listed for this class yet. The report comes about 30 minutes after the class ends.'
        : `Zoom's last class on this link was on ${indiaDate(span.first)}, not ${indiaDate(liveAt)}. Upload that day's Zoom file, or change the mission's date.`,
      404,
    )
  }

  return {
    participants,
    sessionsOn,
    /** Everyone in those sessions as one list. Which session each was in is lost, so a class is never picked from this. */
    participantsOn: async (meetingId: string, liveAt: number): Promise<ZoomApiParticipant[]> => (await sessionsOn(meetingId, liveAt)).flat(),
    async registrants(meetingId: string): Promise<Registrant[]> {
      const rows = await pages<{ email?: string; phone?: string; first_name?: string; last_name?: string }>(
        `/meetings/${encodeURIComponent(meetingId)}/registrants?status=approved`,
        'registrants',
      ).catch((e: unknown) => {
        // A meeting without registration has no registrants: match without them.
        if (e instanceof ZoomError && (e.status === 404 || e.status === 400)) return []
        throw e
      })
      return rows.map((r) => ({
        email: r.email?.trim().toLowerCase() || null,
        phone: r.phone ?? null,
        name: [r.first_name, r.last_name].filter(Boolean).join(' ') || null,
      }))
    },
  }
}

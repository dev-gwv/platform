import type { Registrant, ZoomApiParticipant } from '@ipc/domain'
import type { Env } from '../../context'

/**
 * A small Zoom client for the Success Tracker (0324): Server-to-Server OAuth,
 * the participants report of a past meeting, and who registered for it.
 * The keys come from the environment (ZOOM_ACCOUNT_ID, ZOOM_CLIENT_ID,
 * ZOOM_CLIENT_SECRET) and never from code; without them the admin is told to
 * add them and the CSV upload still works. `fetchImpl` is the test seam.
 */

type Fetch = (input: string, init?: RequestInit) => Promise<Response>

export type ZoomKeys = Pick<Env, 'ZOOM_ACCOUNT_ID' | 'ZOOM_CLIENT_ID' | 'ZOOM_CLIENT_SECRET'>

export const zoomConfigured = (env: Partial<ZoomKeys>): boolean =>
  !!env.ZOOM_ACCOUNT_ID?.trim() && !!env.ZOOM_CLIENT_ID?.trim() && !!env.ZOOM_CLIENT_SECRET?.trim()

export class ZoomError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message)
    this.name = 'ZoomError'
  }
}

/** What a person is told when Zoom says no. */
function zoomMessage(status: number, body: unknown): string {
  const code = (body as { code?: number } | null)?.code
  if (status === 401) return 'Zoom refused the keys. Check the Zoom account ID, client ID and secret.'
  if (status === 404 || code === 3001) return 'Zoom has no report for this meeting yet (it appears about 30 minutes after the live ends).'
  if (status === 400 && code === 200) return 'This Zoom app needs the report:read:admin scope.'
  if (status === 429) return 'Zoom asked us to slow down. Try again in a minute.'
  const msg = (body as { message?: string } | null)?.message
  return msg ? `Zoom: ${msg}` : `Zoom answered ${status}.`
}

const HOUR = 3_600_000
const inIndia = (t: number) => new Date(t).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })

/** A session belongs to a live when it began within 12 hours of it (a weekly class reuses one meeting ID). */
export const isThatLive = (startedAt: number, liveAt: number): boolean => Math.abs(startedAt - liveAt) <= 12 * HOUR

/** A session's own id goes into the path encoded twice when it holds a slash (Zoom's rule). */
export const sessionPath = (uuid: string): string => (/^\/|\/\//.test(uuid) ? encodeURIComponent(encodeURIComponent(uuid)) : encodeURIComponent(uuid))

export function zoomClient(env: ZoomKeys, fetchImpl: Fetch = fetch) {
  let token: { value: string; until: number } | null = null

  async function accessToken(): Promise<string> {
    if (token && token.until > Date.now() + 60_000) return token.value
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

  return {
    participants,
    /**
     * Who came to the session that ran on this live's own day. A weekly class
     * keeps one meeting ID and Zoom answers that ID with its latest session
     * only, so an older mission would get another day's people: the first join
     * is checked, and when it is another day the right session is asked for by
     * its own id. Never another day's attendance -- it says so instead.
     */
    async participantsOn(meetingId: string, liveAt: number): Promise<ZoomApiParticipant[]> {
      const latest = await participants(meetingId)
      const joins = latest.map((p) => Date.parse(p.join_time ?? '')).filter(Number.isFinite)
      const first = joins.length ? Math.min(...joins) : null
      if (first !== null && isThatLive(first, liveAt)) return latest
      const sessions = await pages<{ uuid?: string; start_time?: string }>(`/past_meetings/${encodeURIComponent(meetingId)}/instances`, 'meetings').catch((e: unknown) => {
        // The app may not hold the scope for this list; the message below still says what happened.
        if (e instanceof ZoomError && e.status !== 401 && e.status !== 429) return []
        throw e
      })
      const right = sessions
        .map((s) => ({ uuid: s.uuid, at: Date.parse(s.start_time ?? '') }))
        .filter((s): s is { uuid: string; at: number } => !!s.uuid && Number.isFinite(s.at) && isThatLive(s.at, liveAt))
        .sort((a, b) => Math.abs(a.at - liveAt) - Math.abs(b.at - liveAt))[0]
      if (right) return pages<ZoomApiParticipant>(`/report/meetings/${sessionPath(right.uuid)}/participants`, 'participants')
      throw new ZoomError(
        first === null
          ? 'Zoom has nobody listed for this meeting yet (the report appears about 30 minutes after the live ends).'
          : `Zoom's last session with this meeting ID was on ${inIndia(first)}, not ${inIndia(liveAt)}. Check the mission's date and meeting ID, or upload that day's CSV.`,
        404,
      )
    },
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

import { describe, expect, it } from 'vitest'
import type { TransactionSql } from 'postgres'
import { pickSession, visitsFromApi } from '@ipc/domain'
import { batch, live } from './fixture'
import { cameWords, fetchSheetRows, prepareAttendance, sheetCsvUrl, sheetReader, SheetError } from './sync'
import { meetingIdFrom, sessionPath, ZOOM_OFF, zoomAllowed, zoomClient, zoomConfigured } from './zoom'

const KEYS = { ZOOM_ACCOUNT_ID: 'acc', ZOOM_CLIENT_ID: 'cid', ZOOM_CLIENT_SECRET: 'secret' }

/** A stand-in for the database that answers `company_can` and counts how often it was asked. */
function fakeSql(can: boolean) {
  const asked: unknown[][] = []
  const tag = (_strings: TemplateStringsArray, ...values: unknown[]) => {
    asked.push(values)
    return Promise.resolve([{ ok: can }])
  }
  return { sql: tag as unknown as TransactionSql, asked }
}

describe('who may read Zoom', () => {
  it('needs the server’s keys and the studio switched on for them', async () => {
    const on = fakeSql(true)
    expect(await zoomAllowed(KEYS, on.sql, 'studio-1')).toBe(true)
    expect(on.asked).toEqual([['studio-1']])
    expect(await zoomAllowed(KEYS, fakeSql(false).sql, 'studio-2')).toBe(false)
    // No keys: the studio is not even looked up.
    const off = fakeSql(true)
    expect(await zoomAllowed({}, off.sql, 'studio-1')).toBe(false)
    expect(off.asked).toEqual([])
    expect(zoomConfigured({})).toBe(false)
    expect(zoomConfigured({ ZOOM_ACCOUNT_ID: 'a', ZOOM_CLIENT_ID: 'b', ZOOM_CLIENT_SECRET: ' ' })).toBe(false)
  })

  it('tells a studio without Zoom to upload the file, and never names a key', async () => {
    expect(ZOOM_OFF).toBe('Zoom is not connected for your studio. Upload the Zoom file after each live class.')
    const refused = zoomClient(KEYS, async () => Response.json({ reason: 'bad' }, { status: 401 }))
    const said = await refused.participants('81234567890').catch((e: Error) => e.message)
    expect(said).toMatch(/refused the keys/)
    const noReport = zoomClient(KEYS, async (url) => (url.includes('oauth') ? Response.json({ access_token: 't' }) : Response.json({ code: 3001 }, { status: 404 })))
    const scope = zoomClient(KEYS, async (url) => (url.includes('oauth') ? Response.json({ access_token: 't' }) : Response.json({ code: 200 }, { status: 400 })))
    for (const message of [said, await noReport.participants('1').catch((e: Error) => e.message), await scope.participants('1').catch((e: Error) => e.message), ZOOM_OFF]) {
      expect(message).not.toMatch(/ZOOM_|client id|account id|secret|scope|report:read/i)
    }
  })

  it('reads the meeting ID out of a join link', () => {
    expect(meetingIdFrom('https://us02web.zoom.us/j/81234567890?pwd=abc')).toBe('81234567890')
    expect(meetingIdFrom('https://zoom.us/j/812345678')).toBe('812345678')
    expect(meetingIdFrom('https://zoom.us/j/81234567890/')).toBe('81234567890')
    expect(meetingIdFrom('https://zoom.us/j/8123')).toBeNull()
    expect(meetingIdFrom('https://zoom.us/my/asha.studio')).toBeNull()
    expect(meetingIdFrom('https://meet.google.com/abc-defg-hij')).toBeNull()
    expect(meetingIdFrom(null)).toBeNull()
  })
})

describe('the Zoom client', () => {
  it('gets a token once, follows pages, and treats a meeting without registration as none', async () => {
    const calls: string[] = []
    const fake = async (url: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? 'GET'} ${url}`)
      if (url.startsWith('https://zoom.us/oauth/token')) {
        expect(init?.headers).toMatchObject({ Authorization: `Basic ${Buffer.from('cid:secret').toString('base64')}` })
        return Response.json({ access_token: 'tok', expires_in: 3600 })
      }
      if (url.includes('/registrants')) return Response.json({ code: 3043, message: 'Registration not enabled' }, { status: 400 })
      if (url.includes('next_page_token=p2'))
        return Response.json({ participants: [{ name: 'B', join_time: '2026-12-05T05:30:00Z', leave_time: '2026-12-05T07:00:00Z' }], next_page_token: '' })
      return Response.json({
        participants: [{ name: 'A', user_email: 'a@x.test', join_time: '2026-12-05T05:30:00Z', leave_time: '2026-12-05T07:30:00Z' }],
        next_page_token: 'p2',
      })
    }
    const zoom = zoomClient(KEYS, fake)
    // Asked together, as a sync does: still one token.
    const [people, registrants] = await Promise.all([zoom.participants('81234567890'), zoom.registrants('81234567890')])
    expect(people.map((p) => p.name)).toEqual(['A', 'B'])
    expect(registrants).toEqual([])
    expect(calls.filter((c) => c.includes('oauth')).length).toBe(1)
    expect(calls).toContain('GET https://api.zoom.us/v2/report/meetings/81234567890/participants?page_size=300')
  })

  const day = (d: string, name: string, from = '05:30', to = '07:00') => ({ name, join_time: `${d}T${from}:00Z`, leave_time: `${d}T${to}:00Z` })
  const at = (d: string) => Date.parse(`${d}T05:30:00Z`)

  it('reads the session of the live’s own day when a weekly class keeps one meeting ID', async () => {
    const calls: string[] = []
    const client = (instances: Response | (() => Response)) =>
      zoomClient({ ZOOM_ACCOUNT_ID: 'a', ZOOM_CLIENT_ID: 'b', ZOOM_CLIENT_SECRET: 'c' }, async (url) => {
        calls.push(url)
        if (url.includes('oauth')) return Response.json({ access_token: 't' })
        if (url.includes('/instances')) return typeof instances === 'function' ? instances() : instances
        if (url.includes(sessionPath('/ab//c=='))) return Response.json({ participants: [day('2026-12-15', 'Last week')] })
        return Response.json({ participants: [day('2026-12-22', 'Today')] })
      })
    const list = () => Response.json({ meetings: [{ uuid: 'xyz==', start_time: '2026-12-22T05:28:00Z' }, { uuid: '/ab//c==', start_time: '2026-12-15T05:25:00Z' }] })

    expect((await client(list).participantsOn('81234567890', at('2026-12-22'))).map((p) => p.name)).toEqual(['Today'])
    expect(calls.some((u) => u.includes('/instances'))).toBe(false)
    expect((await client(list).participantsOn('81234567890', at('2026-12-15'))).map((p) => p.name)).toEqual(['Last week'])
    expect(calls.at(-1)).toContain('%252Fab%252F%252Fc%253D%253D')
    // No session that day, or the app may not list sessions: said plainly, never another day's people.
    await expect(client(list).participantsOn('81234567890', at('2026-12-08'))).rejects.toThrow(/was on 22 Dec, not 8 Dec/)
    await expect(client(() => Response.json({ code: 4711, message: 'scope' }, { status: 400 })).participantsOn('81234567890', at('2026-12-15'))).rejects.toThrow(/not 15 Dec/)
  })

  it('when the link was used again later that day, still finds the class: the session over the planned time', async () => {
    // The class ran 11:00-12:30 India (05:30-07:00 UTC); the same link was used for a one-to-one that evening.
    const sessions: Record<string, ReturnType<typeof day>[]> = {
      morning: [day('2026-12-22', 'Asha'), day('2026-12-22', 'Ravi'), day('2026-12-22', 'Host')],
      evening: [day('2026-12-22', 'Host', '13:00', '13:20'), day('2026-12-22', 'Ravi', '13:01', '13:19')],
    }
    const zoom = zoomClient(KEYS, async (url) => {
      if (url.includes('oauth')) return Response.json({ access_token: 't' })
      if (url.includes('/instances'))
        return Response.json({ meetings: [{ uuid: 'evening', start_time: '2026-12-22T13:00:00Z' }, { uuid: 'morning', start_time: '2026-12-22T05:29:00Z' }] })
      if (url.includes('/report/meetings/morning/')) return Response.json({ participants: sessions['morning'] })
      // Zoom answers the meeting ID with its latest session: the evening one.
      return Response.json({ participants: sessions['evening'] })
    })
    const all = await zoom.participantsOn('81234567890', at('2026-12-22'), 120)
    // Both sessions of the day come back, the evening one once; the one rule then takes the class.
    expect(all).toHaveLength(5)
    const picked = pickSession(visitsFromApi(all), '2026-12-22T05:30:00.000Z', 120)
    expect(picked.ok && picked.session.visits.map((v) => v.name).sort()).toEqual(['Asha', 'Host', 'Ravi'])
  })

  it('says so when Zoom has nobody listed yet', async () => {
    const zoom = zoomClient(KEYS, async (url) => (url.includes('oauth') ? Response.json({ access_token: 't' }) : Response.json({ participants: [], meetings: [] })))
    await expect(zoom.participantsOn('81234567890', at('2026-12-22'))).rejects.toThrow(/nobody listed for this class yet/)
  })
})

describe('attendance from a Zoom file', () => {
  it('matches, then applies the admin’s links', () => {
    const d = batch()
    const left = new Date(new Date(live(9)).getTime() + 7200000).toISOString()
    const visits = [
      { name: 'Priya S', email: 'priya@mail.test', joined_at: live(9), left_at: left },
      { name: 'Galaxy S21', email: null, joined_at: live(9), left_at: left },
    ]
    const first = prepareAttendance(d, d.missions[8]!, visits)
    expect(first.rows.map((r) => [r.zoom_name, r.member_id, r.matched_by])).toEqual([
      ['Galaxy S21', null, null],
      ['Priya S', 'priya', 'email'],
    ])
    expect(cameWords(first)).toBe('1 student came, 1 name to link.')
    const linked = prepareAttendance(d, d.missions[8]!, visits, [], { 'name:galaxy s21': 'rohan', 'priya@mail.test': null, 'name:junk': 'nobody' })
    expect(linked.rows.map((r) => [r.zoom_name, r.member_id, r.matched_by])).toEqual([
      ['Galaxy S21', 'rohan', 'manual'],
      ['Priya S', null, null],
    ])
    // "Not a student", now or remembered from an earlier week: not left to link.
    const host = [...visits, { name: 'IPC Host', email: null, joined_at: live(9), left_at: left }]
    const quiet = prepareAttendance(d, d.missions[8]!, host, [], { 'name:galaxy s21': 'ignore' })
    expect(quiet.rows.filter((r) => !r.member_id).map((r) => [r.zoom_name, r.matched_by])).toEqual([
      ['Galaxy S21', 'ignored'],
      ['IPC Host', 'ignored'],
    ])
    expect(cameWords(quiet)).toBe('1 student came.')
  })
})

describe('the student list sheet', () => {
  it('reads a shared sheet as CSV, and says so when it is private', async () => {
    const link = 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit'
    expect(sheetCsvUrl(`${link}#gid=42`)).toBe('https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/export?format=csv&gid=42')
    expect(sheetCsvUrl('https://example.com/sheet')).toBeNull()
    const csv = async () => new Response('Name,Phone\nPriya,9876543210\n', { headers: { 'content-type': 'text/csv' } })
    expect(await fetchSheetRows(link, csv)).toEqual([
      ['Name', 'Phone'],
      ['Priya', '9876543210'],
    ])
    const login = async () => new Response('<html>Sign in</html>', { headers: { 'content-type': 'text/html; charset=utf-8' } })
    await expect(fetchSheetRows(link, login)).rejects.toThrow(SheetError)
    await expect(fetchSheetRows('https://example.com/sheet', csv)).rejects.toThrow(/not a Google Sheets link/)
  })

  it('can read a private sheet only when the server has its own Google account, key and all', () => {
    expect(sheetReader({})).toBeNull()
    expect(sheetReader({ GOOGLE_SA_EMAIL: 'reader@project.iam.gserviceaccount.com' })).toBeNull()
    expect(sheetReader({ GOOGLE_SA_EMAIL: ' reader@project.iam.gserviceaccount.com ', GOOGLE_SA_PRIVATE_KEY: 'k' })).toBe('reader@project.iam.gserviceaccount.com')
  })
})

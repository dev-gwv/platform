import { describe, expect, it, beforeEach } from 'vitest'
import { resolveAccess } from '@ipc/permissions'
import { stLeaders, stSignInResponse, stStudentState } from '@ipc/contracts'
import app from '../../index'
import { studentStateOf } from './shared'
import { overviewOf } from './overview'
import { leaderInputs, leadersOf } from './leaders'
import { batch, live, NOW } from './fixture'
import { prepareAttendance, fetchSheetRows, sheetCsvUrl, SheetError } from './sync'
import { sessionPath, zoomClient, zoomConfigured } from './zoom'
import { addressKey } from '../../middleware/security'
import { joinName, recordJoin, resetSignInLimits, signInLimits } from './routes-student'

describe('what a student sees', () => {
  it('is their own progress, rank and missions, and no one else’s details', () => {
    const s = stStudentState.parse(studentStateOf(batch(), 'priya', NOW))
    expect(s.me).toEqual({
      name: 'Priya Shah',
      first_name: 'Priya',
      initials: 'PS',
      phone_masked: '•••••• 3210',
    })
    expect(s.progress).toMatchObject({
      attended: 6,
      stayed: 5,
      past: 8,
      rank: 2,
      of: 3,
      possible: 3200,
      points: 2300,
      success_pct: 71,
    })
    expect(s.missions.map((m) => m.state).slice(0, 9)).toEqual([
      'done',
      'done',
      'left',
      'done',
      'done',
      'done',
      'missed',
      'missed',
      'next',
    ])
    // The join link only for a live still to come; a recording once there is one.
    expect(s.missions[0]!.join_url).toBeNull()
    expect(s.missions[8]!.join_url).toBe('https://zoom.us/j/81234567890')
    expect(s.missions[0]!.attendance).toMatchObject({
      minutes: 118,
      stayed: true,
      // The room emptied when the second-last person left (0343), not when the last device did.
      session_minutes: 118,
    })
    const text = JSON.stringify(s)
    for (const leak of [
      '9811122233',
      'rohan@mail.test',
      'Sneha',
      'Rohan',
      '9876543210',
      'priya@mail.test',
    ])
      expect(text).not.toContain(leak)
    expect(studentStateOf(batch(), 'stranger', NOW)).toBeNull()
  })

  it('leaders show a first name, a last initial and numbers -- never a phone or an email', () => {
    const d = batch()
    const l = stLeaders.parse(leadersOf(leaderInputs(d, 'priya', NOW), 'batch', 'Batch 7', ['x']))
    expect(l.rows.map((r) => [r.rank, r.name, r.points, r.attended, r.you])).toEqual([
      [1, 'Sneha K.', 3200, 8, false],
      [2, 'Priya S.', 2300, 6, true],
      [3, 'Rohan V.', 300, 1, false],
    ])
    const text = JSON.stringify(l)
    for (const m of d.members) {
      expect(text).not.toContain(m.phone_norm!)
      expect(text).not.toContain(m.email!)
    }
    expect(Object.keys(l.rows[0]!).sort()).toEqual([
      'attended',
      'initials',
      'name',
      'past',
      'points',
      'rank',
      'you',
    ])
  })

  it('all time adds up one person across batches by their number', () => {
    const d = batch()
    const older = batch()
    older.members = older.members.map((m) => ({ ...m, id: `old-${m.id}` }))
    older.attendance = older.attendance.map((a) => ({
      ...a,
      member_id: a.member_id ? `old-${a.member_id}` : null,
    }))
    const all = leadersOf(
      [
        ...leaderInputs(d, 'priya', NOW),
        ...leaderInputs(older, null, NOW).map((i) => ({ ...i, you: i.key === '9876543210' })),
      ],
      'all',
      'Batch 7',
      [],
    )
    expect(all.rows).toHaveLength(3)
    expect(all.rows.find((r) => r.you)).toMatchObject({ points: 4600, attended: 12 })
  })
})

describe('the admin overview', () => {
  it('counts the last live, the unmatched, and who is at risk', () => {
    const o = overviewOf(batch(), NOW, false)
    expect(o.week).toBe(9)
    expect(o.students).toBe(3)
    expect(o.last_live).toEqual({ number: 8, came: 1, stayed: 1, pct: 33 })
    expect(o.unmatched).toBe(1)
    expect(o.at_risk.map((r) => [r.name, r.reason])).toEqual([
      ['Priya Shah', 'Missed missions 7 and 8'],
      ['Rohan Kumar Verma', 'Missed missions 7 and 8'],
    ])
    expect(o.missions[7]).toMatchObject({ came: 1, till_end: 1, unmatched: 1, past: true })
    expect(o.missions[8]).toMatchObject({ came: null, past: false })
    expect(o.zoom.configured).toBe(false)
  })
})

describe('attendance from a Zoom CSV', () => {
  it('matches, then applies the admin’s links', () => {
    const d = batch()
    const visits = [
      {
        name: 'Priya S',
        email: 'priya@mail.test',
        joined_at: live(9),
        left_at: new Date(new Date(live(9)).getTime() + 7200000).toISOString(),
      },
      {
        name: 'Galaxy S21',
        email: null,
        joined_at: live(9),
        left_at: new Date(new Date(live(9)).getTime() + 7200000).toISOString(),
      },
    ]
    const first = prepareAttendance(d, d.missions[8]!, visits)
    expect(first.rows.map((r) => [r.zoom_name, r.member_id, r.matched_by])).toEqual([
      ['Galaxy S21', null, null],
      ['Priya S', 'priya', 'email'],
    ])
    const linked = prepareAttendance(d, d.missions[8]!, visits, [], {
      'name:galaxy s21': 'rohan',
      'priya@mail.test': null,
      'name:junk': 'nobody',
    })
    expect(linked.rows.map((r) => [r.zoom_name, r.member_id, r.matched_by])).toEqual([
      ['Galaxy S21', 'rohan', 'manual'],
      ['Priya S', null, null],
    ])
    // "Not a student", now or remembered from an earlier week: not left to link.
    const host = [
      ...visits,
      { name: 'IPC Host', email: null, joined_at: live(9), left_at: visits[0]!.left_at },
    ]
    const quiet = prepareAttendance(d, d.missions[8]!, host, [], { 'name:galaxy s21': 'ignore' })
    expect(quiet.rows.filter((r) => !r.member_id).map((r) => [r.zoom_name, r.matched_by])).toEqual([
      ['Galaxy S21', 'ignored'],
      ['IPC Host', 'ignored'],
    ])
  })
})

describe('the Zoom client', () => {
  it('gets a token once, follows pages, and treats a meeting without registration as none', async () => {
    const calls: string[] = []
    const fake = async (url: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? 'GET'} ${url}`)
      if (url.startsWith('https://zoom.us/oauth/token')) {
        expect(init?.headers).toMatchObject({
          Authorization: `Basic ${Buffer.from('cid:secret').toString('base64')}`,
        })
        return Response.json({ access_token: 'tok', expires_in: 3600 })
      }
      if (url.includes('/registrants'))
        return Response.json({ code: 3043, message: 'Registration not enabled' }, { status: 400 })
      if (url.includes('next_page_token=p2'))
        return Response.json({
          participants: [
            { name: 'B', join_time: '2026-12-05T05:30:00Z', leave_time: '2026-12-05T07:00:00Z' },
          ],
          next_page_token: '',
        })
      return Response.json({
        participants: [
          {
            name: 'A',
            user_email: 'a@x.test',
            join_time: '2026-12-05T05:30:00Z',
            leave_time: '2026-12-05T07:30:00Z',
          },
        ],
        next_page_token: 'p2',
      })
    }
    const zoom = zoomClient(
      { ZOOM_ACCOUNT_ID: 'acc', ZOOM_CLIENT_ID: 'cid', ZOOM_CLIENT_SECRET: 'secret' },
      fake,
    )
    const people = await zoom.participants('81234567890')
    expect(people.map((p) => p.name)).toEqual(['A', 'B'])
    expect(await zoom.registrants('81234567890')).toEqual([])
    expect(calls.filter((c) => c.includes('oauth')).length).toBe(1)
    expect(calls[1]).toBe(
      'GET https://api.zoom.us/v2/report/meetings/81234567890/participants?page_size=300',
    )
  })

  it('reads the session of the live’s own day when a weekly class keeps one meeting ID', async () => {
    const day = (d: string, name: string) => ({ name, join_time: `${d}T05:30:00Z`, leave_time: `${d}T07:00:00Z` })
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
    const at = (d: string) => Date.parse(`${d}T05:30:00Z`)

    expect((await client(list).participantsOn('81234567890', at('2026-12-22'))).map((p) => p.name)).toEqual(['Today'])
    expect(calls.some((u) => u.includes('/instances'))).toBe(false)
    expect((await client(list).participantsOn('81234567890', at('2026-12-15'))).map((p) => p.name)).toEqual(['Last week'])
    expect(calls.at(-1)).toContain('%252Fab%252F%252Fc%253D%253D')
    // No session that day, or the app may not list sessions: said plainly, never another day's people.
    await expect(client(list).participantsOn('81234567890', at('2026-12-08'))).rejects.toThrow(/was on 22 Dec, not 8 Dec/)
    await expect(client(() => Response.json({ code: 4711, message: 'scope' }, { status: 400 })).participantsOn('81234567890', at('2026-12-15'))).rejects.toThrow(/not 15 Dec/)
  })

  it('says what is wrong when Zoom refuses, and is off without keys', async () => {
    const zoom = zoomClient(
      { ZOOM_ACCOUNT_ID: 'a', ZOOM_CLIENT_ID: 'b', ZOOM_CLIENT_SECRET: 'c' },
      async () => Response.json({ reason: 'bad' }, { status: 401 }),
    )
    await expect(zoom.participants('81234567890')).rejects.toThrow(/refused the keys/)
    expect(zoomConfigured({})).toBe(false)
    expect(
      zoomConfigured({ ZOOM_ACCOUNT_ID: 'a', ZOOM_CLIENT_ID: 'b', ZOOM_CLIENT_SECRET: ' ' }),
    ).toBe(false)
  })
})

describe('the paid list sheet', () => {
  it('reads a shared sheet as CSV, and says so when it is private', async () => {
    expect(
      sheetCsvUrl(
        'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit#gid=42',
      ),
    ).toBe(
      'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/export?format=csv&gid=42',
    )
    expect(sheetCsvUrl('https://example.com/sheet')).toBeNull()
    const csv = async () =>
      new Response('Name,Phone\nPriya,9876543210\n', { headers: { 'content-type': 'text/csv' } })
    expect(
      await fetchSheetRows(
        'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit',
        csv,
      ),
    ).toEqual([
      ['Name', 'Phone'],
      ['Priya', '9876543210'],
    ])
    const login = async () =>
      new Response('<html>Sign in</html>', {
        headers: { 'content-type': 'text/html; charset=utf-8' },
      })
    await expect(
      fetchSheetRows(
        'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit',
        login,
      ),
    ).rejects.toThrow(SheetError)
  })
})

describe('who may open it', () => {
  it('is the owner and admins by default; managers and employees are not', () => {
    expect(
      resolveAccess({ role: 'super_admin', isOwner: true }).hasAction('success_tracker', 'edit'),
    ).toBe(true)
    expect(
      resolveAccess({ role: 'admin', isOwner: false }).hasAction('success_tracker', 'edit'),
    ).toBe(true)
    expect(resolveAccess({ role: 'manager', isOwner: false }).hasModule('success_tracker')).toBe(
      false,
    )
    expect(resolveAccess({ role: 'employee', isOwner: false }).hasModule('success_tracker')).toBe(
      false,
    )
  })
})

describe('the student API', () => {
  beforeEach(() => resetSignInLimits())
  const env = { ENVIRONMENT: 'test' }
  const post = (body: unknown, ip = '198.51.100.7') =>
    app.request(
      '/public/success/sign-in',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip },
        body: JSON.stringify(body),
      },
      env,
    )

  it('needs a session for anything but signing in, and the studio app needs a studio sign-in', async () => {
    expect((await app.request('/public/success/me', {}, env)).status).toBe(401)
    expect(
      (
        await app.request(
          '/public/success/leaders',
          { headers: { Authorization: 'Bearer short' } },
          env,
        )
      ).status,
    ).toBe(401)
    expect((await app.request('/success/batches', {}, env)).status).toBe(401)
  })

  it('refuses a number that is not a mobile before looking anything up', async () => {
    expect((await post({ phone: '12345' })).status).toBe(422)
    expect((await post({ phone: '5876543210' })).status).toBe(422)
  })

  it('stops a number tried too often, from any address', async () => {
    for (let i = 0; i < 10; i++)
      signInLimits.perNumber.hit('n|9876543210', Date.now(), 3600_000, 10)
    const r = await post({ phone: '+91 98765 43210' }, '203.0.113.9')
    expect(r.status).toBe(429)
    expect(((await r.json()) as { error: string }).error).toMatch(/Too many tries/)
  })

  // Open sign-in (0327): a new number joins an open batch with a name.
  it('takes a name of 2 to 60 letters, spaces tidied, and refuses a bad one before looking anything up', async () => {
    expect(joinName('  Neha   Rao ')).toBe('Neha Rao')
    expect(joinName('N')).toBeNull()
    expect(joinName('x'.repeat(61))).toBeNull()
    const r = await post({ phone: '9876543210', name: 'N' })
    expect(r.status).toBe(422)
    expect(((await r.json()) as { error: string }).error).toMatch(/your name/)
  })

  it('lets an address make 10 new members an hour, then stops it', async () => {
    const ip = '203.0.113.20'
    for (let i = 0; i < 10; i++) recordJoin(addressKey(ip), Date.now())
    const r = await post({ phone: '9876543211', name: 'Neha Rao' }, ip)
    expect(r.status).toBe(429)
  })

  it('answers "what is your name?" with the batch it will join, and nothing about anyone', () => {
    const ask = stSignInResponse.parse({
      status: 'name',
      batch_id: 'f3240000-0000-4000-8000-0000000000a7',
      batch_name: 'Batch 7',
      program_name: 'Wedding Photography Mastery',
      member_id: 'f3240000-0000-4000-8000-0000000000c1',
    })
    expect(Object.keys(ask).sort()).toEqual(['batch_id', 'batch_name', 'program_name', 'status'])
  })
})

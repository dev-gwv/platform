import { describe, expect, it } from 'vitest'
import {
  DEFAULT_SUCCESS_SETTINGS,
  atRisk,
  howPointsWork,
  memberProgress,
  minutesWithin,
  missionMax,
  phoneNorm,
  publicName,
  rankMembers,
  roomSpan,
  sessionWindow,
  stayedTillEnd,
  successSettings,
  type MissionInput,
} from './success'

const S = DEFAULT_SUCCESS_SETTINGS
const at = (hhmm: string, day = '2026-12-05') => `${day}T${hhmm}:00+05:30`
const NOW = new Date('2026-12-15T12:00:00+05:30').getTime()

/** 12 weekly missions at 11 am from 24 Oct; the first 8 have run by NOW. */
const missions: MissionInput[] = Array.from({ length: 12 }, (_, i) => ({
  id: `m${i + 1}`,
  number: i + 1,
  live_at: new Date(Date.UTC(2026, 9, 24, 5, 30) + i * 7 * 86400000).toISOString(),
  duration_min: 120,
}))

describe('settings', () => {
  it('defaults to 1,000 points a mission: 300 live, 100 till the end, 500 assignment, 100 quality', () => {
    expect(missionMax(S)).toBe(1000)
    expect(missionMax(S) * 12).toBe(12000)
    expect(S.points.streak_bonus).toBe(0)
    expect(S.stayed).toEqual({ min_pct: 80, last_min: 10 })
    expect(S.certificate_pct).toBe(80)
  })

  it('fills what a batch left out and refuses nonsense', () => {
    const s = successSettings({
      points: { live: '250', till_end: -5, streak_bonus: 20 },
      stayed: { min_pct: 400 },
      certificate_pct: 'x',
    })
    expect(s.points.live).toBe(250)
    expect(s.points.till_end).toBe(0)
    expect(s.points.assignment).toBe(500)
    expect(s.points.streak_bonus).toBe(20)
    expect(s.stayed).toEqual({ min_pct: 100, last_min: 10 })
    expect(s.certificate_pct).toBe(80)
    expect(successSettings(null)).toEqual(S)
  })
})

describe('stayed till the end', () => {
  const w = sessionWindow(at('11:00'), 120, [{ joined_at: at('10:58'), left_at: at('13:00') }])!

  it('needs 80% of the session and to be there when the last 10 minutes began', () => {
    expect(stayedTillEnd([{ joined_at: at('11:02'), left_at: at('12:58') }], w, S.stayed)).toBe(
      true,
    )
    // Long enough, but gone 20 minutes before the end.
    expect(stayedTillEnd([{ joined_at: at('10:55'), left_at: at('12:40') }], w, S.stayed)).toBe(
      false,
    )
    // Came for the last half hour only.
    expect(stayedTillEnd([{ joined_at: at('12:30'), left_at: at('13:00') }], w, S.stayed)).toBe(
      false,
    )
  })

  it('counts a rejoin once and the gap not at all', () => {
    const visits = [
      { joined_at: at('11:00'), left_at: at('11:50') },
      { joined_at: at('11:45'), left_at: at('12:00') },
      { joined_at: at('12:10'), left_at: at('13:00') },
    ]
    expect(minutesWithin(visits, w.start, w.end)).toBe(110)
    expect(stayedTillEnd(visits, w, S.stayed)).toBe(true)
    expect(stayedTillEnd(visits, w, { min_pct: 95, last_min: 10 })).toBe(false)
  })

  it('ends the session when the host ended it, not at the planned time', () => {
    const early = sessionWindow(at('11:00'), 120, [
      { joined_at: at('11:00'), left_at: at('12:30') },
      { joined_at: at('11:05'), left_at: at('12:29') },
    ])!
    expect((early.end - early.start) / 60000).toBe(90)
    expect(stayedTillEnd([{ joined_at: at('11:05'), left_at: at('12:29') }], early, S.stayed)).toBe(
      true,
    )
    // Nobody's leave known: the planned end.
    const planned = sessionWindow(at('11:00'), 120, [])!
    expect((planned.end - planned.start) / 60000).toBe(120)
  })
})

describe('a member’s progress', () => {
  const att = (n: number, minutes: number, stayed: boolean) => ({
    mission_id: `m${n}`,
    minutes,
    stayed_to_end: stayed,
  })

  it('counts only missions whose live time has passed, and no assignment points before part 2', () => {
    const p = memberProgress(
      S,
      missions,
      [att(1, 120, true), att(2, 60, false), att(4, 118, true)],
      NOW,
    )
    // 24 Oct + 7 weeks = 12 Dec is mission 8; 19 Dec is mission 9.
    expect(p.past).toBe(8)
    expect(p.possible).toBe(8 * 400)
    expect(p.points).toBe(300 * 3 + 100 * 2)
    expect(p.success_pct).toBe(Math.floor((1100 / 3200) * 100))
    expect(p.attended).toBe(3)
    expect(p.stayed).toBe(2)
    expect(p.missions.map((m) => m.state)).toEqual([
      'done',
      'left',
      'missed',
      'done',
      'missed',
      'missed',
      'missed',
      'missed',
      'next',
      'later',
      'later',
      'later',
    ])
  })

  it('is 100% for someone who came to every live and stayed', () => {
    const all = missions.slice(0, 8).map((m) => att(m.number, 120, true))
    const p = memberProgress(S, missions, all, NOW)
    expect(p.success_pct).toBe(100)
    expect(p.points).toBe(3200)
    expect(p.streak).toBe(8)
  })

  it('counts an assignment once it is due (or passed early); only a pass earns; late is half', () => {
    const due = (n: number) =>
      new Date(new Date(missions[n - 1]!.live_at!).getTime() + 4 * 86400000).toISOString()
    const work = [
      { id: 'a1', mission_id: 'm1', due_at: due(1), passed: { on_time: true, quality: 0.8 } },
      { id: 'a2', mission_id: 'm2', due_at: due(2), passed: { on_time: false, quality: null } },
      // Due, not passed (never sent, or waiting for a mentor): possible, nothing earned.
      { id: 'a3', mission_id: 'm3', due_at: due(3), passed: null },
      // Not due yet and not passed: not counted, so nobody's % drops after a live.
      { id: 'a8', mission_id: 'm8', due_at: '2026-12-16T18:29:00Z', passed: null },
      // A monthly one, passed early: counted and earned.
      {
        id: 'mm',
        mission_id: null,
        due_at: '2026-12-31T18:29:00Z',
        passed: { on_time: true, quality: 1 },
      },
    ]
    const p = memberProgress(S, missions, [att(1, 120, true), att(2, 120, true)], NOW, work)
    // Mission 2's late pass has no score: its quality bonus (100) is neither possible nor earned.
    expect(p.possible).toBe(8 * 400 + 3 * 600 + 600 - 100)
    expect(p.points).toBe(400 + 500 + 80 + 400 + 250 + 600)
    expect(p.work).toEqual({ due: 4, passed: 3 })
    expect(p.missions[0]).toMatchObject({ points: 980, possible: 1000 })
    expect(p.missions[7]).toMatchObject({ points: 0, possible: 400 })
  })

  it('counts the streak back from the latest mission, and pays a streak bonus only when it is on', () => {
    const a = [att(6, 100, true), att(7, 100, true), att(8, 100, false)]
    expect(memberProgress(S, missions, a, NOW).streak).toBe(3)
    expect(memberProgress(S, missions, [att(7, 100, true)], NOW).streak).toBe(0)
    const on = successSettings({ points: { streak_bonus: 50 } })
    expect(
      memberProgress(on, missions, a, NOW).points - memberProgress(S, missions, a, NOW).points,
    ).toBe(100)
  })

  it('is 0% with nothing past yet', () => {
    expect(memberProgress(S, missions, [], new Date('2026-10-01').getTime()).success_pct).toBe(0)
  })

  it('is at risk after missing the last two lives', () => {
    expect(atRisk(memberProgress(S, missions, [att(1, 100, true)], NOW))).toBe(true)
    expect(atRisk(memberProgress(S, missions, [att(8, 100, true)], NOW))).toBe(false)
    expect(atRisk(memberProgress(S, missions, [att(7, 100, false)], NOW))).toBe(false)
  })
})

describe('ranking and what others see', () => {
  it('ranks by points, then attendance; ties share a rank', () => {
    const r = rankMembers([
      { id: 'a', name: 'Aman', points: 800, attended: 3 },
      { id: 'b', name: 'Bina', points: 900, attended: 3 },
      { id: 'c', name: 'Chetan', points: 800, attended: 3 },
      { id: 'd', name: 'Dev', points: 800, attended: 2 },
    ])
    expect(r.map((x) => [x.id, x.rank])).toEqual([
      ['b', 1],
      ['a', 2],
      ['c', 2],
      ['d', 4],
    ])
  })

  it('shows a first name and a last initial only', () => {
    expect(publicName('Priya  Shah')).toBe('Priya S.')
    expect(publicName('Rohan kumar Verma')).toBe('Rohan V.')
    expect(publicName('Sneha')).toBe('Sneha')
    expect(publicName('  ')).toBe('Student')
    // The list's stand-in for a missing name: the last digits of a phone number are nobody's surname.
    expect(publicName('Student 3210')).toBe('Student')
    expect(publicName('Student')).toBe('Student')
    expect(publicName('Student Kumar')).toBe('Student K.')
  })

  it('writes how points work from the batch’s own numbers', () => {
    expect(howPointsWork(S, false)).toEqual(['Come to the live 300', 'Stay till the end +100'])
    expect(howPointsWork(successSettings({ points: { streak_bonus: 10 } }), true)).toEqual([
      'Come to the live 300',
      'Stay till the end +100',
      'Assignment on time 500 (late 250)',
      'Quality bonus up to +100',
      'Each week in a streak +10',
    ])
  })

  it('keeps the last ten digits of an Indian mobile', () => {
    expect(phoneNorm('+91 98765 43210')).toBe('9876543210')
    expect(phoneNorm('09876543210')).toBe('9876543210')
    expect(phoneNorm('12345')).toBeNull()
    expect(phoneNorm('5876543210')).toBeNull()
  })
})

describe('nothing is held against anyone before the data is in (0344)', () => {
  const came = (id: string) => ({ mission_id: id, minutes: 118, stayed_to_end: true })
  // Missions 1 and 2 are recorded; mission 3 has just started and is not.
  const three: MissionInput[] = [1, 2, 3].map((n) => ({
    id: `m${n}`,
    number: n,
    live_at: new Date(Date.UTC(2026, 11, 1 + (n - 1) * 7, 5, 30)).toISOString(),
    duration_min: 120,
    recorded: n < 3,
  }))
  const live3 = new Date(three[2]!.live_at!).getTime()

  it('reads "live" while the class is on, and counts nothing for it', () => {
    const before = memberProgress(S, three, [came('m1'), came('m2')], live3 - 10 * 60_000)
    const during = memberProgress(S, three, [came('m1'), came('m2')], live3 + 20 * 60_000)
    expect(during.missions[2]!.state).toBe('live')
    expect(during).toMatchObject({ success_pct: before.success_pct, streak: before.streak, past: 2, possible: before.possible })
    expect(atRisk(memberProgress(S, three, [], live3 + 20 * 60_000))).toBe(true)
    expect(atRisk(memberProgress(S, three, [came('m1')], live3 + 20 * 60_000))).toBe(false)
  })

  it('still reads "live" while the class is on even if something was already saved for it', () => {
    const marked = three.map((m) => ({ ...m, recorded: true }))
    expect(memberProgress(S, marked, [came('m1'), came('m2')], live3 + 20 * 60_000).missions[2]!.state).toBe('live')
    expect(memberProgress(S, marked, [came('m1'), came('m2')], live3 + (120 + 31) * 60_000).missions[2]!.state).toBe('missed')
  })

  it('reads "pending" once the class is over and the attendance is still out, for as long as it takes', () => {
    const later = memberProgress(S, three, [came('m1'), came('m2')], live3 + (120 + 31) * 60_000)
    expect(later.missions[2]!.state).toBe('pending')
    expect(later.past).toBe(2)
    expect(memberProgress(S, three, [came('m1'), came('m2')], live3 + 30 * 86_400_000).missions[2]!.state).toBe('pending')
  })

  it('counts a student\'s own row even while the rest of the mission is not in', () => {
    const p = memberProgress(S, three, [came('m1'), came('m2'), came('m3')], live3 + 20 * 60_000)
    expect(p.missions[2]!.state).toBe('done')
    expect(p.past).toBe(3)
  })

  it('does not hold a live that ran before they joined against a late joiner', () => {
    const all = three.map((m) => ({ ...m, recorded: true }))
    const joined = new Date(live3 - 86_400_000).toISOString()
    const p = memberProgress(S, all, [came('m3')], live3 + 3 * 86_400_000, [], joined)
    expect(p.missions.map((m) => m.state)).toEqual(['before', 'before', 'done'])
    expect(p).toMatchObject({ past: 1, attended: 1, success_pct: 100 })
    expect(atRisk(p)).toBe(false)
    // Zoom saw them at mission 2 after all (linked later): that row counts.
    expect(memberProgress(S, all, [came('m2'), came('m3')], live3 + 3 * 86_400_000, [], joined).missions[1]!.state).toBe('done')
    // Marked absent by hand for mission 2: a row with no minutes is a miss, not "before".
    expect(memberProgress(S, all, [{ mission_id: 'm2', minutes: 0, stayed_to_end: false }, came('m3')], live3 + 3 * 86_400_000, [], joined).missions[1]!.state).toBe('missed')
  })
})

describe('when the class really ended (0344)', () => {
  const visit = (from: string, to: string) => ({ joined_at: at(from), left_at: at(to) })
  const room = [...Array.from({ length: 10 }, () => visit('11:00', '13:00')), visit('10:55', '14:30')]

  it('is when the room emptied, not when one device was switched off', () => {
    const span = roomSpan(room)!
    expect(new Date(span.end).toISOString()).toBe(new Date(at('13:00')).toISOString())
    const w = sessionWindow(at('11:00'), 120, room)!
    expect((w.end - w.start) / 60_000).toBe(120)
    expect(stayedTillEnd([visit('11:00', '13:00')], w, S.stayed)).toBe(true)
    expect(stayedTillEnd([visit('11:00', '12:40')], w, S.stayed)).toBe(false)
  })

  it('still ends at the last leave for a class of one or two', () => {
    const w = sessionWindow(at('11:00'), 120, [visit('11:00', '12:30'), visit('11:05', '13:10')])!
    expect(new Date(w.end).toISOString()).toBe(new Date(at('13:10')).toISOString())
  })

  it('measures a class held at another time on its own clock', () => {
    const evening = Array.from({ length: 6 }, () => visit('16:00', '18:00'))
    const w = sessionWindow(at('11:00'), 120, evening)!
    expect(w.moved).toBe(true)
    expect(new Date(w.start).toISOString()).toBe(new Date(at('16:00')).toISOString())
    expect(stayedTillEnd([visit('16:00', '18:00')], w, S.stayed)).toBe(true)
    expect(sessionWindow(at('11:00'), 120, room)!.moved).toBeUndefined()
  })

  it('measures a class held an hour early on its own clock too, though it ran into its slot', () => {
    // Set for 8 pm, two hours; the coach held it 7 to 9.
    const held = [...Array.from({ length: 10 }, () => visit('19:00', '21:00')), visit('19:00', '19:58'), visit('19:01', '20:10')]
    const w = sessionWindow(at('20:00'), 120, held)!
    expect(w.moved).toBe(true)
    expect([new Date(w.start).toISOString(), new Date(w.end).toISOString()]).toEqual([new Date(at('19:00')).toISOString(), new Date(at('21:00')).toISOString()])
    // In the room from 7:00 to 7:58: 58 minutes, not "did not come".
    expect(minutesWithin([visit('19:00', '19:58')], w.start, w.end)).toBe(58)
    expect(stayedTillEnd([visit('19:00', '21:00')], w, S.stayed)).toBe(true)
  })

  it('does not take a room opened early, with a few people waiting, for a class held early', () => {
    // Four of twelve wait from 7:20; the class starts at 8 and ends at 9:20.
    const waiting = [...Array.from({ length: 4 }, () => visit('19:20', '21:20')), ...Array.from({ length: 8 }, () => visit('20:00', '21:20'))]
    const w = sessionWindow(at('20:00'), 120, waiting)!
    expect(w.moved).toBeUndefined()
    expect(new Date(w.start).toISOString()).toBe(new Date(at('20:00')).toISOString())
    expect(stayedTillEnd([visit('20:00', '21:20')], w, S.stayed)).toBe(true)
    // Everyone early, but the class ran to its planned end: on its planned clock.
    const keen = Array.from({ length: 8 }, () => visit('19:25', '22:00'))
    expect(sessionWindow(at('20:00'), 120, keen)!.moved).toBeUndefined()
    // Half the room counts as the room for this, a fifth for when it emptied.
    expect(new Date(roomSpan(waiting, 0.5)!.start).toISOString()).toBe(new Date(at('20:00')).toISOString())
    expect(new Date(roomSpan(waiting)!.start).toISOString()).toBe(new Date(at('19:20')).toISOString())
  })

  it('nor a room where half the class waits, when the class then ends before its planned end', () => {
    // The room opens at 7:20; six of twelve are in by 7:30. The class runs 8:00 to 9:25, planned till 10.
    const half = [
      ...Array.from({ length: 3 }, () => visit('19:20', '21:25')),
      ...Array.from({ length: 3 }, () => visit('19:30', '21:25')),
      ...Array.from({ length: 6 }, () => visit('20:00', '21:25')),
    ]
    const w = sessionWindow(at('20:00'), 120, half)!
    expect(w.moved).toBeUndefined()
    expect([new Date(w.start).toISOString(), new Date(w.end).toISOString()]).toEqual([new Date(at('20:00')).toISOString(), new Date(at('21:25')).toISOString()])
    // In class from its first minute to its last: stayed, with all 85 minutes.
    expect(minutesWithin([visit('20:00', '21:25')], w.start, w.end)).toBe(85)
    expect(stayedTillEnd([visit('20:00', '21:25')], w, S.stayed)).toBe(true)
    // Half the room was there half an hour early; most of it (four in five) was not, until the class began.
    expect(new Date(roomSpan(half, 0.5)!.start).toISOString()).toBe(new Date(at('19:30')).toISOString())
    expect(new Date(roomSpan(half, 0.8)!.start).toISOString()).toBe(new Date(at('20:00')).toISOString())
    // A class really held early has most of its room in early, whoever comes late: ten of twelve from 7, two at 7:40.
    const held = [...Array.from({ length: 10 }, () => visit('19:00', '21:00')), ...Array.from({ length: 2 }, () => visit('19:40', '21:00'))]
    expect(sessionWindow(at('20:00'), 120, held)).toMatchObject({ moved: true, start: new Date(at('19:00')).getTime() })
  })

  it('starts when the room filled, for a class the host opened late', () => {
    // Set for 11:00, everyone let in at 11:30, ended 13:30.
    const late = Array.from({ length: 8 }, () => visit('11:30', '13:30'))
    const w = sessionWindow(at('11:00'), 120, late)!
    expect(w.moved).toBeUndefined()
    expect((w.end - w.start) / 60_000).toBe(120)
    // In from the first minute to the last: stayed. (Measured from 11:00 this would be 80% of 150 minutes.)
    expect(stayedTillEnd([visit('11:35', '13:30')], w, S.stayed)).toBe(true)
  })

  it('lets someone who left as the host said goodbye count, even with "last 0 minutes"', () => {
    const w = sessionWindow(at('11:00'), 120, room)!
    expect(stayedTillEnd([visit('11:00', '12:59')], w, { min_pct: 80, last_min: 0 })).toBe(true)
  })
})

describe('a pass nobody scored', () => {
  it('can still reach 100%: the quality bonus is neither won nor lost', () => {
    const one: MissionInput[] = [{ id: 'm1', number: 1, live_at: missions[0]!.live_at, duration_min: 120 }]
    const came = [{ mission_id: 'm1', minutes: 118, stayed_to_end: true }]
    const work = (quality: number | null) => [{ id: 'a1', mission_id: 'm1', due_at: null, passed: { on_time: true, quality } }]
    expect(memberProgress(S, one, came, NOW, work(null))).toMatchObject({ points: 900, possible: 900, success_pct: 100 })
    expect(memberProgress(S, one, came, NOW, work(0.5))).toMatchObject({ points: 950, possible: 1000, success_pct: 95 })
  })
})

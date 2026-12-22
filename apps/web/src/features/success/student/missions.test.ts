import { describe, expect, it } from 'vitest'
import { DEFAULT_SUCCESS_SETTINGS, howPointsWork } from '@ipc/domain'
import { earnedParts, earnedWords, missionRow, pointRules } from './missions'
import { ist, istMs, mission, sub, work } from './test-state'

const NOW = istMs('2026-12-22', '18:00')

describe('a mission in one line', () => {
  const line = (...a: Parameters<typeof missionRow>) => missionRow(...a).line

  it('says the live class and the assignment in a few words', () => {
    expect(line(mission(9, 'done'), work(9, { submission: sub('needs_review') }), NOW)).toBe('Came · assignment sent')
    expect(line(mission(9, 'done'), work(9, { submission: sub('passed') }), NOW)).toBe('Came · assignment passed')
    expect(line(mission(9, 'done'), work(9), NOW)).toBe('Came · assignment to send')
    expect(line(mission(9, 'left'), work(9, { submission: sub('needs_redo') }), NOW)).toBe('Left early · send the assignment again')
    expect(line(mission(9, 'done'), undefined, NOW)).toBe('Came')
  })

  it('uses the spec’s sentences when the live class is all there is to say, and never "Missed"', () => {
    expect(line(mission(9, 'live'), work(9, { open: false }), NOW)).toBe('Live now')
    expect(line(mission(9, 'pending'), work(9, { open: false }), NOW)).toBe('Attendance is being counted')
    expect(line(mission(3, 'before'), undefined, NOW)).toBe('Before you joined')
    expect(line(mission(5, 'missed'), work(5, { open: false }), NOW)).toBe('You were not counted in this live class')
    expect(line(mission(5, 'left'), undefined, NOW)).toBe('You left before the end')
    expect(line(mission(5, 'missed'), work(5, { submission: sub('passed') }), NOW)).toBe('Not counted · assignment passed')
    for (const st of ['done', 'left', 'missed', 'next', 'later', 'live', 'pending', 'before'] as const)
      expect(line(mission(1, st, { live_at: ist('2026-12-27', '20:00') }), work(1), NOW)).not.toMatch(/missed|late|0%/i)
  })

  it('says when a live class to come is', () => {
    expect(line(mission(10, 'next', { live_at: ist('2026-12-27', '20:00') }), work(10, { open: false }), NOW)).toBe('Live class in 5 days · 8 pm')
    expect(line(mission(10, 'next', { live_at: ist('2026-12-23', '20:00') }), undefined, NOW)).toBe('Live class tomorrow 8 pm')
    expect(line(mission(10, 'next', { live_at: ist('2026-12-22', '20:00') }), undefined, NOW)).toBe('Live class today 8 pm')
    expect(line(mission(11, 'later'), undefined, NOW)).toBe('Date to come')
  })

  it('picks one icon', () => {
    const icon = (...a: Parameters<typeof missionRow>) => missionRow(...a).icon
    expect(icon(mission(9, 'done'), work(9, { submission: sub('passed') }), NOW)).toBe('done')
    expect(icon(mission(9, 'done'), work(9), NOW)).toBe('send')
    expect(icon(mission(9, 'missed'), work(9, { submission: sub('passed') }), NOW)).toBe('ok')
    expect(icon(mission(9, 'pending'), undefined, NOW)).toBe('wait')
    expect(icon(mission(9, 'live'), work(9), NOW)).toBe('live')
    expect(icon(mission(10, 'next'), undefined, NOW)).toBe('next')
    expect(icon(mission(11, 'later'), undefined, NOW)).toBe('later')
  })
})

describe('points', () => {
  it('reads the batch’s numbers from the lines the server really sends', () => {
    const s = { ...DEFAULT_SUCCESS_SETTINGS, points: { ...DEFAULT_SUCCESS_SETTINGS.points, live: 1300, streak_bonus: 50 } }
    const p = s.points
    expect(pointRules(howPointsWork(s, true))).toEqual({
      live: 1300,
      tillEnd: p.till_end,
      work: p.assignment,
      late: Math.round((p.assignment * p.assignment_late_pct) / 100),
      bonus: p.ai_bonus_max,
      streak: 50,
      other: [],
    })
    expect(pointRules(howPointsWork(DEFAULT_SUCCESS_SETTINGS, false))).toMatchObject({ live: DEFAULT_SUCCESS_SETTINGS.points.live, work: null, other: [] })
    expect(pointRules(['Something new 40']).other).toEqual(['Something new 40'])
  })

  const rules = pointRules(['Come to the live 300', 'Stay till the end +100', 'Assignment on time 500 (late 250)', 'Quality bonus up to +100'])
  const words = (...a: Parameters<typeof earnedParts>) => earnedParts(...a).map(earnedWords).join(' · ')

  it('says what a mission earned in one line', () => {
    expect(words(mission(9, 'done', { points: 400 }), work(9, { submission: sub('needs_review') }), rules)).toBe('Live class 300 ✓ · Till the end 100 ✓ · Assignment 500 waiting')
    expect(words(mission(9, 'done', { points: 980 }), work(9, { submission: sub('passed') }), rules)).toBe('Live class 300 ✓ · Till the end 100 ✓ · Assignment 580 ✓')
    expect(words(mission(9, 'left', { points: 550 }), work(9, { submission: sub('passed') }), rules)).toBe('Live class 300 ✓ · Till the end not this time · Assignment 250 ✓')
    expect(words(mission(9, 'done', { points: 400 }), work(9), rules)).toBe('Live class 300 ✓ · Till the end 100 ✓ · Assignment 500 to earn')
  })

  it('never prints a zero or a miss', () => {
    expect(words(mission(5, 'missed', { points: 0 }), work(5), rules)).toBe('Live class not counted · Assignment 500 to earn')
    expect(words(mission(3, 'before'), work(3, { submission: sub('passed') }), rules)).toBe('Assignment ✓')
    expect(words(mission(9, 'pending'), work(9, { open: false }), rules)).toBe('Live class 300 waiting · Till the end 100 waiting · Assignment 500 to earn')
    expect(words(mission(10, 'next'), undefined, rules)).toBe('Live class 300 to earn · Till the end 100 to earn')
  })
})

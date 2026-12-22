import { describe, expect, it } from 'vitest'
import { daysFrom, dueWords, indiaDate, indiaTime, myDay, taskAction, type DayEdit, type DaySlot, type DayTask } from './day'

// 15 Dec 2026, 10:00 am in India.
const NOW = Date.parse('2026-12-15T04:30:00Z')
const slot = (over: Partial<DaySlot>): DaySlot => ({
  id: 's1', start_at: '2026-12-15T10:30:00Z', end_at: '2026-12-15T15:30:00Z', status: 'booked', shoot_name: 'Haldi',
  project_name: 'Mehta Wedding', location: 'Jaipur', map_link: null, service_name: 'Candid', response: 'confirmed', arrived_at: null, ...over,
})
const edit = (over: Partial<DayEdit>): DayEdit => ({ id: 'e1', title: 'Teaser', project_name: 'Mehta Wedding', status: 'pending', estimated_date: null, start_by: null, started_at: null, ...over })
const task = (over: Partial<DayTask>): DayTask => ({ id: 't1', title: 'Copy cards', status: 'to_do', due_date: null, project_name: null, ...over })

describe('India dates', () => {
  it('uses India, not UTC: 2 am IST is still the same India day', () => {
    expect(indiaDate('2026-12-14T20:30:00Z')).toBe('2026-12-15')
    expect(indiaTime('2026-12-15T10:30:00Z')).toBe('4:00 pm')
  })
  it('says how far a date is', () => {
    expect(daysFrom('2026-12-15', '2026-12-13')).toBe(-2)
    expect(dueWords('2026-12-15', '2026-12-15')).toBe('Due today')
    expect(dueWords('2026-12-15', '2026-12-16')).toBe('Due tomorrow')
    expect(dueWords('2026-12-15', '2026-12-19')).toBe('4 days left')
    expect(dueWords('2026-12-15', '2026-12-13')).toBe('2 days late')
  })
})

describe("a team member's day", () => {
  it("puts today's shoot on Today with I've reached, and a booking not answered with Confirm", () => {
    const d = myDay({ slots: [slot({}), slot({ id: 's2', start_at: '2026-12-17T10:30:00Z', response: null })], edits: [], tasks: [] }, NOW)
    expect(d.today.map((i) => [i.title, i.action])).toEqual([['Haldi · Candid', 'reached']])
    expect(d.today[0]!.line).toContain('4:00 pm–9:00 pm')
    expect(d.coming.map((i) => i.action)).toEqual(['confirm'])
  })

  it('leaves out past and released shoots, and a reached one has no action', () => {
    const d = myDay({ slots: [slot({ start_at: '2026-12-10T10:30:00Z' }), slot({ id: 's3', status: 'released' }), slot({ id: 's4', arrived_at: '2026-12-15T10:20:00Z' })], edits: [], tasks: [] }, NOW)
    expect(d.today.map((i) => i.action)).toEqual([null])
    expect(d.today[0]!.line).toContain('Reached')
  })

  it('puts late work first, then the rest of today in time order', () => {
    const d = myDay({
      slots: [slot({})],
      edits: [edit({ id: 'late', estimated_date: '2026-12-12', started_at: '2026-12-01T00:00:00Z', status: 'in_progress' })],
      tasks: [task({ due_date: '2026-12-15' })],
    }, NOW)
    expect(d.today.map((i) => [i.kind, i.late])).toEqual([['edit', true], ['task', false], ['shoot', false]])
    expect(d.today[0]!.action).toBe('hand_in')
    expect(d.today[0]!.line).toContain('3 days late')
  })

  it("asks to start an edit whose start-by day has come, and keeps undated work off the day", () => {
    const d = myDay({ slots: [], edits: [edit({ start_by: '2026-12-15', estimated_date: '2026-12-20' }), edit({ id: 'e2' })], tasks: [task({})] }, NOW)
    expect(d.today.map((i) => [i.id, i.action])).toEqual([['e1', 'started']])
    expect(d.today[0]!.line).toContain('Start · 5 days left')
  })

  it('shows the next 7 days under Coming up, not later', () => {
    const d = myDay({ slots: [], edits: [edit({ estimated_date: '2026-12-21' }), edit({ id: 'far', estimated_date: '2027-01-30' })], tasks: [] }, NOW)
    expect(d.coming.map((i) => i.id)).toEqual(['e1'])
  })

  it('leaves out finished work', () => {
    const d = myDay({ slots: [], edits: [edit({ status: 'completed', estimated_date: '2026-12-15' })], tasks: [task({ status: 'completed', due_date: '2026-12-15' })] }, NOW)
    expect(d.today).toEqual([])
  })
})

describe('buttons the server would refuse are not shown (audit, 22 Dec)', () => {
  it('never offers to mark a task done: start it, then send it for review', () => {
    expect(taskAction({ status: 'to_do' })).toBe('start_task')
    expect(taskAction({ status: 'in_progress' })).toBe('review_task')
    expect(taskAction({ status: 'review' })).toBeNull()
    expect(taskAction({ status: 'blocked' })).toBeNull()
    expect(taskAction({ status: 'to_do', routine_id: 'r1' })).toBe('daily_done')
  })

  it("has no I've reached on a shoot they declined, or one that has ended", () => {
    const declined = myDay({ slots: [slot({ response: 'declined' })], edits: [], tasks: [] }, NOW)
    expect(declined.today[0]!.action).toBeNull()
    expect(declined.today[0]!.line).toContain("can't make it")
    const ended = myDay({ slots: [slot({ start_at: '2026-12-15T01:30:00Z', end_at: '2026-12-15T03:30:00Z' })], edits: [], tasks: [] }, NOW)
    expect(ended.today[0]!.action).toBeNull()
  })

  it('has nothing to press on an edit waiting for review', () => {
    const d = myDay({ slots: [], edits: [edit({ status: 'review', started_at: '2026-12-01T00:00:00Z', estimated_date: '2026-12-15' })], tasks: [] }, NOW)
    expect(d.today[0]!.action).toBeNull()
  })
})

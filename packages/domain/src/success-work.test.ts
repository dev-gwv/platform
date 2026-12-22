import { describe, expect, it } from 'vitest'
import {
  assignmentDueAt,
  defaultDueAt,
  isOnTime,
  istDaysBetween,
  qualityOf,
  readAiVerdict,
  shortLink,
  videoLink,
} from './success-work'
import { successSettings } from './success'

describe('when an assignment is due', () => {
  it('is the live day plus the deadline days, at 11:59 pm India time', () => {
    // Live Sat 12 Dec, 11 am IST; 4 days -> Wed 16 Dec 11:59 pm IST = 18:29 UTC.
    expect(defaultDueAt('2026-12-12T05:30:00Z', 4)).toBe('2026-12-16T18:29:00.000Z')
    // A live at 11 pm IST is still that India day, not the next.
    expect(defaultDueAt('2026-12-12T17:30:00Z', 3)).toBe('2026-12-15T18:29:00.000Z')
    // 1 am IST on the 13th is the 13th in India (still the 12th in UTC).
    expect(defaultDueAt('2026-12-12T19:30:00Z', 0)).toBe('2026-12-13T18:29:00.000Z')
    expect(defaultDueAt(null, 4)).toBeNull()
  })

  it('takes the assignment’s own date first; a monthly one has no default', () => {
    expect(
      assignmentDueAt(
        { due_at: '2026-12-20T18:29:00Z', kind: 'weekly' },
        '2026-12-12T05:30:00Z',
        4,
      ),
    ).toBe('2026-12-20T18:29:00Z')
    expect(assignmentDueAt({ due_at: null, kind: 'weekly' }, '2026-12-12T05:30:00Z', 5)).toBe(
      '2026-12-17T18:29:00.000Z',
    )
    expect(assignmentDueAt({ due_at: null, kind: 'monthly' }, null, 4)).toBeNull()
  })

  it('is on time up to the last second of 11:59 pm', () => {
    const due = '2026-12-16T18:29:00.000Z'
    expect(isOnTime('2026-12-16T18:29:59Z', due)).toBe(true)
    expect(isOnTime('2026-12-16T18:30:00Z', due)).toBe(false)
    expect(isOnTime('2026-12-20T00:00:00Z', null)).toBe(true)
  })

  it('counts days by the India calendar', () => {
    // 15 Dec 11 pm IST to 16 Dec 11:59 pm IST is one day, though under 25 hours.
    expect(istDaysBetween('2026-12-15T17:30:00Z', '2026-12-16T18:29:00Z')).toBe(1)
    expect(istDaysBetween('2026-12-17T03:00:00Z', '2026-12-16T18:29:00Z')).toBe(-1)
  })

  it('keeps the batch’s deadline days and help email in settings', () => {
    expect(successSettings({}).deadline_days).toBe(4)
    expect(successSettings({ deadline_days: '5', help_email: ' help@ipc.test ' })).toMatchObject({
      deadline_days: 5,
      help_email: 'help@ipc.test',
    })
    expect(successSettings({ help_email: 'not an email' }).help_email).toBeNull()
  })
})

describe('a video link', () => {
  it('knows YouTube and Google Drive, and takes any other public page as a web link', () => {
    expect(videoLink('youtu.be/AbCdEf12345')).toEqual({
      kind: 'youtube',
      url: 'https://youtu.be/AbCdEf12345',
    })
    expect(videoLink('https://www.youtube.com/watch?v=AbCdEf12345')?.kind).toBe('youtube')
    expect(videoLink('https://youtube.com/shorts/AbCdEf12345')?.kind).toBe('youtube')
    expect(videoLink('https://drive.google.com/file/d/1abcDEF/view?usp=sharing')?.kind).toBe(
      'drive',
    )
    expect(videoLink('https://drive.google.com/drive/folders/1abc')?.kind).toBe('drive')
    for (const bad of [
      '',
      'hello',
      'https://youtube.com/',
      'javascript:alert(1)',
      'http://localhost:8787/x',
      'http://127.0.0.1/x',
      'https://user:pw@example.com/',
      'https://printer.local/x',
      'ftp://youtu.be/x',
    ])
      expect(videoLink(bad)).toBeNull()
    expect(videoLink('https://example.com/v.mp4')).toEqual({
      kind: 'web',
      url: 'https://example.com/v.mp4',
    })
    expect(videoLink('instagram.com/p/AbC123')?.kind).toBe('web')
    expect(videoLink('http://www.canva.com/design/x')?.url).toBe('https://www.canva.com/design/x')
    expect(shortLink('https://www.youtu.be/bts-one-flash-priya')).toBe(
      'youtu.be/bts-one-flash-priya',
    )
  })
})

describe('the AI check’s answer', () => {
  const criteria = [
    '3 portraits, all indoors',
    'One light source, shadow side visible',
    'Video link opens',
  ]
  const good = {
    verdict: 'passed',
    score: 8,
    criteria: [
      { criterion: '3 portraits, all indoors', ok: true, note: 'All three indoors.' },
      { criterion: 'One light source, shadow side visible', ok: true, note: '' },
      { criterion: 'Video link opens', ok: true, note: '34 sec' },
    ],
    summary: 'Lovely work. Watch the catch light in photo 2.',
  }

  it('passes and asks for a redo as the AI says, one result per criterion in the assignment’s words', () => {
    expect(readAiVerdict(JSON.stringify(good), criteria)).toEqual({
      status: 'passed',
      score: 8,
      checks: good.criteria,
      summary: 'Lovely work. Watch the catch light in photo 2.',
      error: null,
    })
    const redo = readAiVerdict({ ...good, verdict: 'needs_redo', score: 3 }, criteria)
    expect(redo.status).toBe('needs_redo')
  })

  it('sends unsure, broken and incomplete answers to a mentor', () => {
    expect(readAiVerdict({ ...good, verdict: 'unsure' }, criteria)).toMatchObject({
      status: 'needs_review',
      error: 'The AI was unsure.',
    })
    expect(readAiVerdict('{"verdict": "passed", "score": ', criteria)).toMatchObject({
      status: 'needs_review',
      checks: [],
    })
    expect(readAiVerdict('Sure! Here is my review…', criteria).status).toBe('needs_review')
    expect(readAiVerdict({ ...good, verdict: 'great' }, criteria).status).toBe('needs_review')
    expect(readAiVerdict({ ...good, score: 'eight' }, criteria).status).toBe('needs_review')
    expect(readAiVerdict(null, criteria).status).toBe('needs_review')
  })

  it('never ticks a criterion the AI skipped, and clamps the score', () => {
    const v = readAiVerdict(
      {
        verdict: 'passed',
        score: 14,
        criteria: [{ criterion: 'Video link opens', ok: true, note: 'ok' }],
      },
      criteria,
    )
    expect(v.score).toBe(10)
    expect(v.checks.map((c) => [c.criterion, c.ok, c.note])).toEqual([
      ['3 portraits, all indoors', false, 'Not checked'],
      ['One light source, shadow side visible', false, 'Not checked'],
      ['Video link opens', true, 'ok'],
    ])
    expect(readAiVerdict('```json\n' + JSON.stringify(good) + '\n```', criteria).status).toBe(
      'passed',
    )
    expect(qualityOf(8)).toBe(0.8)
    expect(qualityOf(null)).toBeNull()
  })
})

describe('an assignment made late is never born overdue', () => {
  it('is due the same days after it was made, when the live\'s own deadline had passed', () => {
    const weekly = { due_at: null, kind: 'weekly' as const }
    // Live Sat 12 Dec, 4 days -> Wed 16 Dec 11:59 pm IST.
    expect(assignmentDueAt(weekly, '2026-12-12T05:30:00.000Z', 4)).toBe('2026-12-16T18:29:00.000Z')
    // Made on 15 Dec, before that deadline: unchanged.
    expect(assignmentDueAt({ ...weekly, created_at: '2026-12-15T10:00:00.000Z' }, '2026-12-12T05:30:00.000Z', 4)).toBe('2026-12-16T18:29:00.000Z')
    // Made on 20 Dec, after it: due 24 Dec 11:59 pm IST.
    expect(assignmentDueAt({ ...weekly, created_at: '2026-12-20T10:00:00.000Z' }, '2026-12-12T05:30:00.000Z', 4)).toBe('2026-12-24T18:29:00.000Z')
    // A student who joined on 22 Dec owes it 4 days from then, whichever came later.
    expect(assignmentDueAt(weekly, '2026-12-12T05:30:00.000Z', 4, '2026-12-22T10:00:00.000Z')).toBe('2026-12-26T18:29:00.000Z')
    expect(assignmentDueAt(weekly, '2026-12-12T05:30:00.000Z', 4, '2026-12-01T10:00:00.000Z')).toBe('2026-12-16T18:29:00.000Z')
    // Joined on 15 Dec, after the live and a day before everyone's deadline: their own 4 days, to 19 Dec -- not one day.
    expect(assignmentDueAt(weekly, '2026-12-12T05:30:00.000Z', 4, '2026-12-15T10:00:00.000Z')).toBe('2026-12-19T18:29:00.000Z')
    // Four minutes before the deadline or two minutes after it: the same days either way.
    expect(assignmentDueAt(weekly, '2026-12-12T05:30:00.000Z', 4, '2026-12-16T18:25:00.000Z')).toBe('2026-12-20T18:29:00.000Z')
    expect(assignmentDueAt(weekly, '2026-12-12T05:30:00.000Z', 4, '2026-12-16T18:31:00.000Z')).toBe('2026-12-21T18:29:00.000Z')
    // Joined on the live's own day (before or after it began): the live's deadline, as for everyone.
    expect(assignmentDueAt(weekly, '2026-12-12T05:30:00.000Z', 4, '2026-12-12T15:00:00.000Z')).toBe('2026-12-16T18:29:00.000Z')
    // A late-made assignment and a later join: the join's days.
    expect(assignmentDueAt({ ...weekly, created_at: '2026-12-20T10:00:00.000Z' }, '2026-12-12T05:30:00.000Z', 4, '2026-12-22T10:00:00.000Z')).toBe('2026-12-26T18:29:00.000Z')
    // Its own date always wins.
    expect(assignmentDueAt({ ...weekly, due_at: '2026-12-13T00:00:00.000Z', created_at: '2026-12-20T10:00:00.000Z' }, '2026-12-12T05:30:00.000Z', 4)).toBe('2026-12-13T00:00:00.000Z')
  })
})

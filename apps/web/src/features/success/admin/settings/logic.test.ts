import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_ST_GRADUATION } from '@ipc/contracts'
import {
  appTitleFor,
  attendanceOptions,
  bytesWords,
  clampNumber,
  copySource,
  deadlineWords,
  draftKey,
  dryRunAsk,
  followServer,
  indiaWeekday,
  ingestAddress,
  ingestWords,
  joinOffAsk,
  keepOptions,
  leaveSettingsAsk,
  missionRange,
  nothingTyped,
  PABBLY_STEPS,
  paidOnlyLabel,
  pickSheetMap,
  pointsWords,
  ruleSentence,
  same,
  sectionOf,
  sectionsFor,
  sheetShareWords,
  startProgram,
  statusAsk,
  statusWords,
  stayedWords,
  storedWords,
  typedFields,
  unsavedBook,
  whoSentence,
  withTyped,
  zoomIdFromLink,
  zoomIdWords,
  zoomToSave,
  zoomWords,
} from './logic'

describe('the Settings rail', () => {
  it('opens the section the address names, else Batch', () => {
    expect(sectionOf('certificate', true)).toBe('certificate')
    expect(sectionOf('list', true)).toBe('list')
    expect(sectionOf('', true)).toBe('batch')
    expect(sectionOf('nope', true)).toBe('batch')
  })

  it('hides what an older server cannot save', () => {
    expect(sectionsFor(true).map((x) => x.label)).toEqual(['Batch', 'Student list', 'Assignments and files', 'Points and graduation', 'Certificate'])
    expect(sectionsFor(false).map((x) => x.label)).toEqual(['Batch', 'Student list', 'Assignments', 'Points'])
    expect(sectionOf('certificate', false)).toBe('batch')
  })

  it('compares drafts by what they would save', () => {
    expect(same({ a: 1, b: [1, 2] }, { a: 1, b: [1, 2] })).toBe(true)
    expect(same({ a: 1 }, { a: 2 })).toBe(false)
    expect(clampNumber('250', 0, 10000, 300)).toBe(250)
    expect(clampNumber('', 0, 10000, 300)).toBe(300)
    expect(clampNumber('abc', 0, 10000, 300)).toBe(300)
    expect(clampNumber('999', 0, 100, 50)).toBe(100)
    expect(clampNumber('-4', 0, 100, 50)).toBe(0)
  })
})

describe('the batch section', () => {
  it('says each status in one sentence', () => {
    expect(statusWords('active')).toContain('open the app')
    expect(statusWords('archived')).toBe('Put away. Graduates keep their check link, but cannot open the app.')
  })

  it('asks before the batch leaves Running', () => {
    expect(statusAsk('active', 'active', 'Batch 7', 14)).toBeNull()
    expect(statusAsk('draft', 'active', 'Batch 7', 14)).toBeNull()
    expect(statusAsk('active', 'draft', 'Batch 7', 14)).toMatchObject({ title: 'Move Batch 7 back to Draft?', description: '14 students will not be able to open the app.' })
    expect(statusAsk('active', 'archived', 'Batch 7', 1)?.description).toBe('1 student will not be able to open the app. Graduates keep their check link, but cannot open the app.')
    expect(statusAsk('active', 'finished', 'Batch 7', 14)?.description).toBe('Nobody new can join. Students keep the app and their certificates.')
    expect(statusAsk('finished', 'archived', 'Batch 6', 8)?.confirmLabel).toBe('Archive')
  })

  it('asks before new students are shut out, with who is at risk', () => {
    expect(joinOffAsk(0).description).toBe('Only students on your list can sign in from now on.')
    expect(joinOffAsk(1).description).toContain('1 who joined by themselves is not marked paid')
    expect(joinOffAsk(3).description).toContain('3 who joined by themselves are not marked paid')
  })

  it('reads the meeting ID from a Zoom join link', () => {
    expect(zoomIdFromLink('https://us06web.zoom.us/j/81234567890?pwd=abc')).toBe('81234567890')
    expect(zoomIdFromLink(' https://zoom.us/j/123456789 ')).toBe('123456789')
    expect(zoomIdFromLink('https://zoom.us/j/1234')).toBeNull()
    expect(zoomIdFromLink('https://zoom.us/my/asha')).toBeNull()
    expect(zoomIdFromLink('')).toBeNull()
    expect(zoomIdWords('81234567890')).toBe('812 3456 7890')
    expect(zoomIdWords('123456789')).toBe('123 456 789')
    expect(zoomIdWords('1234567890')).toBe('123 456 7890')
    expect(zoomIdWords('123456789012')).toBe('1234 5678 9012')
  })

  it('saves the ID from the link, or the typed one when the link holds none', () => {
    expect(zoomToSave('https://zoom.us/j/81234567890', '')).toEqual({ join_url: 'https://zoom.us/j/81234567890', zoom_meeting_id: '81234567890' })
    expect(zoomToSave('https://zoom.us/my/asha', '812 3456 7890')).toEqual({ join_url: 'https://zoom.us/my/asha', zoom_meeting_id: '81234567890' })
    expect(zoomToSave('https://zoom.us/my/asha', '12')).toEqual({ join_url: 'https://zoom.us/my/asha', zoom_meeting_id: null })
    expect(zoomToSave('  ', '')).toEqual({ join_url: null, zoom_meeting_id: null })
  })

  it('says how attendance will come', () => {
    expect(zoomWords(true, true)).toEqual({ words: 'Attendance comes by itself about 30 minutes after each live class.', tone: 'green' })
    expect(zoomWords(false, true).words).toBe('Zoom is not connected for your studio. Upload the Zoom file after each live class.')
    expect(zoomWords(true, false).words).toContain('Paste the link')
  })

  it("titles the student app with the studio's own name", () => {
    expect(appTitleFor('Asha Wedding Films')).toBe('Asha Wedding Films Success Tracker')
    expect(appTitleFor('')).toBe('Success Tracker')
    expect(appTitleFor(null)).toBe('Success Tracker')
    const long = 'The Very Long Name Of A Photography And Film Academy Of India'
    expect(appTitleFor(long).length).toBeLessThanOrEqual(60)
    expect(appTitleFor(long)).not.toContain('Success Tracker')
  })
})

describe('the student list section', () => {
  const saved = { name: 0, phone: 3, email: 2, paid: 4 }
  const guess = { name: 1, phone: 0, email: -1, paid: -1 }

  it('keeps the saved columns only while they fit the sheet that was read', () => {
    expect(pickSheetMap(saved, guess, 6, true)).toEqual(saved)
    expect(pickSheetMap(saved, guess, 6, false)).toEqual(guess)
    expect(pickSheetMap(saved, guess, 3, true)).toEqual(guess)
    expect(pickSheetMap(null, guess, 6, true)).toEqual(guess)
  })

  it('says how to share the sheet', () => {
    expect(sheetShareWords('reader@project.iam.gserviceaccount.com')).toBe('Share the sheet with reader@project.iam.gserviceaccount.com as a Viewer. It can stay private.')
    expect(sheetShareWords(null)).toBe('Share the sheet as “Anyone with the link can view”.')
  })

  it('builds an address Pabbly can reach', () => {
    expect(ingestAddress('https://api.studioautopilot.in', 'https://app.test', 'k1')).toBe('https://api.studioautopilot.in/webhooks/success/k1')
    expect(ingestAddress('/api', 'https://app.test', 'k1')).toBe('https://app.test/api/webhooks/success/k1')
    expect(ingestAddress('https://api.test/', 'x', 'k1')).toBe('https://api.test/webhooks/success/k1')
  })

  it('says what came last', () => {
    const ago = (iso: string) => `<${iso.slice(11, 16)}>`
    expect(ingestWords({ ingest_last_at: null, ingest_count: 0, ingest_last_error: null, ingest_last_error_at: null }, ago)).toEqual({ started: false, last: null, error: null })
    expect(ingestWords({ ingest_last_at: '2026-12-22T10:00:00Z', ingest_count: 42, ingest_last_error: null, ingest_last_error_at: null }, ago)).toEqual({
      started: true,
      last: 'Last: <10:00> · 42 so far',
      error: null,
    })
    // A failure after the last good one is shown; an older one is history.
    expect(ingestWords({ ingest_last_at: '2026-12-22T10:00:00Z', ingest_count: 42, ingest_last_error: 'no mobile number', ingest_last_error_at: '2026-12-22T10:07:00Z' }, ago).error).toBe(
      'The last one could not be read: no mobile number · <10:07>',
    )
    expect(ingestWords({ ingest_last_at: '2026-12-22T10:00:00Z', ingest_count: 42, ingest_last_error: 'no mobile number', ingest_last_error_at: '2026-12-21T10:07:00Z' }, ago).error).toBeNull()
    // Nothing has got through yet, but one was refused.
    expect(ingestWords({ ingest_last_at: null, ingest_count: 0, ingest_last_error: 'no mobile number', ingest_last_error_at: '2026-12-22T10:07:00Z' }, ago)).toMatchObject({ started: false, error: 'The last one could not be read: no mobile number · <10:07>' })
  })
})

describe('the Pabbly steps beside the address', () => {
  it('name steps Pabbly really has', () => {
    // "Webhook by Pabbly" is a trigger only: the step that posts to an address is API by Pabbly.
    expect(PABBLY_STEPS).toEqual(['Trigger: TagMango, New Order.', 'Action: API by Pabbly, Execute API Request, method POST.', 'Paste this address as the URL; send name, phone and email.'])
    expect(PABBLY_STEPS.join(' ')).not.toContain('Webhook')
  })
})

describe('leaving Settings with something unsaved', () => {
  it('knows which sections hold something typed and not saved', () => {
    const heard = vi.fn()
    const book = unsavedBook(heard)
    expect(book.any()).toBe(false)
    book.report('Certificate', true)
    book.report('Batch', true)
    expect(heard.mock.calls).toEqual([[['Certificate']], [['Certificate', 'Batch']]])
    // One of the two is saved: the other still holds work.
    book.report('Certificate', false)
    expect(book.any()).toBe(true)
    expect(heard).toHaveBeenLastCalledWith(['Batch'])
    book.report('Batch', false)
    expect(book.any()).toBe(false)
    expect(heard).toHaveBeenLastCalledWith([])
    // A section that was never unsaved, or says so twice, changes nothing.
    book.report('Batch', false)
    book.report('Batch', false)
    expect(heard).toHaveBeenCalledTimes(4)
  })

  it('asks in plain words, naming the sections, and says nothing is lost', () => {
    expect(leaveSettingsAsk(['Batch'])).toEqual({
      title: 'Leave without saving?',
      description: 'Your changes in Batch are not saved yet. They are kept on this device, so you can come back and save them.',
      confirmLabel: 'Leave',
      cancelLabel: 'Stay',
    })
    expect(leaveSettingsAsk(['Batch', 'Certificate', 'Student list']).description).toContain('Your changes in Batch, Certificate and Student list are not saved yet.')
    // Leaving destroys nothing now, so the button is not the red one.
    expect(leaveSettingsAsk(['Batch']).destructive).toBeUndefined()
  })
})

describe('what is typed in a section and not saved', () => {
  const server = { name: 'Batch 7', status: 'active', open_signin: true, help_email: '' }

  it('follows the server box by box: a typed box stays, the rest move with the server', () => {
    const typed = { ...server, name: 'Batch 7 (evening)' }
    // Meanwhile someone else marked the batch finished.
    const moved = { ...server, status: 'finished' }
    expect(followServer(moved, server, typed)).toEqual({ name: 'Batch 7 (evening)', status: 'finished', open_signin: true, help_email: '' })
    // Nothing typed: the form is the server's.
    expect(followServer(moved, server, server)).toEqual(moved)
    // The same box changed on both sides: what was typed here stays until this section is saved.
    expect(followServer({ ...server, name: 'Batch 7B' }, server, typed).name).toBe('Batch 7 (evening)')
    // A form that is not a set of boxes is kept or followed whole.
    expect(followServer('new', 'old', 'old')).toBe('new')
    expect(followServer('new', 'old', 'typed')).toBe('typed')
  })

  it('keeps only the boxes that were typed', () => {
    expect(typedFields({ ...server, name: 'Batch 8', open_signin: false }, server)).toEqual({ name: 'Batch 8', open_signin: false })
    expect(typedFields(server, server)).toEqual({})
    expect([nothingTyped({}), nothingTyped({ name: 'Batch 8' })]).toEqual([true, false])
  })

  it('puts them back over the form as the server has it now', () => {
    // Typed on Monday: a new name. Since then the batch was marked finished elsewhere.
    const now = { ...server, status: 'finished' }
    expect(withTyped(now, { name: 'Batch 8' })).toEqual({ name: 'Batch 8', status: 'finished', open_signin: true, help_email: '' })
    // Saving it writes the name only: the status is the server's, so nothing is put back to "active".
    expect(typedFields(withTyped(now, { name: 'Batch 8' }), now)).toEqual({ name: 'Batch 8' })
  })

  it('takes nothing from a kept copy that does not fit the form', () => {
    // A box the form no longer has, a box holding another kind of thing, and a copy that is no form at all.
    expect(withTyped(server, { gone: 'x', open_signin: 'yes', name: 'Batch 8' })).toEqual({ ...server, name: 'Batch 8' })
    expect(withTyped(server, 'Batch 8')).toBe(server)
    expect(withTyped(server, null)).toBe(server)
    // A box that may be empty takes a value, and a filled one may be emptied.
    const design = { accent: null as string | null, logo: 'data:image/png;base64,AAAA' as string | null }
    expect(withTyped(design, { accent: '#112233', logo: null })).toEqual({ accent: '#112233', logo: null })
  })

  it('is kept by batch and section', () => {
    expect(draftKey('b7', 'points')).toBe('success-settings:b7:points')
    expect(draftKey('b7', 'certificate')).not.toBe(draftKey('b8', 'certificate'))
  })
})

describe('assignments and files', () => {
  it('names the day an assignment is due', () => {
    // 20 Dec 2026, 8 pm India, is a Sunday.
    expect(indiaWeekday('2026-12-20T14:30:00Z')).toBe(0)
    // 11:30 pm UTC on Saturday is already Sunday in India.
    expect(indiaWeekday('2026-12-19T23:30:00Z')).toBe(0)
    expect(deadlineWords(4, 0)).toBe('A live class on Sunday is due on Thursday, at 11:59 pm India time.')
    expect(deadlineWords(0, 6)).toBe('A live class on Saturday is due that night, at 11:59 pm India time.')
    expect(deadlineWords(7, 0)).toBe('A live class on Sunday is due the next Sunday, at 11:59 pm India time.')
    expect(deadlineWords(10, 0)).toBe('A live class on Sunday is due on Wednesday (10 days later), at 11:59 pm India time.')
  })

  it('offers the stored days even when they are not one of ours', () => {
    expect(keepOptions(7).map((o) => o.label)).toEqual(['3 days', '7 days', '14 days', '30 days', 'Never'])
    expect(keepOptions(10).map((o) => o.label)).toEqual(['3 days', '7 days', '10 days', '14 days', '30 days', 'Never'])
    expect(keepOptions(1).map((o) => o.label)[0]).toBe('1 day')
  })

  it('says how much is stored', () => {
    expect(bytesWords(0)).toBe('0 MB')
    expect(bytesWords(640 * 1024)).toBe('640 KB')
    expect(bytesWords(214 * 1024 * 1024)).toBe('214 MB')
    expect(bytesWords(1.2 * 1024 ** 3)).toBe('1.2 GB')
    expect(storedWords(214 * 1024 ** 2, 60 * 1024 ** 2)).toBe('Now stored: 214 MB · 60 MB waiting for your check')
    expect(storedWords(214 * 1024 ** 2, 0)).toBe('Now stored: 214 MB')
    expect(storedWords(0, 0)).toBe('Nothing is stored right now.')
  })

  it('asks before a save gives certificates or removes photos', () => {
    expect(dryRunAsk({ would_issue: 0, would_remove: { sends: 0, bytes: 0 } })).toBeNull()
    expect(dryRunAsk({ would_issue: 9, would_remove: { sends: 0, bytes: 0 } })).toEqual({
      title: 'Give 9 certificates now?',
      description: 'Saving this gives certificates to 9 students now. A certificate stays theirs unless you take it back.',
      confirmLabel: 'Save and give',
    })
    expect(dryRunAsk({ would_issue: 1, would_remove: { sends: 0, bytes: 0 } })?.description).toContain('gives a certificate to 1 student now')
    expect(dryRunAsk({ would_issue: 0, would_remove: { sends: 41, bytes: 180 * 1024 ** 2 } })).toEqual({
      title: 'Remove the photos of 41 sends?',
      description: 'This removes the photos of 41 sends (180 MB) within the hour. Results and points stay.',
      confirmLabel: 'Save and remove',
    })
    const both = dryRunAsk({ would_issue: 2, would_remove: { sends: 1, bytes: 2048 } })
    expect(both?.description).toContain('certificates to 2 students')
    expect(both?.description).toContain('photos of 1 send (2 KB)')
    expect(both?.confirmLabel).toBe('Save and give')
  })
})

describe('points and graduation', () => {
  const rule = DEFAULT_ST_GRADUATION

  it('says the rule in one live sentence', () => {
    expect(ruleSentence(rule, { missions: 5, monthly: 1 })).toBe('To graduate, send every assignment (5 missions + 1 monthly).')
    expect(ruleSentence(rule, { missions: 12, monthly: 0 })).toBe('To graduate, send every assignment (12 missions).')
    expect(ruleSentence(rule, { missions: 0, monthly: 0 })).toBe('To graduate, send every assignment.')
    expect(ruleSentence({ ...rule, work: 'passed', may_miss: 2, min_attendance_pct: 75 }, { missions: 12, monthly: 1 })).toBe(
      'To graduate, pass all but 2 of the assignments (12 missions + 1 monthly) and come to 75% of the live classes.',
    )
  })

  it('says who gets a certificate, and when', () => {
    expect(whoSentence(rule, true)).toBe('Certificates go out by themselves, to every student who finishes.')
    expect(whoSentence(rule, false)).toBe('Certificates go out by themselves once the course has ended, to every student who finishes.')
    expect(whoSentence({ ...rule, paid_only: true }, true)).toBe('Certificates go out by themselves, to students on the paid list who finish. The others wait for you.')
    expect(whoSentence({ ...rule, auto_issue: false }, false)).toBe('You give each certificate yourself, from Students.')
    expect(whoSentence({ ...rule, auto_issue: false, paid_only: true }, true)).toContain('not on the paid list are marked there')
  })

  it('labels the switches and choices with the numbers of today', () => {
    expect(paidOnlyLabel(11, 14)).toBe('Only students on the paid list (11 of 14 now)')
    expect(attendanceOptions(0).map((o) => o.label)).toEqual(['Off', '50%', '60%', '75%', '80%'])
    expect(attendanceOptions(90).map((o) => o.label)).toEqual(['Off', '50%', '60%', '75%', '80%', '90%'])
    expect(stayedWords(80, 10)).toBe('Stayed till the end = there for 80% of the live class and still there 10 minutes before it ended.')
    // The engine never asks for less than two minutes.
    expect(stayedWords(80, 0)).toContain('still there 2 minutes')
    expect(pointsWords({ assignment: 500, assignment_late_pct: 50, ai_bonus_max: 100 })).toBe('On time 500 · late 250 · quality up to +100')
    expect(pointsWords({ assignment: 1500, assignment_late_pct: 0, ai_bonus_max: 0 })).toBe('On time 1,500 · late 0')
  })
})

describe('a new batch', () => {
  const batches = [
    { id: 'b7', program_id: 'wpm', name: 'Batch 7' },
    { id: 'c2', program_id: 'films', name: 'Films 2' },
    { id: 'b6', program_id: 'wpm', name: 'Batch 6' },
  ]

  it('copies from the newest batch of the same program, else the newest of all', () => {
    expect(copySource(batches, 'wpm')?.name).toBe('Batch 7')
    expect(copySource(batches, 'films')?.name).toBe('Films 2')
    expect(copySource(batches, 'a-new-program')?.name).toBe('Batch 7')
    expect(copySource([], 'wpm')).toBeNull()
  })

  it('starts a new batch on the program of the batch that is open', () => {
    const programs = [{ id: 'wpm' }, { id: 'films' }]
    // Opened from a Films batch: the new one is a Films batch, copying Films' settings, not the first program's.
    expect(startProgram(programs, 'films', '__new__')).toBe('films')
    expect(copySource(batches, startProgram(programs, 'films', '__new__'))?.name).toBe('Films 2')
    // A program that is gone, or no batch open: the first; no program at all: a new one.
    expect(startProgram(programs, 'gone', '__new__')).toBe('wpm')
    expect(startProgram(programs, null, '__new__')).toBe('wpm')
    expect(startProgram([], 'films', '__new__')).toBe('__new__')
  })

  it('reads "from mission 8 to 12"', () => {
    expect(missionRange('1', '12')).toEqual({ from: 1, to: 12, count: 12 })
    expect(missionRange('8', '12')).toEqual({ from: 8, to: 12, count: 5 })
    expect(missionRange('', '')).toEqual({ from: 1, to: 12, count: 12 })
    expect(missionRange('9', '3')).toEqual({ from: 9, to: 9, count: 1 })
    expect(missionRange('1', '500')).toEqual({ from: 1, to: 60, count: 60 })
  })
})

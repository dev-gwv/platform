import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MutationObserver, QueryClient } from '@tanstack/react-query'
import { stAttendanceView, type z } from '@ipc/contracts'
import { ApiError } from '@/shared/api/client'
import { testId, testMission } from './admin/fixtures'
import { isUnsaved, savedWords } from './admin/attendance'
import { adminKeys, afterWrite, attendanceCsvOptions, linkAttendanceOptions, linkBody, markAttendanceOptions, zoomSyncBody } from './api'

// The server's answers are given by hand here; the rest of the client stays as it is.
const callApi = vi.hoisted(() => vi.fn())
vi.mock('@/shared/api/client', async (real) => ({ ...(await real<Record<string, unknown>>()), callApi }))

type AttendanceView = z.infer<typeof stAttendanceView>

/** A promise settled by hand, to answer the server's calls in any order. */
function later<T>() {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}
const tick = () => new Promise((r) => setTimeout(r, 0))

describe('what a write sends', () => {
  it('asks Zoom plainly, and to move the mission only when the admin said yes', () => {
    expect(zoomSyncBody({ id: 'm1' })).toBeUndefined()
    expect(zoomSyncBody({ id: 'm1', move: false })).toBeUndefined()
    expect(zoomSyncBody({ id: 'm1', move: true })).toEqual({ move: true })
  })

  it('names one Zoom name of a joined row only when one is meant', () => {
    expect(linkBody({ id: 'r1', member_id: testId(3), member_name: 'Chitra Nair', part: 1 })).toEqual({ member_id: testId(3), ignore: false, remember: true, part: 1 })
    expect(linkBody({ id: 'r1', member_id: null, part: 0 })).toEqual({ member_id: null, ignore: false, remember: true, part: 0 })
    // A whole row: no `part`, so the server never splits it.
    expect(linkBody({ id: 'r1', member_id: null, ignore: true, remember: false })).toEqual({ member_id: null, ignore: true, remember: false })
  })

  it('sends the name that was on screen at that place, so a row changed meanwhile is refused, not split wrongly', () => {
    expect(linkBody({ id: 'r1', member_id: null, part: 1, part_name: 'iPhone' })).toEqual({ member_id: null, ignore: false, remember: true, part: 1, part_name: 'iPhone' })
    // A name without a place means nothing: a whole row is never sent one.
    expect(linkBody({ id: 'r1', member_id: testId(3), part_name: 'iPhone' })).toEqual({ member_id: testId(3), ignore: false, remember: true })
  })
})

describe('linking names, one after another', () => {
  const mission = { ...testMission(9, '2026-12-20T20:00'), batch_id: testId(1) }
  const key = adminKeys.attendance(mission.id)
  const part = (name: string, minutes: number) => ({ name, email: null, joined_at: null, left_at: null, minutes })
  const row = (over: Partial<AttendanceView['rows'][number]>) => ({
    key: 'row',
    member_id: null,
    member_name: null,
    zoom_name: '',
    zoom_email: null,
    joined_at: null,
    left_at: null,
    minutes: 60,
    stayed_to_end: false,
    matched_by: null,
    by_hand: false,
    parts: [],
    ...over,
  })
  // Chitra's row joined from three Zoom names, and one name still under "Who is this?".
  const joined = row({
    key: 'row-1',
    member_id: testId(1),
    member_name: 'Chitra Nair',
    zoom_name: 'Chitra Nair + Asha R + iPhone',
    minutes: 120,
    stayed_to_end: true,
    matched_by: 'name',
    parts: [part('Chitra Nair', 120), part('Asha R', 117), part('iPhone', 55)],
  })
  const loose = row({ key: 'row-2', zoom_name: 'Redmi Note 9' })
  const start = stAttendanceView.parse({
    mission,
    rows: [joined, loose],
    absent: [{ id: testId(3), name: 'Dev Mehta', joined_after: false }],
    session_minutes: 120,
    ignored: [],
  })
  const refused = new ApiError(409, 'Someone else changed this row just now. Check it and try again.')
  const shown = (qc: QueryClient, rowKey: string) => qc.getQueryData<AttendanceView>(key)?.rows.find((r) => r.key === rowKey)
  const namesOn = (qc: QueryClient) => shown(qc, 'row-1')?.parts.map((p) => p.name)

  let qc: QueryClient
  beforeEach(() => {
    callApi.mockReset()
    qc = new QueryClient()
    qc.setQueryData(key, start)
  })

  it('says the server’s sentence when the row was changed by someone else, and reads the class again', async () => {
    const answer = later<{ ok: boolean }>()
    callApi.mockReturnValueOnce(answer.promise)
    const failed = vi.fn()
    const links = new MutationObserver(qc, linkAttendanceOptions(qc, mission.id, failed))
    const press = links.mutate({ id: 'row-1', member_id: null, part: 1, part_name: 'Asha R' })
    await tick()
    expect(callApi).toHaveBeenCalledWith('/success/attendance/row-1', expect.objectContaining({ method: 'PATCH', body: { member_id: null, ignore: false, remember: true, part: 1, part_name: 'Asha R' } }))
    // Shown at once: the name is off Chitra's row.
    expect(namesOn(qc)).toEqual(['Chitra Nair', 'iPhone'])
    answer.reject(refused)
    await expect(press).rejects.toBe(refused)
    // What the server said, as it said it.
    expect(failed).toHaveBeenCalledExactlyOnceWith(refused)
    // The name that was taken off on screen is back for the moment, and the class is marked to be read again:
    // what the dialog shows next is the server's own list, not the one the press was made from.
    expect(namesOn(qc)).toEqual(['Chitra Nair', 'Asha R', 'iPhone'])
    expect(qc.getQueryState(key)?.isInvalidated).toBe(true)
  })

  it('says a refusal of an earlier link too, and leaves a later one on screen', async () => {
    const first = later<{ ok: boolean }>()
    const second = later<{ ok: boolean }>()
    callApi.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const failed = vi.fn()
    const handedToMutate = vi.fn()
    const links = new MutationObserver(qc, linkAttendanceOptions(qc, mission.id, failed))
    // The dialog is open.
    const onScreen = links.subscribe(() => {})
    const a = links.mutate({ id: 'row-1', member_id: null, part: 1, part_name: 'Asha R' }, { onError: handedToMutate })
    await tick()
    const b = links.mutate({ id: 'row-2', member_id: testId(3), member_name: 'Dev Mehta' })
    await tick()
    expect(namesOn(qc)).toEqual(['Chitra Nair', 'iPhone'])
    expect(shown(qc, 'row-2')?.member_name).toBe('Dev Mehta')

    first.reject(refused)
    await expect(a).rejects.toBe(refused)
    // React Query calls a callback handed to `mutate` only for the last press: the first refusal would go unsaid.
    expect(handedToMutate).not.toHaveBeenCalled()
    expect(failed).toHaveBeenCalledExactlyOnceWith(refused)
    // Dev's link is still on its way: going back to before the first press would take it off the screen too.
    expect(shown(qc, 'row-2')?.member_name).toBe('Dev Mehta')

    second.resolve({ ok: true })
    await b
    expect(failed).toHaveBeenCalledOnce()
    expect(qc.getQueryState(key)?.isInvalidated).toBe(true)
    onScreen()
  })

  it('shows a name taken off a joined row at once, as a row nothing can be done to until the class is read again', async () => {
    const answer = later<{ ok: boolean }>()
    callApi.mockReturnValueOnce(answer.promise)
    const links = new MutationObserver(qc, linkAttendanceOptions(qc, mission.id))
    const press = links.mutate({ id: 'row-1', member_id: null, part: 2, part_name: 'iPhone' })
    await tick()
    const loose = () => (qc.getQueryData<AttendanceView>(key)?.rows ?? []).filter((r) => !r.member_id && r.zoom_name === 'iPhone')
    // On screen under "Who is this?" while the first answer is on its way. Its key is the screen's own:
    // a link sent for it would find no row, so the dialog offers no picker for it yet.
    expect(loose().map(isUnsaved)).toEqual([true])
    expect(isUnsaved(shown(qc, 'row-2')!)).toBe(false)
    answer.resolve({ ok: true })
    await press
    // The class is marked to be read again: the server's own row, with its own key, takes its place.
    expect(qc.getQueryState(key)?.isInvalidated).toBe(true)
  })

  it('goes back at once when the only link fails', async () => {
    callApi.mockRejectedValueOnce(new Error('offline'))
    const links = new MutationObserver(qc, linkAttendanceOptions(qc, mission.id))
    await expect(links.mutate({ id: 'row-2', member_id: testId(3), member_name: 'Dev Mehta' })).rejects.toThrow('offline')
    expect(shown(qc, 'row-2')?.member_id).toBeNull()
    expect(qc.getQueryData<AttendanceView>(key)?.absent.map((x) => x.name)).toEqual(['Dev Mehta'])
  })
})

describe('marking by hand, one student after another', () => {
  const mission = { ...testMission(9, '2026-12-20T20:00'), batch_id: testId(1) }
  const student = (n: number, name: string) => ({ id: testId(n), name, joined_after: false })
  const came = (n: number, name: string) => ({
    key: `hand:${testId(n)}`,
    member_id: testId(n),
    member_name: name,
    zoom_name: '',
    zoom_email: null,
    joined_at: null,
    left_at: null,
    minutes: 120,
    stayed_to_end: true,
    matched_by: 'manual' as const,
    by_hand: true,
    parts: [],
  })
  const view = (rows: AttendanceView['rows'], absent: AttendanceView['absent']): AttendanceView => stAttendanceView.parse({ mission, rows, absent, session_minutes: null, ignored: [] })
  const key = adminKeys.attendance(mission.id)
  const names = (qc: QueryClient) => (qc.getQueryData<AttendanceView>(key)?.rows ?? []).map((r) => r.member_name).sort()

  let qc: QueryClient
  beforeEach(() => {
    callApi.mockReset()
    qc = new QueryClient()
    qc.setQueryData(key, view([], [student(1, 'Divya'), student(2, 'Imran')]))
  })

  it('keeps a later mark on screen when an earlier answer lands first', async () => {
    const first = later<AttendanceView>()
    const second = later<AttendanceView>()
    callApi.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const marks = new MutationObserver(qc, markAttendanceOptions(qc, mission.id))
    const a = marks.mutate({ member_id: testId(1), name: 'Divya', mark: 'present' })
    await tick()
    const b = marks.mutate({ member_id: testId(2), name: 'Imran', mark: 'present' })
    await tick()
    expect(names(qc)).toEqual(['Divya', 'Imran'])

    // The first answer is the class as the server had it before Imran's mark arrived.
    first.resolve(view([came(1, 'Divya')], [student(2, 'Imran')]))
    await a
    expect(names(qc)).toEqual(['Divya', 'Imran'])

    second.resolve(view([came(1, 'Divya'), came(2, 'Imran')], []))
    await b
    expect(names(qc)).toEqual(['Divya', 'Imran'])
    expect(qc.getQueryData<AttendanceView>(key)?.rows.every((r) => r.key.startsWith('hand:'))).toBe(true)
    // Read once more when the last one has landed, in case the answers came out of order.
    expect(qc.getQueryState(key)?.isInvalidated).toBe(true)
  })

  it('does not undo a later mark when an earlier one fails, and says so', async () => {
    const first = later<AttendanceView>()
    const second = later<AttendanceView>()
    callApi.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const failed = vi.fn()
    const marks = new MutationObserver(qc, markAttendanceOptions(qc, mission.id, failed))
    const a = marks.mutate({ member_id: testId(1), name: 'Divya', mark: 'present' })
    await tick()
    const b = marks.mutate({ member_id: testId(2), name: 'Imran', mark: 'present' })
    await tick()

    first.reject(new Error('offline'))
    await expect(a).rejects.toThrow('offline')
    expect(failed).toHaveBeenCalledOnce()
    // Imran's mark is still on its way: going back to before Divya's would take it off too.
    expect(names(qc)).toContain('Imran')

    second.resolve(view([came(2, 'Imran')], [student(1, 'Divya')]))
    await b
    expect(names(qc)).toEqual(['Imran'])
  })

  it('goes back when the only mark fails', async () => {
    callApi.mockRejectedValueOnce(new Error('offline'))
    const marks = new MutationObserver(qc, markAttendanceOptions(qc, mission.id))
    await expect(marks.mutate({ member_id: testId(1), name: 'Divya', mark: 'present' })).rejects.toThrow('offline')
    expect(names(qc)).toEqual([])
  })
})

describe('saving a Zoom file', () => {
  const mission = { ...testMission(9, '2026-12-20T20:00'), batch_id: testId(1) }
  const key = adminKeys.attendance(mission.id)
  const came = (n: number, name: string, over: Partial<AttendanceView['rows'][number]> = {}) => ({
    key: `row-${n}`,
    member_id: testId(n),
    member_name: name,
    zoom_name: name,
    zoom_email: null,
    joined_at: '2026-12-20T14:30:00.000Z',
    left_at: '2026-12-20T16:30:00.000Z',
    minutes: 120,
    stayed_to_end: true,
    matched_by: 'name' as const,
    by_hand: false,
    parts: [],
    ...over,
  })
  // The file held Neha and Aarav, both with a hand mark that stays.
  const fileRows = [came(1, 'Neha Rao', { by_hand: true }), came(2, 'Aarav Shah', { by_hand: true })]
  // The class also holds Imran, marked "came" by hand: Zoom never saw him, so the file has no row for him.
  const classRows = [...fileRows, came(3, 'Imran Sheikh', { key: `hand:${testId(3)}`, zoom_name: '', joined_at: null, left_at: null, matched_by: 'manual', by_hand: true })]
  const file = (saved: boolean) => ({ rows: fileRows, skipped: 0, session_minutes: 120, saved, moved: null })
  const vars = (save: boolean) => ({ missionId: mission.id, csv: 'Name,…', offset_min: 330, save })

  let qc: QueryClient
  beforeEach(() => {
    callApi.mockReset()
    qc = new QueryClient()
  })

  it('says what was saved from the class as it is stored, hand marks for students Zoom never saw included', async () => {
    const stored = stAttendanceView.parse({ mission, rows: classRows, absent: [], session_minutes: 120, ignored: [] })
    callApi.mockResolvedValueOnce(file(true)).mockResolvedValueOnce(stored)
    const r = await new MutationObserver(qc, attendanceCsvOptions(qc)).mutate(vars(true))
    expect(callApi).toHaveBeenNthCalledWith(2, `/success/missions/${mission.id}/attendance`, expect.anything())
    expect(savedWords(r.rows, r.stored?.rows)).toBe('Saved: 3 students came. 3 marks made by hand stayed as they were.')
    // The dialog shows the stored class at once.
    expect(qc.getQueryData<AttendanceView>(key)?.rows).toHaveLength(3)
  })

  it('asks for nothing more after a preview', async () => {
    callApi.mockResolvedValueOnce(file(false))
    const r = await new MutationObserver(qc, attendanceCsvOptions(qc)).mutate(vars(false))
    expect(callApi).toHaveBeenCalledOnce()
    expect(r.stored).toBeNull()
  })

  it('still says the file was saved when the class could not be read after it', async () => {
    callApi.mockResolvedValueOnce(file(true)).mockRejectedValueOnce(new Error('offline'))
    const r = await new MutationObserver(qc, attendanceCsvOptions(qc)).mutate(vars(true))
    expect(r.saved).toBe(true)
    expect(savedWords(r.rows, r.stored?.rows)).toBe('Saved: 2 students came. 2 marks made by hand stayed as they were.')
  })
})

describe('a write whose screen goes away while the lists re-read', () => {
  /** A write as the tracker's hooks make them: done only when the lists have re-read. */
  const write = (qc: QueryClient, refreshed: Promise<void>) => new MutationObserver(qc, { mutationFn: async (n: number) => ({ given: n }), onSuccess: () => refreshed })

  it('still gets its answer through afterWrite; the callback handed to mutate is never called', async () => {
    const qc = new QueryClient()
    const refreshed = later<void>()
    const give = write(qc, refreshed.promise)
    const onScreen = give.subscribe(() => {})
    const lost = vi.fn()
    const done = vi.fn()
    afterWrite(give.mutate(2, { onSuccess: lost }), done, () => {})
    await tick()
    // The student list re-read first: nobody is "ready", so the dialog that asked is gone.
    onScreen()
    refreshed.resolve()
    await tick()
    expect(lost).not.toHaveBeenCalled()
    expect(done).toHaveBeenCalledWith({ given: 2 })
  })

  it('says when the write failed', async () => {
    const qc = new QueryClient()
    const stuck = new MutationObserver(qc, { mutationFn: async () => Promise.reject(new Error('no')) })
    const failed = vi.fn()
    afterWrite(stuck.mutate(), () => {}, failed)
    await tick()
    expect(failed).toHaveBeenCalledOnce()
  })
})

import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/shared/api/client'
import type { ZoomSyncVars } from '../api'
import { readFromZoom, type ZoomReadDeps } from './zoom-read'

const mission = { id: 'm9', number: 9 }
const moved = { note: 'The class ran 3:05–5:10 pm, not 8 pm.', live_at: new Date('2026-12-20T15:05:00+05:30').toISOString() }
const plain = { ok: true, message: 'Zoom is in: 12 students came.', moved: null }
const elsewhere = { ok: true, message: 'Zoom is in: 12 students came. The class ran 3:05–5:10 pm, not 8 pm.', moved }
const after = { ok: true, message: 'Zoom is in: 12 students came. Mission 9 now starts at 3:05 pm.', moved: null }

function deps(answers: ((v: ZoomSyncVars) => Promise<typeof plain | typeof elsewhere>)[], yes = true) {
  const sent: ZoomSyncVars[] = []
  const d = {
    sync: vi.fn((v: ZoomSyncVars) => {
      sent.push(v)
      return answers[sent.length - 1]!(v)
    }),
    confirm: vi.fn(async () => yes),
    ok: vi.fn(),
    bad: vi.fn(),
  } satisfies ZoomReadDeps
  return { d, sent }
}

describe('Get from Zoom', () => {
  it('reads once and says what Zoom said', async () => {
    const { d, sent } = deps([async () => plain])
    await readFromZoom(d, mission)
    expect(sent).toEqual([{ id: 'm9' }])
    expect(d.confirm).not.toHaveBeenCalled()
    expect(d.ok).toHaveBeenCalledWith('Zoom is in: 12 students came.')
  })

  it('offers to move the mission when the class ran at another time, and reads again with the move on a yes', async () => {
    const { d, sent } = deps([async () => elsewhere, async () => after])
    await readFromZoom(d, mission)
    expect(d.confirm).toHaveBeenCalledWith({ title: 'Move Mission 9 to 3:05 pm?', description: moved.note, confirmLabel: 'Move it', cancelLabel: 'No, leave it' })
    expect(sent).toEqual([{ id: 'm9' }, { id: 'm9', move: true }])
    expect(d.ok).toHaveBeenCalledOnce()
    expect(d.ok).toHaveBeenCalledWith('Zoom is in: 12 students came. Mission 9 now starts at 3:05 pm.')
  })

  it('leaves the mission where it is on a no, and still says the attendance is in', async () => {
    const { d, sent } = deps([async () => elsewhere], false)
    await readFromZoom(d, mission)
    expect(sent).toEqual([{ id: 'm9' }])
    expect(d.ok).toHaveBeenCalledWith(elsewhere.message)
  })

  it('says the attendance is in when only the move failed', async () => {
    const { d } = deps([async () => elsewhere, async () => Promise.reject(new ApiError(502, 'Zoom did not answer.'))])
    await readFromZoom(d, mission)
    expect(d.ok).not.toHaveBeenCalled()
    expect(d.bad).toHaveBeenCalledWith('The attendance is in, but Mission 9 could not be moved. Change its time on Missions.')
  })

  it('says why when Zoom could not be read at all', async () => {
    const refused = deps([async () => ({ ok: false, message: 'Zoom has no session on Sun 20 Dec.', moved: null })])
    await readFromZoom(refused.d, mission)
    expect(refused.d.bad).toHaveBeenCalledWith('Zoom has no session on Sun 20 Dec.')
    const down = deps([async () => Promise.reject(new TypeError(''))])
    await readFromZoom(down.d, mission)
    expect(down.d.bad).toHaveBeenCalledWith('Zoom could not be reached. Upload the Zoom file instead.')
  })
})

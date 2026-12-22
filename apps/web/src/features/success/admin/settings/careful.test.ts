import { describe, expect, it, vi } from 'vitest'
import type { BatchPatch } from '../../api-graduation'
import { carefulSave, finishSave, type CarefulDeps } from './careful'

function deps(over: Partial<CarefulDeps> = {}) {
  const steps: string[] = []
  const d: CarefulDeps = {
    fresh: true,
    confirm: vi.fn(async (ask) => {
      steps.push(`ask: ${ask.title}`)
      return true
    }),
    dryRun: vi.fn(async (patch: BatchPatch) => {
      steps.push(`dry run: ${JSON.stringify(patch)}`)
      return { would_issue: 0, would_remove: { sends: 0, bytes: 0 } }
    }),
    write: vi.fn(async (patch: BatchPatch) => {
      steps.push(`save: ${JSON.stringify(patch)}`)
      return { sync: null, issued: 0 }
    }),
    ok: vi.fn(),
    bad: vi.fn(),
    ...over,
  }
  return { d, steps }
}

describe('saving a batch the careful way', () => {
  it('asks what the save would give before it saves, and stops on a no', async () => {
    const giving = { dryRun: vi.fn(async () => ({ would_issue: 9, would_remove: { sends: 0, bytes: 0 } })) }
    const yes = deps(giving)
    expect(await carefulSave(yes.d, { settings: {} as never }, { done: 'Saved.' })).toEqual({ sync: null, issued: 0 })
    expect(yes.d.confirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'Give 9 certificates now?', confirmLabel: 'Save and give' }))
    const no = deps({ ...giving, confirm: vi.fn(async () => false) })
    expect(await carefulSave(no.d, { settings: {} as never })).toBeNull()
    expect(no.d.write).not.toHaveBeenCalled()
  })

  it('asks nothing when the save sets nothing off, and only for what can', async () => {
    const quiet = deps()
    await carefulSave(quiet.d, { status: 'active' }, { done: 'Batch saved.' })
    expect(quiet.d.confirm).not.toHaveBeenCalled()
    expect(quiet.d.ok).toHaveBeenCalledWith('Batch saved.')
    // A name cannot give a certificate, and an older server has no dry run to ask.
    const name = deps()
    await carefulSave(name.d, { name: 'Batch 8' })
    expect(name.d.dryRun).not.toHaveBeenCalled()
    const old = deps({ fresh: false })
    await carefulSave(old.d, { status: 'finished' })
    expect(old.d.dryRun).not.toHaveBeenCalled()
    expect(old.d.write).toHaveBeenCalled()
  })

  it('saves nothing when it could not find out what saving would do', async () => {
    const down = deps({ dryRun: vi.fn(async () => Promise.reject(new Error('offline'))) })
    expect(await carefulSave(down.d, { status: 'finished' })).toBeNull()
    expect(down.d.write).not.toHaveBeenCalled()
    expect(down.d.bad).toHaveBeenCalledWith(expect.any(Error), 'We could not check what saving would do, so nothing was saved. Try again.')
  })
})

describe('Mark the batch finished', () => {
  it('says first that it gives certificates at once, with the count, and then how many were given', async () => {
    // The last class's attendance is not in: two students are held until the batch is finished.
    const { d, steps } = deps({
      dryRun: vi.fn(async (patch: BatchPatch) => {
        steps.push(`dry run: ${JSON.stringify(patch)}`)
        return { would_issue: patch.status === 'finished' ? 2 : 0, would_remove: { sends: 0, bytes: 0 } }
      }),
      write: vi.fn(async (patch: BatchPatch) => {
        steps.push(`save: ${JSON.stringify(patch)}`)
        return { sync: null, issued: 2 }
      }),
    })
    await carefulSave(d, ...finishSave('Batch 7', 14))
    expect(steps).toEqual(['ask: Mark Batch 7 finished?', 'dry run: {"status":"finished"}', 'ask: Give 2 certificates now?', 'save: {"status":"finished"}'])
    expect(d.ok).toHaveBeenCalledWith('Batch 7 is finished. 2 certificates were given.')
  })

  it('finishes nothing when the admin says no to the certificates', async () => {
    const { d } = deps({
      confirm: vi.fn(async (ask) => !ask.title.startsWith('Give')),
      dryRun: vi.fn(async () => ({ would_issue: 2, would_remove: { sends: 0, bytes: 0 } })),
    })
    expect(await carefulSave(d, ...finishSave('Batch 7', 14))).toBeNull()
    expect(d.write).not.toHaveBeenCalled()
  })
})

import { describe, expect, it } from 'vitest'
import { Together } from './together'

const tick = () => new Promise((r) => setTimeout(r, 5))

describe('many asking at once', () => {
  it('answers a crowd with two runs, and nobody with one that began before they asked', async () => {
    const t = new Together<number>()
    let saved = 0
    let runs = 0
    const read = async () => {
      runs++
      const seen = saved
      await tick()
      return seen
    }
    const first = t.run('b', read)
    // Saved after the first read began: it cannot have seen this.
    saved = 7
    const crowd = Array.from({ length: 300 }, () => t.run('b', read))
    expect(await first).toBe(0)
    expect(new Set(await Promise.all(crowd))).toEqual(new Set([7]))
    expect(runs).toBe(2)
    // Nothing is kept: the next one asks again.
    saved = 8
    expect(await t.run('b', read)).toBe(8)
  })

  it('keeps batches apart, and a failed run does not stop the next', async () => {
    const t = new Together<string>()
    const bad = t.run('a', async () => {
      await tick()
      throw new Error('no')
    })
    const after = t.run('a', async () => 'a')
    const other = t.run('b', async () => 'b')
    await expect(bad).rejects.toThrow('no')
    expect(await after).toBe('a')
    expect(await other).toBe('b')
  })
})

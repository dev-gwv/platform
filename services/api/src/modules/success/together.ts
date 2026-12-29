/**
 * Many asking for the same thing at the same moment, answered by one run
 * (29 Dec: hundreds of students open the app and send their work in the same
 * minutes, and each used to read the whole batch for themselves).
 *
 * Never a cache: whoever asks gets a run that *started after* they asked. If
 * one is already going, it may have missed what they just saved, so they wait
 * for the next one, together with everyone else who comes meanwhile. So at
 * most two runs per key are ever queued, however many ask.
 */
export class Together<T> {
  private readonly going = new Map<string, Promise<T>>()
  private readonly next = new Map<string, Promise<T>>()

  run(key: string, work: () => Promise<T>): Promise<T> {
    const waiting = this.next.get(key)
    if (waiting) return waiting
    const now = this.going.get(key)
    if (!now) return this.start(key, work)
    const after = now
      .then(
        () => undefined,
        () => undefined,
      )
      .then(() => {
        this.next.delete(key)
        return this.start(key, work)
      })
    this.next.set(key, after)
    return after
  }

  private start(key: string, work: () => Promise<T>): Promise<T> {
    const p = work().finally(() => {
      if (this.going.get(key) === p) this.going.delete(key)
    })
    this.going.set(key, p)
    return p
  }
}

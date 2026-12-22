import type { BatchPatch, SaveAnswer } from '../../api-graduation'
import { dryRunAsk, statusAsk, type Ask } from './logic'

/**
 * Saving a batch the careful way, as plain steps (0344): ask what has to be
 * asked, find out what the save would set off at once (certificates given,
 * photos removed) and ask that too, then save and say what happened. Kept
 * apart from the screens so the order of the questions is tested.
 */

export interface CarefulDeps {
  /** The server knows graduation and files; an older one has no dry run to ask. */
  fresh: boolean
  confirm: (ask: Ask) => Promise<boolean>
  /** What saving this would set off at once. Saves nothing. */
  dryRun: (patch: BatchPatch) => Promise<{ would_issue: number; would_remove: { sends: number; bytes: number } }>
  write: (patch: BatchPatch) => Promise<SaveAnswer>
  ok: (message: string) => void
  bad: (e: unknown, fallback: string) => void
  /** True while the dry run and its question are open, so the button can wait. */
  checking?: (on: boolean) => void
}

export interface CarefulOpts {
  /** The toast once it is saved; how many certificates were given is added to it. */
  done?: string
  asks?: (Ask | null)[]
}

/** Resolves with the server's answer once it is saved, and with null when it was not (declined, or it failed and said so). */
export async function carefulSave(d: CarefulDeps, patch: BatchPatch, opts: CarefulOpts = {}): Promise<SaveAnswer | null> {
  for (const ask of opts.asks ?? []) {
    if (ask && !(await d.confirm(ask))) return null
  }
  // Only these can give a certificate or remove a file.
  if (d.fresh && (patch.settings || patch.certificate || patch.status)) {
    d.checking?.(true)
    try {
      const ask = dryRunAsk(await d.dryRun(patch))
      if (ask && !(await d.confirm(ask))) return null
    } catch (e) {
      d.bad(e, 'We could not check what saving would do, so nothing was saved. Try again.')
      return null
    } finally {
      d.checking?.(false)
    }
  }
  try {
    const answer = await d.write(patch)
    const given = answer.issued > 0 ? ` ${answer.issued === 1 ? '1 certificate was given.' : `${answer.issued} certificates were given.`}` : ''
    if (opts.done) d.ok(`${opts.done}${given}`)
    return answer
  } catch (e) {
    d.bad(e, 'We could not save that.')
    return null
  }
}

/**
 * "Mark the batch finished", wherever it is pressed. A finished batch no
 * longer waits for its last class's attendance, so certificates can go out
 * the moment it is saved: it goes through the careful save like the status
 * in Settings, which asks "Give N certificates now?" first.
 */
export function finishSave(batchName: string, students: number): [BatchPatch, CarefulOpts] {
  return [{ status: 'finished' }, { done: `${batchName} is finished.`, asks: [statusAsk('active', 'finished', batchName, students)] }]
}

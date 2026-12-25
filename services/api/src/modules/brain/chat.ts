import type { BrainAction, BrainEvent } from '@ipc/contracts'
import type { AuthContext, Env } from '../../context'
import { todayInIndia } from '../../lib/dates'
import { withService } from '../../lib/db'
import { propose, MAX_CARDS } from './actions'
import type { Caller } from './caller'
import type { Engine } from './engine'
import { claudeCostMicros } from './engine-claude'
import { aboutNow, RULES } from './rules'
import { finish, type Owner } from './store'
import { checkArgs, runRead, TOOLS, toolNamed } from './tools'

/** The whole answer, every look-up included. */
export const ANSWER_MS = 170_000

const ROLE: Record<string, string> = { super_admin: 'owner', admin: 'admin', manager: 'manager' }

export interface AnswerJob {
  env: Env
  auth: AuthContext
  studio: string
  caller: Caller
  engine: Engine
  own: boolean
  answerId: string
  history: { role: 'user' | 'assistant'; text: string }[]
  emit(e: BrainEvent): void
}

/**
 * Write one answer. It runs to its end and is stored even when the person
 * closes the page: they paid a question for it, and find it when they come back.
 */
export async function writeAnswer(j: AnswerJob): Promise<void> {
  const o: Owner = { companyId: j.auth.companyId, userId: j.auth.userId }
  const steps: string[] = []
  const step = (s: string) => {
    if (steps.includes(s)) return
    steps.push(s)
    j.emit({ type: 'step', text: s })
  }
  const today = todayInIndia()
  const signal = AbortSignal.timeout(ANSWER_MS)
  let readChars = 0
  // Characters of tool answers one answer may read in all (about ten full lists).
  const READ_ROOM = 240_000

  const result = await j.engine
    .answer({
      rules: RULES,
      about: aboutNow({
        studio: j.studio,
        person: j.auth.displayName,
        role: j.auth.isOwner ? 'owner' : (ROLE[j.auth.role] ?? 'team member'),
        today,
        weekday: new Date(`${today}T00:00:00Z`).toLocaleDateString('en-IN', { weekday: 'long', timeZone: 'UTC' }),
        seesMoney: j.caller.seesMoney,
      }),
      history: j.history,
      tools: TOOLS,
      signal,
      onText: (text) => j.emit({ type: 'text', text }),
      async runTool(name, input) {
        const tool = toolNamed(name)
        if (!tool) return { text: 'There is no such tool.', failed: true }
        // One answer reads only so much: every word read is paid for again on each later step.
        if (tool.kind === 'read' && readChars > READ_ROOM) {
          return { text: 'That is enough reading for one answer. Answer from what you have, and say what you did not look at.', failed: true }
        }
        const checked = checkArgs(tool, input)
        if (!checked.ok) return { text: checked.error, failed: true }
        // A change shows as its own card; only what was looked at is listed.
        if (tool.kind === 'read') step(tool.step)
        try {
          if (tool.kind === 'read') {
            const r = await runRead(tool, j.caller, checked.args)
            readChars += r.text.length
            return r
          }
          const p = await tool.plan(j.caller, checked.args)
          if (!p.ok) return { text: p.error, failed: true }
          const action: BrainAction | null = await propose(j.env, o, { messageId: j.answerId, tool: tool.name, args: checked.args, plan: p.plan })
          if (!action) return { text: `Only ${MAX_CARDS} changes fit in one answer. Say which are ready and offer to do the rest next.`, failed: true }
          j.emit({ type: 'action', action })
          return { text: `Ready for the person to confirm, NOT done yet: ${p.plan.title}: ${p.plan.lines.join('; ')}`, failed: false }
        } catch (e) {
          console.error('[brain] tool failed', name, e instanceof Error ? e.message : e)
          return { text: 'That could not be read just now.', failed: true }
        }
      },
    })
    .catch((e: unknown) => {
      console.error('[brain] answer failed', e instanceof Error ? e.message : e)
      return { ok: false as const, error: 'Something went wrong. Please ask again.', keyProblem: false, used: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }
    })

  if (j.own) {
    const said = result.ok ? null : result.keyProblem ? result.error : undefined
    // A key that stopped working is said where it is set up, until it works again.
    if (said !== undefined) {
      await withService(j.env, (sql) => sql`
        update studio_ai set last_error = ${said}, last_error_at = ${said ? sql`now()` : null} where company_id = ${o.companyId} and last_error is distinct from ${said}`).catch(() => undefined)
    }
  }
  const message = await finish(j.env, j.answerId, {
    text: result.ok ? result.text : (('partial' in result ? result.partial : '') ?? ''),
    steps,
    error: result.ok ? null : j.own && result.keyProblem ? `${result.error} Check it in Settings → AI.` : j.own ? result.error : result.keyProblem ? 'The brain is not working right now. We have been told.' : result.error,
    provider: j.engine.provider,
    model: result.ok ? result.model : j.engine.model,
    input: result.used.input,
    output: result.used.output,
    costMicros: j.own ? 0 : claudeCostMicros(j.engine.model, result.used),
  })
  // The platform's own key failing is ours to fix, whoever met it first.
  if (!j.own && !result.ok && result.keyProblem) console.error('[brain] THE PLATFORM CLAUDE KEY NEEDS ATTENTION:', result.error)
  j.emit({ type: 'done', message })
}

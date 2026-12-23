import type { BrainAction } from '@ipc/contracts'
import type { Env } from '../../context'
import { withService } from '../../lib/db'
import type { Caller } from './caller'
import type { Owner } from './store'
import { checkArgs, toolNamed } from './tools'
import type { ActTool, Plan } from './tool-kit'

/** At most this many cards from one answer: a person cannot read forty before pressing. */
export const MAX_CARDS = 10

export const propose = (env: Env, o: Owner, p: { messageId: string; tool: string; args: Record<string, unknown>; plan: Plan }): Promise<BrainAction | null> =>
  withService(env, async (sql) => {
    // Calls made together would each count before the others are written.
    await sql`select 1 from brain_messages where id = ${p.messageId} for update`
    const [n] = await sql<{ n: number }[]>`select count(*)::int as n from brain_actions where message_id = ${p.messageId}`
    if ((n?.n ?? 0) >= MAX_CARDS) return null
    const [a] = await sql<BrainAction[]>`
      insert into brain_actions (company_id, user_id, message_id, tool, args, title, lines)
      values (${o.companyId}, ${o.userId}, ${p.messageId}, ${p.tool}, ${sql.json(p.args as never)}, ${p.plan.title}, ${sql.json(p.plan.lines)})
      returning id, title, lines, status, result`
    return a ?? null
  })

export type Decided = { ok: true; action: BrainAction } | { ok: false; why: 'missing' | 'decided' }

export const cancel = (env: Env, o: Owner, id: string): Promise<Decided> => decide(env, o, id, 'cancelled')

async function decide(env: Env, o: Owner, id: string, to: 'cancelled' | 'running'): Promise<Decided> {
  return withService(env, async (sql) => {
    const [a] = await sql<BrainAction[]>`
      update brain_actions set status = ${to}, decided_at = now()
       where id = ${id} and user_id = ${o.userId} and company_id = ${o.companyId} and status = 'proposed'
      returning id, title, lines, status, result`
    if (a) return { ok: true as const, action: a }
    const [there] = await sql`select 1 from brain_actions where id = ${id} and user_id = ${o.userId} and company_id = ${o.companyId}`
    return { ok: false as const, why: there ? ('decided' as const) : ('missing' as const) }
  })
}

const settle = (env: Env, id: string, ok: boolean, result: string | null): Promise<BrainAction> =>
  withService(env, async (sql) => {
    const [a] = await sql<BrainAction[]>`
      update brain_actions set status = ${ok ? 'done' : 'failed'}, result = ${result} where id = ${id} returning id, title, lines, status, result`
    return a!
  })

/**
 * The person pressed Confirm. Taken first ('running'), so two presses do it
 * once. What it would change is worked out again and must still read as the
 * card did: someone else may have given the work away since.
 */
export async function confirm(env: Env, o: Owner, c: Caller, id: string): Promise<Decided> {
  const taken = await decide(env, o, id, 'running')
  if (!taken.ok) return taken
  const [row] = await withService(env, (sql) => sql<{ tool: string; args: Record<string, unknown> }[]>`select tool, args from brain_actions where id = ${id}`)
  try {
    const tool = toolNamed(row!.tool)
    if (tool?.kind !== 'act') return { ok: true, action: await settle(env, id, false, 'That can no longer be done here.') }
    const checked = checkArgs(tool, row!.args)
    if (!checked.ok) return { ok: true, action: await settle(env, id, false, checked.error) }
    const now = await tool.plan(c, checked.args)
    if (!now.ok) return { ok: true, action: await settle(env, id, false, now.error) }
    if (JSON.stringify(now.plan.lines) !== JSON.stringify(taken.action.lines)) {
      return { ok: true, action: await settle(env, id, false, 'Something here changed since. Ask again to see it as it is now.') }
    }
    const r = await tool.run(c, checked.args)
    return { ok: true, action: await settle(env, id, r.ok, r.ok ? null : r.error) }
  } catch (e) {
    console.error('[brain] action failed', e instanceof Error ? e.message : e)
    return { ok: true, action: await settle(env, id, false, 'That did not work. Please try again.') }
  }
}

/** Done at once for an API key that may act: ChatGPT and Claude ask their own person first. Kept on record either way. */
export async function actForKey(env: Env, o: Owner, keyId: string, c: Caller, tool: ActTool, args: Record<string, unknown>): Promise<{ text: string; failed: boolean }> {
  const p = await tool.plan(c, args)
  if (!p.ok) return { text: p.error, failed: true }
  const r = await tool.run(c, args)
  await withService(env, (sql) => sql`
    insert into brain_actions (company_id, user_id, api_key_id, tool, args, title, lines, status, result, decided_at)
    values (${o.companyId}, ${o.userId}, ${keyId}, ${tool.name}, ${sql.json(args as never)}, ${p.plan.title}, ${sql.json(p.plan.lines)},
            ${r.ok ? 'done' : 'failed'}, ${r.ok ? null : r.error}, now())`).catch((e: unknown) => console.error('[brain] could not record a key action', e))
  return r.ok ? { text: `Done. ${p.plan.title}: ${p.plan.lines.join('; ')}`, failed: false } : { text: r.error, failed: true }
}

import type { TransactionSql } from 'postgres'
import type { BrainAction, BrainMessage, BrainThread } from '@ipc/contracts'
import type { Env } from '../../context'
import { withService } from '../../lib/db'

/** An answer still "working" after this was cut off by a restart. */
export const STALE_MINUTES = 4
/** Earlier messages sent along with a question. */
const REMEMBERED = 20
const REMEMBERED_CHARS = 24_000

export interface Owner {
  companyId: string
  userId: string
}

const threadCols = (sql: TransactionSql) => sql`id, title, updated_at`
const CUT_OFF = 'This answer was cut off. Please ask again.'

export const listThreads = (env: Env, o: Owner) =>
  withService(env, (sql) => sql<BrainThread[]>`
    select ${threadCols(sql)} from brain_threads where user_id = ${o.userId} and company_id = ${o.companyId} order by updated_at desc limit 50`)

export async function readThread(env: Env, o: Owner, id: string): Promise<(BrainThread & { messages: BrainMessage[] }) | null> {
  return withService(env, async (sql) => {
    const [t] = await sql<BrainThread[]>`
      select ${threadCols(sql)} from brain_threads where id = ${id} and user_id = ${o.userId} and company_id = ${o.companyId}`
    if (!t) return null
    const rows = await sql<(Omit<BrainMessage, 'actions'> & { stale: boolean })[]>`
      select id, role, text, steps, status, error, created_at,
             (status = 'working' and created_at < now() - make_interval(mins => ${STALE_MINUTES})) as stale
        from (select * from brain_messages where thread_id = ${id} order by created_at desc, role limit 400) latest
       order by created_at, role desc`
    const acts = await sql<(BrainAction & { message_id: string })[]>`
      select a.id, a.message_id, a.title, a.lines, a.status, a.result from brain_actions a join brain_messages m on m.id = a.message_id
       where m.thread_id = ${id} order by a.created_at`
    return {
      ...t,
      messages: rows.map(({ stale, ...m }) => ({
        ...m,
        ...(stale ? { status: 'failed' as const, error: CUT_OFF } : {}),
        actions: acts.filter((a) => a.message_id === m.id).map(({ message_id: _m, ...a }) => a),
      })),
    }
  })
}

/** Not while it is being answered: the answer would have nowhere to go. What it used stays counted (brain_usage). */
export const deleteThread = (env: Env, o: Owner, id: string): Promise<'ok' | 'missing' | 'busy'> =>
  withService(env, async (sql) => {
    const [t] = await sql`select 1 from brain_threads where id = ${id} and user_id = ${o.userId} and company_id = ${o.companyId} for update`
    if (!t) return 'missing' as const
    const [busy] = await sql`
      select 1 from brain_messages where thread_id = ${id} and status = 'working' and created_at > now() - make_interval(mins => ${STALE_MINUTES}) limit 1`
    if (busy) return 'busy' as const
    await sql`delete from brain_threads where id = ${id}`
    return 'ok' as const
  })

export const titleFrom = (q: string): string => {
  const one = q.replace(/\s+/g, ' ').trim()
  return one.length <= 60 ? one : `${one.slice(0, 57).replace(/\s\S*$/, '')}...`
}

export type Begun =
  | { ok: true; thread: BrainThread; answerId: string; history: { role: 'user' | 'assistant'; text: string }[] }
  | { ok: false; why: 'limit' | 'busy' | 'missing' }

/**
 * Write the question and an empty answer to fill. Counted and written under
 * one lock a studio, so ten questions pressed at once cannot all be the last.
 */
/** What an answer on the platform's key is counted as until its real cost is known: fifteen US cents. */
export const HELD_MICROS = 150_000

export const begin = (env: Env, o: Owner, q: { threadId: string | null; text: string; own: boolean; limit: number }): Promise<Begun> =>
  withService(env, async (sql): Promise<Begun> => {
    await sql`select pg_advisory_xact_lock(hashtextextended(${`brain:${o.companyId}`}, 0))`
    const [u] = await sql<{ platform_questions: number; own_questions: number }[]>`select platform_questions, own_questions from brain_used_today(${o.companyId})`
    if ((q.own ? u!.own_questions : u!.platform_questions) >= q.limit) return { ok: false, why: 'limit' }
    const [busy] = await sql`
      select 1 from brain_usage where user_id = ${o.userId} and ended_at is null and started_at > now() - make_interval(mins => ${STALE_MINUTES}) limit 1`
    if (busy) return { ok: false, why: 'busy' }

    const [t] = q.threadId
      ? await sql<BrainThread[]>`
          update brain_threads set updated_at = now() where id = ${q.threadId} and user_id = ${o.userId} and company_id = ${o.companyId}
          returning ${threadCols(sql)}`
      : await sql<BrainThread[]>`
          insert into brain_threads (company_id, user_id, title) values (${o.companyId}, ${o.userId}, ${titleFrom(q.text)}) returning ${threadCols(sql)}`
    if (!t) return { ok: false, why: 'missing' }

    const before = await sql<{ role: 'user' | 'assistant'; text: string; did: { title: string; lines: string[]; status: string }[] | null }[]>`
      select m.role, m.text,
             (select jsonb_agg(jsonb_build_object('title', a.title, 'lines', a.lines, 'status', a.status) order by a.created_at)
                from brain_actions a where a.message_id = m.id) as did
        from brain_messages m where m.thread_id = ${t.id} and m.status = 'done' and m.text <> ''
       order by m.created_at desc, m.role limit ${REMEMBERED}`
    await sql`insert into brain_messages (thread_id, company_id, role, text, own_key) values (${t.id}, ${o.companyId}, 'user', ${q.text}, ${q.own})`
    // A hair later than the question, so the two always read in order.
    const [a] = await sql<{ id: string }[]>`
      insert into brain_messages (thread_id, company_id, role, status, own_key, created_at)
      values (${t.id}, ${o.companyId}, 'assistant', 'working', ${q.own}, now() + interval '1 millisecond') returning id`
    // On the platform's key an answer is counted at a usual price from the moment it is asked, and at
    // its real one when it ends: answers still being written, or cut off by a restart, are not free.
    await sql`insert into brain_usage (answer_id, company_id, user_id, own_key, cost_micros)
              values (${a!.id}, ${o.companyId}, ${o.userId}, ${q.own}, ${q.own ? 0 : HELD_MICROS})`
    return { ok: true, thread: t, answerId: a!.id, history: remembered(before.reverse(), q.text) }
  })

/** What the model is told of the conversation so far: whole messages, newest kept, always opening with the person. */
export function remembered(
  before: readonly { role: 'user' | 'assistant'; text: string; did?: { title: string; lines: string[]; status: string }[] | null }[],
  question: string,
): { role: 'user' | 'assistant'; text: string }[] {
  const words = (m: (typeof before)[number]): string => {
    const did = (m.did ?? []).map((a) => `${a.title} (${a.lines.join('; ')}): ${a.status === 'done' ? 'confirmed and done' : a.status === 'cancelled' ? 'cancelled by the person' : a.status === 'failed' ? 'did not work' : 'not confirmed'}`)
    return did.length ? `${m.text}\n\n[Prepared here: ${did.join(' | ')}]` : m.text
  }
  const out: { role: 'user' | 'assistant'; text: string }[] = []
  let room = REMEMBERED_CHARS
  for (const m of [...before].reverse()) {
    const text = words(m)
    room -= text.length
    if (room < 0) break
    out.unshift({ role: m.role, text })
  }
  while (out[0]?.role === 'assistant') out.shift()
  return [...out, { role: 'user', text: question }]
}

export interface Finished {
  text: string
  steps: string[]
  error: string | null
  provider: string
  model: string
  input: number
  output: number
  costMicros: number
}
export const finish = (env: Env, answerId: string, f: Finished): Promise<BrainMessage> =>
  withService(env, async (sql) => {
    // First, and whatever became of the chat: this is what the limits count.
    await sql`update brain_usage set ended_at = now(), cost_micros = ${f.costMicros} where answer_id = ${answerId}`
    const [m] = await sql<Omit<BrainMessage, 'actions'>[]>`
      update brain_messages set text = ${f.text}, steps = ${sql.json(f.steps)}, status = ${f.error ? 'failed' : 'done'}, error = ${f.error},
             provider = ${f.provider}, model = ${f.model}, input_tokens = ${f.input}, output_tokens = ${f.output}
       where id = ${answerId} returning id, role, text, steps, status, error, created_at`
    const actions = await sql<BrainAction[]>`select id, title, lines, status, result from brain_actions where message_id = ${answerId} order by created_at`
    const gone = { id: answerId, role: 'assistant' as const, text: f.text, steps: f.steps, status: f.error ? ('failed' as const) : ('done' as const), error: f.error, created_at: new Date().toISOString() }
    return { ...(m ?? gone), actions: [...actions] }
  })

import { Hono } from 'hono'
import { brainAction, brainAskRequest, brainGaps, brainState, brainThread, brainThreadDetail, type BrainEvent } from '@ipc/contracts'
import type { AppEnv } from '../../context'
import { attempt } from '../../lib/attempt'
import { issueToken, verifyToken } from '../../lib/auth-token'
import { withService } from '../../lib/db'
import { uuidParam } from '../../lib/params'
import { requireStudioWork, seesMoney } from '../../lib/scope'
import { requireAuth } from '../../middleware/auth'
import { fail } from '../../middleware/errors'
import { cancel, confirm } from './actions'
import { callerFor, type Caller } from './caller'
import { writeAnswer } from './chat'
import { findGaps } from './gaps'
import { begin, deleteThread, listThreads, readThread, type Owner } from './store'
import { chooseEngine, readSetup, stateFrom } from './setup'
import type { Context } from 'hono'

const owner = (c: Context<AppEnv>): Owner => ({ companyId: c.get('auth').companyId, userId: c.get('auth').userId })
/** As the person, on a fresh token of theirs: theirs could run out in the middle of a long answer. */
async function caller(c: Context<AppEnv>): Promise<Caller> {
  const claims = await verifyToken(c.env, (c.req.header('Authorization') ?? '').split(' ')[1] ?? '')
  if (!claims) fail(401, 'Your session has expired. Please sign in again.')
  return callerFor(c.env, await issueToken(c.env, claims.uid, claims.pwv), seesMoney(c))
}
/** Under Bun's 30 s idle limit, and Cloudflare's. */
const PING_MS = 10_000

export const chatRoutes = new Hono<AppEnv>()
  .use('*', requireAuth, requireStudioWork)

  .get('/state', async (c) => {
    const s = await attempt(c, 'brain.state', () => readSetup(c.env, c.get('auth').companyId))
    if (!s) fail(503, 'We could not check the brain just now.')
    return c.json(brainState.parse(stateFrom(s, c.get('auth'), !!c.env.ANTHROPIC_API_KEY)))
  })

  /** What needs attention, worked out by us. No AI, no question spent. */
  .get('/gaps', async (c) => {
    const g = await attempt(c, 'brain.gaps', async () => findGaps(await caller(c)))
    if (!g) fail(400, 'We could not check the studio just now.')
    return c.json(brainGaps.parse(g))
  })

  .get('/threads', async (c) => {
    const t = await attempt(c, 'brain.threads', () => listThreads(c.env, owner(c)))
    if (!t) fail(400, 'We could not load your chats.')
    return c.json(brainThread.array().parse(t))
  })

  .get('/threads/:id', async (c) => {
    const id = uuidParam(c)
    const t = await attempt(c, 'brain.thread', async () => (await readThread(c.env, owner(c), id)) ?? ('missing' as const))
    if (!t) fail(400, 'We could not load this chat.')
    if (t === 'missing') fail(404, 'That chat was not found.')
    return c.json(brainThreadDetail.parse(t))
  })

  .delete('/threads/:id', async (c) => {
    const id = uuidParam(c)
    const ok = await attempt(c, 'brain.thread_delete', () => deleteThread(c.env, owner(c), id))
    if (!ok) fail(400, 'We could not delete this chat.')
    if (ok === 'missing') fail(404, 'That chat was not found.')
    if (ok === 'busy') fail(409, 'This chat is still being answered. Delete it in a moment.')
    return c.body(null, 204)
  })

  /** A question. The answer comes back as events while it is written. */
  .post('/ask', async (c) => {
    const parsed = brainAskRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!parsed.success) fail(422, parsed.error.issues[0]?.message ?? 'Please check the question.')
    const auth = c.get('auth')
    const setup = await attempt(c, 'brain.setup', () => readSetup(c.env, auth.companyId))
    if (!setup) fail(503, 'The brain is not available just now.')
    const state = stateFrom(setup, auth, !!c.env.ANTHROPIC_API_KEY)
    if (state.blocked) fail(429, state.blocked)
    const chosen = await chooseEngine(c.env, setup)
    if ('error' in chosen) fail(503, chosen.error)

    const begun = await attempt(c, 'brain.ask', () =>
      begin(c.env, owner(c), { threadId: parsed.data.thread_id ?? null, text: parsed.data.text, own: chosen.own, limit: state.daily_limit }),
    )
    if (!begun) fail(400, 'We could not send that. Please try again.')
    if (!begun.ok) {
      if (begun.why === 'busy') fail(409, 'The brain is still answering your last question.')
      if (begun.why === 'missing') fail(404, 'That chat was not found.')
      fail(429, `Your studio has asked its ${state.daily_limit} questions for today.`)
    }
    const [studio] = (await attempt(c, 'brain.studio', () => withService(c.env, (sql) => sql<{ name: string }[]>`select name from companies where id = ${auth.companyId}`))) ?? []

    const as = await caller(c)
    const enc = new TextEncoder()
    let open = true
    let ping: ReturnType<typeof setInterval> | undefined
    const stream = new ReadableStream<Uint8Array>({
      start(ctl) {
        const emit = (e: BrainEvent) => {
          if (!open) return
          try {
            ctl.enqueue(enc.encode(`data: ${JSON.stringify(e)}\n\n`))
          } catch {
            open = false
          }
        }
        emit({ type: 'start', thread: begun.thread, message_id: begun.answerId })
        ping = setInterval(() => emit({ type: 'ping' }), PING_MS)
        void writeAnswer({
          env: c.env, auth, studio: studio?.name ?? 'the studio', caller: as, engine: chosen.engine, own: chosen.own,
          answerId: begun.answerId, history: begun.history, emit,
        })
          .catch((e: unknown) => console.error('[brain] could not store an answer', e))
          .finally(() => {
            clearInterval(ping)
            if (open) {
              open = false
              ctl.close()
            }
          })
      },
      cancel() {
        // They left. The answer is still written, and kept.
        open = false
        clearInterval(ping)
      },
    })
    return new Response(stream, {
      headers: { ...Object.fromEntries(c.res.headers), 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' },
    })
  })

  .post('/actions/:id/confirm', async (c) => {
    const id = uuidParam(c)
    const r = await attempt(c, 'brain.action_confirm', async () => confirm(c.env, owner(c), await caller(c), id))
    if (!r) fail(400, 'That did not work. Please try again.')
    if (!r.ok) fail(r.why === 'missing' ? 404 : 409, r.why === 'missing' ? 'That was not found.' : 'You already answered this one.')
    return c.json(brainAction.parse(r.action))
  })

  .post('/actions/:id/cancel', async (c) => {
    const id = uuidParam(c)
    const r = await attempt(c, 'brain.action_cancel', () => cancel(c.env, owner(c), id))
    if (!r) fail(400, 'That did not work. Please try again.')
    if (!r.ok) fail(r.why === 'missing' ? 404 : 409, r.why === 'missing' ? 'That was not found.' : 'You already answered this one.')
    return c.json(brainAction.parse(r.action))
  })

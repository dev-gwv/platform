import type { Context } from 'hono'
import type { AppEnv } from '../../context'
import { fail } from '../../middleware/errors'
import { withService } from '../../lib/db'
import { attempt } from '../../lib/attempt'
import { sha256Hex } from '../../lib/auth-token'
import { loadBatch, type BatchData } from './shared'
import { Together } from './together'

const batchReads = new Together<BatchData | null>()

/**
 * Who a student's request is from (0324): the session is a random token the
 * phone keeps and sends as `Authorization: Bearer <token>`; the server keeps
 * only its hash. On its own so every student route file can use it.
 */

/** The token a request carries, or null. */
export const bearerToken = (c: Context<AppEnv>): string | null =>
  /^Bearer\s+(\S{20,200})$/i.exec(c.req.header('Authorization') ?? '')?.[1] ?? null

/**
 * The signed-in student's member id. A token nobody holds is 401 ("sign in
 * again", and the phone forgets it); a database that could not answer is 503
 * ("try again") -- a hiccup on our side must never sign a student out.
 */
export async function studentMember(c: Context<AppEnv>): Promise<string> {
  const raw = bearerToken(c)
  if (!raw) fail(401, 'Please sign in with your phone number.')
  const hash = await sha256Hex(raw)
  const found = await attempt(c, 'success.session', () =>
    withService(c.env, async (sql) => ({
      id: (await sql<{ id: string | null }[]>`select st_session_member(${hash}) as id`)[0]?.id ?? null,
    })),
  )
  if (!found) fail(503, 'We could not check your sign-in just now. Try again in a moment.')
  if (!found.id) fail(401, 'Please sign in again with your phone number.')
  return found.id
}

/**
 * The student's own batch, loaded whole. Students asking in the same moment
 * share one read (`Together`); `loadBatch` freezes it, so none can change it
 * for another.
 */
export async function studentBatch(c: Context<AppEnv>, memberId: string): Promise<BatchData> {
  const data = await attempt(c, 'success.student_batch', async () => {
    const [row] = await withService(c.env, (sql) => sql<{ batch_id: string }[]>`select batch_id from st_members where id = ${memberId}`)
    if (!row) return { d: null }
    return {
      d: await batchReads.run(row.batch_id, () => withService(c.env, (sql) => loadBatch(sql, row.batch_id))),
    }
  })
  if (!data) fail(503, 'We could not load your batch just now. Try again in a moment.')
  if (!data.d) fail(404, 'We could not find your batch.')
  return data.d
}

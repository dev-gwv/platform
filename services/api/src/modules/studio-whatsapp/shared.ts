import type { Context } from 'hono'
import { randomBytes } from 'node:crypto'
import type { TransactionSql as Sql } from 'postgres'
import type { AppEnv } from '../../context'
import { fail } from '../../middleware/errors'
import { withUser } from '../../lib/db'
import { attempt } from '../../lib/attempt'
import { secretBoxReady } from '../../lib/secret-box'

/** Who may connect, change or disconnect the studio's WhatsApp number. */
export const MANAGERS = new Set(['super_admin', 'admin'])

/** An unguessable part of a webhook address. */
export const token = () => randomBytes(24).toString('base64url')

/** Which ways of connecting this studio's plan has: Wasender on every running plan (0347), Meta by the whatsapp_api switch. */
export async function plansWays(sql: Sql): Promise<{ wasender: boolean; meta: boolean }> {
  const [r] = await sql<{ wasender: boolean; meta: boolean }[]>`
    select company_can_wasender(get_current_company_id()) as wasender, company_can(get_current_company_id(), 'whatsapp_api') as meta`
  return { wasender: !!r?.wasender, meta: !!r?.meta }
}

/** The owner or an admin, of a studio whose plan has this way of connecting, on a server that can keep a secret. */
export async function guard(c: Context<AppEnv>, way: 'wasender' | 'meta') {
  if (!MANAGERS.has(c.get('auth').role)) fail(403, 'Only the owner or an admin can change this.')
  const can = await attempt(c, 'whatsapp.entitled', () => withUser(c.env, c.get('auth').userId, plansWays))
  if (!can) fail(400, 'We could not check your plan.')
  if (!can[way]) fail(403, way === 'meta' ? 'The official WhatsApp number comes with the higher plan. Use a WasenderAPI key instead.' : 'Your plan has ended. Renew it to use your own WhatsApp number.')
  if (!secretBoxReady(c.env)) fail(503, 'WhatsApp connections are not set up on this server yet (WHATSAPP_TOKEN_KEY).')
}

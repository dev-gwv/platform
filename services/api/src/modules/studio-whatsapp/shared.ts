import type { Context } from 'hono'
import { randomBytes } from 'node:crypto'
import type { AppEnv } from '../../context'
import { fail } from '../../middleware/errors'
import { withUser } from '../../lib/db'
import { attempt } from '../../lib/attempt'
import { secretBoxReady } from '../../lib/secret-box'

/** Who may connect, change or disconnect the studio's WhatsApp number. */
export const MANAGERS = new Set(['super_admin', 'admin'])

/** An unguessable part of a webhook address. */
export const token = () => randomBytes(24).toString('base64url')

async function entitled(c: Context<AppEnv>): Promise<boolean> {
  const rows = await withUser(c.env, c.get('auth').userId, (sql) => sql<{ ok: boolean }[]>`
    select company_can(get_current_company_id(), 'whatsapp_api') as ok`)
  return !!rows[0]?.ok
}

/** The owner or an admin, of a studio whose plan has it, on a server that can keep a secret. */
export async function guard(c: Context<AppEnv>) {
  if (!MANAGERS.has(c.get('auth').role)) fail(403, 'Only the owner or an admin can change this.')
  const ok = await attempt(c, 'whatsapp.entitled', () => entitled(c))
  if (ok === null) fail(400, 'We could not check your plan.')
  if (!ok) fail(403, 'Your own WhatsApp number comes with the higher plan.')
  if (!secretBoxReady(c.env)) fail(503, 'WhatsApp connections are not set up on this server yet (WHATSAPP_TOKEN_KEY).')
}

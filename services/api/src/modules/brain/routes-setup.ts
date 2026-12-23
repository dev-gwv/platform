import { Hono } from 'hono'
import {
  aiModelsRequest, aiModelsResponse, createApiKeyRequest, createdApiKey, saveStudioAiRequest, studioAiState, studioAiSwitchRequest, studioApiKey,
} from '@ipc/contracts'
import type { Context, Next } from 'hono'
import type { AppEnv } from '../../context'
import { attempt } from '../../lib/attempt'
import { audit } from '../../lib/audit'
import { withService } from '../../lib/db'
import { uuidParam } from '../../lib/params'
import { apiOrigin } from '../../lib/request-origin'
import { open, seal, secretBoxReady } from '../../lib/secret-box'
import { requireAuth } from '../../middleware/auth'
import { fail } from '../../middleware/errors'
import { listKeys, makeKey, MAX_KEYS, revokeKey } from './api-keys'
import { listModels, tryKey } from './models'
import { canSetUp, type StudioAiRow } from './setup'

async function setUpOnly(c: Context<AppEnv>, next: Next) {
  if (!canSetUp(c.get('auth'))) fail(403, 'Only the owner or an admin can set this up.')
  await next()
}

const readAi = (c: Context<AppEnv>) =>
  attempt(c, 'brain.studio_ai', () =>
    withService(c.env, async (sql) => {
      const [r] = await sql<StudioAiRow[]>`
        select provider, model, key_sealed, key_hint, is_on, last_error, updated_at from studio_ai where company_id = ${c.get('auth').companyId}`
      return { ai: r ?? null }
    }),
  )
async function answer(c: Context<AppEnv>) {
  const r = await readAi(c)
  if (!r) fail(400, 'We could not load your AI settings.')
  return c.json(studioAiState.parse({ ai: r.ai, can_store: secretBoxReady(c.env) }))
}

/** The key just typed, else the saved one when it is for the same provider. */
async function keyFor(c: Context<AppEnv>, provider: string, typed: string | undefined): Promise<string> {
  if (typed) return typed
  const saved = (await readAi(c))?.ai
  if (!saved || saved.provider !== provider) fail(422, 'Paste the key first.')
  const key = await open(c.env, saved.key_sealed).catch(() => null)
  if (!key) fail(422, 'The saved key could not be read. Paste it again.')
  return key
}

export const setupRoutes = new Hono<AppEnv>()
  .use('*', requireAuth, setUpOnly)

  .get('/ai', answer)

  .post('/ai/models', async (c) => {
    const p = aiModelsRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!p.success) fail(422, p.error.issues[0]?.message ?? 'Please check the key.')
    const r = await listModels(p.data.provider, await keyFor(c, p.data.provider, p.data.key))
    if (!r.ok) fail(422, r.error)
    return c.json(aiModelsResponse.parse(r))
  })

  .put('/ai', async (c) => {
    const p = saveStudioAiRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!p.success) fail(422, p.error.issues[0]?.message ?? 'Please check the key.')
    if (!secretBoxReady(c.env)) fail(503, 'Keys cannot be stored on the server yet. Please tell support.')
    const { provider, model } = p.data
    const key = await keyFor(c, provider, p.data.key)
    const works = await tryKey(provider, key, model)
    if (!works.ok) fail(422, works.error)
    const sealed = await seal(c.env, key)
    const auth = c.get('auth')
    const ok = await attempt(c, 'brain.studio_ai_save', () =>
      withService(c.env, async (sql) => {
        await sql`
          insert into studio_ai (company_id, provider, model, key_sealed, key_hint, updated_by)
          values (${auth.companyId}, ${provider}, ${model}, ${sealed}, ${key.slice(-4)}, ${auth.userId})
          on conflict (company_id) do update set provider = excluded.provider, model = excluded.model, key_sealed = excluded.key_sealed,
            key_hint = excluded.key_hint, is_on = true, last_error = null, last_error_at = null, updated_by = excluded.updated_by, updated_at = now()`
        return true
      }),
    )
    if (!ok) fail(400, 'We could not save the key.')
    await audit(c, { action: 'studio_ai.save', entityType: 'studio_ai', after: { provider, model } })
    return answer(c)
  })

  .patch('/ai', async (c) => {
    const p = studioAiSwitchRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!p.success) fail(422, 'Nothing to change.')
    await attempt(c, 'brain.studio_ai_switch', () =>
      withService(c.env, (sql) => sql`update studio_ai set is_on = ${p.data.is_on}, updated_at = now() where company_id = ${c.get('auth').companyId}`))
    await audit(c, { action: 'studio_ai.switch', entityType: 'studio_ai', after: { is_on: p.data.is_on } })
    return answer(c)
  })

  .delete('/ai', async (c) => {
    const ok = await attempt(c, 'brain.studio_ai_delete', () => withService(c.env, (sql) => sql`delete from studio_ai where company_id = ${c.get('auth').companyId}`))
    if (!ok) fail(400, 'We could not remove the key.')
    await audit(c, { action: 'studio_ai.remove', entityType: 'studio_ai' })
    return answer(c)
  })

  .get('/api-keys', async (c) => {
    const rows = await attempt(c, 'brain.api_keys', () => listKeys(c.env, c.get('auth').companyId))
    if (!rows) fail(400, 'We could not load the keys.')
    return c.json(studioApiKey.array().parse(rows))
  })

  .post('/api-keys', async (c) => {
    const p = createApiKeyRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!p.success) fail(422, p.error.issues[0]?.message ?? 'Give it a name.')
    const made = await attempt(c, 'brain.api_key_make', () => makeKey(c.env, c.get('auth'), p.data))
    if (!made) fail(400, 'We could not make the key.')
    if (made === 'full') fail(409, `A studio can have ${MAX_KEYS} keys. Remove one you no longer use.`)
    await audit(c, { action: 'api_key.create', entityType: 'studio_api_key', entityId: made.row.id, after: { name: made.row.name, can_act: made.row.can_act } })
    const at = apiOrigin(c)
    return c.json(createdApiKey.parse({ ...made, mcp_url: `${at}/mcp`, private_url: `${at}/mcp/k/${made.key}`, openapi_url: `${at}/v1/openapi.json` }), 201)
  })

  .delete('/api-keys/:id', async (c) => {
    const id = uuidParam(c)
    const ok = await attempt(c, 'brain.api_key_revoke', async () => ((await revokeKey(c.env, c.get('auth').companyId, id)) ? 'ok' : 'missing'))
    if (!ok) fail(400, 'We could not remove the key.')
    if (ok === 'missing') fail(404, 'That key was not found.')
    await audit(c, { action: 'api_key.revoke', entityType: 'studio_api_key', entityId: id })
    return c.body(null, 204)
  })

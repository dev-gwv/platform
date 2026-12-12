import { Hono } from 'hono'
import { afterCallRequest, afterCallResponse } from '@ipc/contracts'
import type { AppEnv } from '../../context'
import { fail } from '../../middleware/errors'
import { uuidParam } from '../../lib/params'
import { withUser } from '../../lib/db'
import { attempt } from '../../lib/attempt'
import { audit } from '../../lib/audit'
import { NO_MONEY, seesMoney } from '../../lib/scope'
import { edit } from './shared'
import { claimRule } from './rules'
import { applyAfterCall } from './after-call'

/** Roles that work the whole studio's leads; anyone else works their own (as /crm/queue and the strip). */
const SEES_ALL_LEADS = new Set(['super_admin', 'admin', 'manager', 'platform_admin'])

export const crmAfterCallRoutes = new Hono<AppEnv>()
  // After a call, one sheet (CRM step 2): the call, its note, the labels, the
  // stage move / Lost / Book it, the advance and the next step, together.
  .post('/leads/:id/after-call', edit, async (c) => {
    const parsed = afterCallRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!parsed.success) fail(422, parsed.error.issues[0]?.message ?? 'Please check what happened on the call.')
    const v = parsed.data
    const leadId = uuidParam(c)
    const auth = c.get('auth')
    const money = seesMoney(c)
    if (v.advance && v.advance > 0 && !money) fail(403, NO_MONEY)
    const mine = !(auth.isOwner || SEES_ALL_LEADS.has(auth.role))
    const result = await attempt(
      c,
      'crm.after_call',
      () => withUser(c.env, auth.userId, (sql) => applyAfterCall(sql, leadId, auth.userId, v, { mine, money })),
      { onCode: claimRule },
    )
    if (result === 'missing') fail(404, 'That lead was not found.')
    if (result === 'not_yours') fail(403, 'This lead is given to someone else.')
    if (result === 'booked_already') fail(409, 'This lead is already booked.')
    if (result === 'no_phone') fail(422, 'Add a phone number to this lead before booking it.')
    if (result && 'rule' in result) fail(422, result.rule.startsWith('lost_reason') ? 'Pick why it was lost.' : result.rule)
    if (!result) fail(400, 'We could not save this call.')
    if (!result.replay) {
      await audit(c, {
        action: 'lead.after_call',
        entityType: 'crm_lead',
        entityId: leadId,
        after: { outcome: v.outcome, project_id: result.project_id, advance: v.advance ?? null, next_at: v.next_at ?? null },
      })
    }
    return c.json(afterCallResponse.parse(result), result.replay ? 200 : 201)
  })

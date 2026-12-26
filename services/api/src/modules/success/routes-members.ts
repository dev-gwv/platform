import { Hono } from 'hono'
import { cleanName, pasteRoster, phoneNorm, rosterSentence } from '@ipc/domain'
import { stImportRequest, stImportResult, stMember, stMemberPatch, stMemberRequest, type StMember } from '@ipc/contracts'
import type { AppEnv } from '../../context'
import { requireAction } from '../../middleware/permissions'
import { fail } from '../../middleware/errors'
import { uuidParam } from '../../lib/params'
import { withService, withUser } from '../../lib/db'
import { attempt } from '../../lib/attempt'
import { describeError, log } from '../../lib/log'
import { loadBatch, memberOut, scoreBatch, type BatchData, type MemberRow } from './shared'
import { certificateBrief } from './graduation'
import { applyRoster } from './sync'
import { relinkUnmatched } from './attendance'
import { afterChange } from './certificates'

const edit = requireAction('success_tracker', 'edit')
const BAD_PHONE = 'Enter a 10-digit Indian mobile number.'

/** A removed student as the Removed list shows them: who they are, and the certificate they still hold. */
export function removedOut(d: Pick<BatchData, 'certificates'>, m: MemberRow): StMember {
  const cert = d.certificates.find((c) => c.member_id === m.id) ?? null
  return {
    counting: false,
    id: m.id,
    name: m.name,
    phone: m.phone_norm,
    email: m.email,
    source: m.source,
    paid: m.paid,
    linked_at: m.linked_at,
    last_seen_at: m.last_seen_at,
    points: 0,
    success_pct: 0,
    attended: 0,
    stayed: 0,
    at_risk: false,
    rank: 0,
    past: 0,
    work_done: 0,
    work_needed: 0,
    stage: cert ? (cert.revoked_at ? 'taken_back' : 'graduated') : 'on_way',
    waits_for: null,
    certificate: cert ? certificateBrief(cert) : null,
    removed_at: m.archived_at,
    no_reminders_at: m.no_reminders_at ?? null,
    no_reminders_by: m.no_reminders_by ?? null,
  }
}

/**
 * A batch's students (0324, 0344): the list with their scores (and, when
 * asked, the removed ones), add one, change one, bring one back, paste many.
 * A removed student stays removed until an admin brings them back; paid
 * switched off by hand stays off.
 */
export const membersRoutes = new Hono<AppEnv>()
  .get('/batches/:id/members', async (c) => {
    const id = uuidParam(c)
    const auth = c.get('auth')
    const removed = c.req.query('removed') === '1'
    const data = await attempt(c, 'success.members', () => withUser(c.env, auth.userId, (sql) => loadBatch(sql, id, { removed })))
    if (!data) fail(404, 'We could not find that batch.')
    const here = scoreBatch(data, Date.now()).map(memberOut)
    const gone = data.members.filter((m) => m.archived_at).map((m) => removedOut(data, m))
    return c.json(stMember.array().parse([...here, ...gone]))
  })

  .post('/batches/:id/members', edit, async (c) => {
    const batchId = uuidParam(c)
    const body = stMemberRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) fail(422, 'Enter the student’s name and mobile number.')
    const phone = phoneNorm(body.data.phone)
    if (!phone) fail(422, BAD_PHONE)
    const name = cleanName(body.data.name)
    if (!name) fail(422, 'Enter the student’s name and mobile number.')
    const auth = c.get('auth')
    const out = await attempt(
      c,
      'success.member_create',
      () =>
        withUser(c.env, auth.userId, async (sql) => {
          const [b] = await sql`select 1 from st_batches where id = ${batchId} and company_id = ${auth.companyId}`
          if (!b) return 'missing' as const
          const [old] = await sql<{ archived_at: string | null }[]>`
            select archived_at from st_members where batch_id = ${batchId} and phone_norm = ${phone}`
          if (old) return old.archived_at ? ('removed' as const) : ('taken' as const)
          const [row] = await sql<{ id: string }[]>`
            insert into st_members (company_id, batch_id, name, phone_norm, email, source, paid)
            values (${auth.companyId}, ${batchId}, ${name}, ${phone}, ${body.data.email}, 'manual', ${body.data.paid})
            returning id`
          // Zoom may have seen them at a mission before they were on the list.
          await relinkUnmatched(sql, batchId, 'all')
          return row ? { id: row.id } : null
        }),
      { onCode: (code) => (code === '23505' ? ('taken' as const) : undefined) },
    )
    if (out === 'missing') fail(404, 'We could not find that batch.')
    if (out === 'removed') fail(409, 'This number was removed from the batch. Bring them back from Removed.')
    if (out === 'taken') fail(409, 'That number is already in this batch.')
    if (!out) fail(400, 'We could not add the student.')
    await afterChange(c.env, batchId)
    return c.json({ id: out.id }, 201)
  })

  .patch('/members/:id', edit, async (c) => {
    const id = uuidParam(c)
    const body = stMemberPatch.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) fail(422, 'Check the student’s details.')
    const d = body.data
    const phone = d.phone === undefined ? undefined : phoneNorm(d.phone)
    if (phone === null) fail(422, BAD_PHONE)
    const name = d.name === undefined ? undefined : cleanName(d.name)
    if (name === '') fail(422, 'Check the student’s details.')
    // Left out = left alone: marking someone paid used to wipe their email.
    const emailSent = d.email !== undefined
    const auth = c.get('auth')
    const out = await attempt(
      c,
      'success.member_update',
      () =>
        withUser(c.env, auth.userId, async (sql) => {
          const [old] = await sql<{ batch_id: string; phone_norm: string | null; archived_at: string | null }[]>`
            select batch_id, phone_norm, archived_at from st_members where id = ${id} and company_id = ${auth.companyId} for update`
          if (!old) return 'missing' as const
          await sql`
            update st_members set
              name = coalesce(${name ?? null}, name),
              phone_norm = coalesce(${phone ?? null}, phone_norm),
              email = case when ${emailSent} then ${d.email ?? null} else email end,
              paid = coalesce(${d.paid ?? null}, paid),
              -- Switched off by hand, paid stays off whatever the list says; marking paid again clears that.
              paid_off_at = case when ${d.paid === undefined} then paid_off_at
                                 when ${d.paid === true} then null
                                 when paid then now() else paid_off_at end,
              archived_at = case when ${d.archived === undefined} then archived_at
                                 when ${d.archived === true} then coalesce(archived_at, now()) else null end
             where id = ${id}`
          // 0349: "No WhatsApp reminders" is about the number, not this row: it is set
          // or lifted on every row of the studio that carries it (another batch, a
          // removed row), as a student's own STOP is. A student's own STOP keeps its
          // name and day when the switch is only set again; lifting clears both.
          if (d.no_reminders !== undefined) {
            const number = phone ?? old.phone_norm
            await sql`
              update st_members set
                no_reminders_at = case when ${d.no_reminders} then coalesce(no_reminders_at, now()) end,
                no_reminders_by = case when ${d.no_reminders} then coalesce(no_reminders_by, 'admin') end
               where company_id = ${auth.companyId} and (id = ${id} or (${number}::text is not null and phone_norm = ${number}))`
          }
          const back = d.archived === false && !!old.archived_at
          if (back || name !== undefined || phone !== undefined || emailSent) await relinkUnmatched(sql, old.batch_id, 'all')
          return {
            batch_id: old.batch_id,
            // A changed number or a removal ends their sign-ins: the old phone must not stay in.
            end_sessions: (phone !== undefined && phone !== old.phone_norm) || (d.archived === true && !old.archived_at),
          }
        }),
      { onCode: (code) => (code === '23505' ? ('taken' as const) : undefined) },
    )
    if (out === 'taken') fail(409, 'That number is already in this batch.')
    if (!out) fail(400, 'We could not save the student.')
    if (out === 'missing') fail(404, 'We could not find that student.')
    if (out.end_sessions) {
      // Sign-ins are the server's alone (no studio login may touch them), so this runs as the service.
      await withService(c.env, (sql) => sql`update st_sessions set revoked_at = now() where member_id = ${id} and revoked_at is null`).catch(
        (e: unknown) => log.error({ err: describeError(e), member: id }, 'success: a student’s sign-ins could not be ended'),
      )
    }
    await afterChange(c.env, out.batch_id)
    return c.json({ ok: true })
  })

  // A pasted list or a CSV: name, phone, email on each line, with or without a header.
  .post('/batches/:id/members/import', edit, async (c) => {
    const batchId = uuidParam(c)
    const body = stImportRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) fail(422, 'Paste the list of students.')
    const roster = pasteRoster(body.data.text)
    if (!roster.students.length) fail(422, 'No mobile numbers found. Put one student on each line: name, phone, email.')
    if (roster.students.length > 2000) fail(422, 'At most 2,000 students at a time.')
    const auth = c.get('auth')
    const out = await attempt(c, 'success.members_import', () =>
      withUser(c.env, auth.userId, async (sql) => {
        const [b] = await sql<{ id: string; company_id: string }[]>`
          select id, company_id from st_batches where id = ${batchId} and company_id = ${auth.companyId}`
        if (!b) return 'missing' as const
        const r = await applyRoster(sql, b, roster.students, 'csv')
        await relinkUnmatched(sql, batchId, 'all')
        return r
      }),
    )
    if (out === 'missing') fail(404, 'We could not find that batch.')
    if (!out) fail(400, 'We could not add those students.')
    await afterChange(c.env, batchId)
    return c.json({
      ...stImportResult.parse({ added: out.added, updated: out.updated, skipped: roster.skipped, removed: out.removed }),
      unpaid_kept: out.unpaid_kept,
      // The whole result in one sentence, for the screen to show as it is.
      message: rosterSentence({ total: roster.students.length, skipped: roster.skipped, ...out }),
    })
  })

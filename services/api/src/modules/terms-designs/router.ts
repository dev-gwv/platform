import { Hono, type Context } from 'hono'
import {
  publicTermsDesign,
  termsDesign,
  termsDesignPatch,
  termsDesignRequest,
  termsSend,
  termsSendEmailRequest,
  termsSendEmailResponse,
  termsSendRequest,
  termsSignRequest,
  termsSignerRequest,
  termsTranslateRequest,
  termsTranslateResponse,
  type TermsDesignDoc,
} from '@ipc/contracts'
import type { AppEnv } from '../../context'
import { requireAuth } from '../../middleware/auth'
import { requireAction } from '../../middleware/permissions'
import { fail } from '../../middleware/errors'
import { requireStudioWork } from '../../lib/scope'
import { attempt } from '../../lib/attempt'
import { audit } from '../../lib/audit'
import { newRawToken, verifyToken } from '../../lib/auth-token'
import { resolveClientIp } from '../../lib/client-ip'
import { withService, withUser } from '../../lib/db'
import { sendClientDocEmail } from '../../lib/email'
import { claimStudioEmail } from '../../lib/email-cap'
import { uuidParam } from '../../lib/params'
import { currentStudioBrand } from '../../lib/studio-brand'
import { writeWithAi } from '../../lib/ai-write'
import { readTranslation, translateMessages } from './translate'

const view = requireAction('projects', 'view')
const edit = requireAction('projects', 'edit')
const GONE = 'These terms are not here any more.'
const SEND_COLS = `s.id, s.design_id, s.project_id, (select p.name from projects p where p.id = s.project_id) as project_name,
  s.copy_of, s.number, s.title, s.token, s.client_name, s.client_phone, s.client_email, s.created_at, s.expires_at,
  s.emailed_at, s.email_error, s.views, s.last_viewed_at, s.signed_at, s.signed_name, s.signed_here, s.stopped_at,
  s.doc->>'lang' as lang, s.doc->'studio'->>'name' as studio, (s.doc->>'sign')::boolean as sign, s.doc->>'event' as event,
  (s.doc->>'total')::float8 as total`
const LIVE = 14
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)
type Sql = Parameters<Parameters<typeof withService>[1]>[0]

interface NewCopy {
  design_id: string | null
  project_id: string | null
  copy_of: string | null
  title: string
  doc: TermsDesignDoc
  who: { client_name: string; client_phone: string | null; client_email: string | null }
}
/** One client's frozen copy, with the studio's next number (one studio at a time, so no two share one). */
async function makeCopy(sql: Sql, companyId: string, userId: string, n: NewCopy) {
  await sql`select pg_advisory_xact_lock(hashtext(${`terms_send:${companyId}`}))`
  const [row] = await sql<{ id: string }[]>`
    insert into terms_design_sends (company_id, design_id, project_id, copy_of, number, token, title, doc, client_name, client_phone, client_email, created_by)
    select ${companyId}, ${n.design_id}, ${n.project_id}, ${n.copy_of}, coalesce(max(number), 0) + 1, ${newRawToken()}, ${n.title},
           ${sql.json(n.doc as never)}::jsonb, ${n.who.client_name}, ${n.who.client_phone}, ${n.who.client_email}, ${userId}
      from terms_design_sends where company_id = ${companyId}
    returning id`
  return readSend(sql, companyId, row!.id)
}
async function readSend(sql: Sql, companyId: string, id: string) {
  const [row] = await sql`select ${sql.unsafe(SEND_COLS)} from terms_design_sends s where s.id = ${id} and s.company_id = ${companyId}`
  return row ?? null
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const linkOf = (env: AppEnv['Bindings'], token: string) => `${env.APP_URL || 'https://studioautopilot.in'}/t/${token}`

type Sent = { id: string; token: string; client_name: string; doc: TermsDesignDoc }

/** Email one client their link. Only ever because somebody pressed Email. */
async function emailLink(c: Context<AppEnv>, s: Sent, to: string, message: string | null) {
  await claimStudioEmail(c)
  const brand = await currentStudioBrand(c)
  const studio = s.doc.studio.name || brand?.name || 'Your studio'
  const hi = s.doc.lang === 'hi'
  const intro = message
    ? esc(message).replace(/\n/g, '<br>')
    : hi
      ? `नमस्ते ${esc(s.client_name)},<br><br>${esc(studio)} ने आपके साथ नियम, शर्तें और पेमेंट प्लान साझा किया है। कृपया लिंक खोलकर पढ़ें${s.doc.sign ? ' और आख़िर में साइन करें' : ''}।`
      : `Hi ${esc(s.client_name)},<br><br>${esc(studio)} has shared the terms and payment plan with you. Please open the link and read them${s.doc.sign ? ', then sign at the end of the page' : ''}.`
  const subject = hi ? `${studio}: नियम, शर्तें और पेमेंट प्लान` : `Terms and payment plan from ${studio}`
  const r = await sendClientDocEmail(c.env, to, subject, linkOf(c.env, s.token), intro, brand, c.get('auth').companyId)
  const sent = r.status === 'sent'
  await attempt(c, 'terms_designs.emailed', () =>
    withService(c.env, (sql) => sql`
      update terms_design_sends set emailed_at = case when ${sent} then now() else emailed_at end, client_email = ${to},
             email_error = ${sent ? null : (r.error ?? 'Email is not switched on.')}
       where id = ${s.id} and company_id = ${c.get('auth').companyId}`),
  )
  return r
}

/**
 * The Terms Designer (0354): a studio's terms and payment plan on its own
 * letterhead. The documents are read and written as the signed-in person;
 * what went to clients is the server's alone, always by company_id.
 */
export const termsDesignsRouter = new Hono<AppEnv>()
  .use('*', requireAuth)
  .use('*', requireStudioWork)

  .get('/', view, async (c) => {
    const auth = c.get('auth')
    const rows = await attempt(c, 'terms_designs.list', async () => {
      const mine = await withUser(c.env, auth.userId, (sql) => sql<{ id: string }[]>`
        select id, title, doc, updated_at from terms_designs where company_id = ${auth.companyId} order by updated_at desc limit 200`)
      const counts = await withService(c.env, (sql) => sql<{ design_id: string; sent: number; signed: number }[]>`
        select design_id, count(*)::int as sent, count(signed_at)::int as signed from terms_design_sends
         where company_id = ${auth.companyId} and design_id is not null group by 1`)
      const by = new Map(counts.map((r) => [r.design_id, r]))
      return mine.map((d) => ({ ...d, sent: by.get(d.id)?.sent ?? 0, signed: by.get(d.id)?.signed ?? 0 }))
    })
    if (!rows) fail(400, 'We could not load your terms.')
    return c.json(termsDesign.array().parse(rows))
  })

  /** English to हिन्दी, or back: the studio reads it before anybody is sent it. */
  .post('/translate', edit, async (c) => {
    const body = termsTranslateRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) fail(422, body.error.issues[0]?.message ?? 'Nothing to translate.')
    const { texts, to } = body.data
    const reply = await writeWithAi(c, { kind: 'terms-translate', messages: translateMessages(texts, to), maxTokens: 4000, temperature: 0.2, cost: 3000 })
    const out = readTranslation(reply, texts.length)
    if (!out) fail(502, 'The translation did not come back whole. Please try again.')
    return c.json(termsTranslateResponse.parse({ texts: out }))
  })

  .get('/sends', view, async (c) => {
    const design = c.req.query('design') || null
    const project = c.req.query('project') || null
    if ((design && !isUuid(design)) || (project && !isUuid(project))) fail(422, 'Invalid id.')
    const rows = await attempt(c, 'terms_designs.sends', () =>
      withService(c.env, (sql) => sql`
        select ${sql.unsafe(SEND_COLS)} from terms_design_sends s
         where s.company_id = ${c.get('auth').companyId}
           and (${design}::uuid is null or s.design_id = ${design}::uuid)
           and (${project}::uuid is null or s.project_id = ${project}::uuid)
         order by s.created_at desc limit 300`),
    )
    if (!rows) fail(400, 'We could not load what was sent.')
    return c.json(termsSend.array().parse(rows))
  })

  /** "Send again": the same link, open for another two weeks. Signed or stopped ones are left alone. */
  .post('/sends/:id/renew', edit, async (c) => {
    const id = uuidParam(c)
    const companyId = c.get('auth').companyId
    const row = await attempt(c, 'terms_designs.renew', () =>
      withService(c.env, async (sql) => {
        await sql`update terms_design_sends set expires_at = greatest(expires_at, now() + make_interval(days => ${LIVE}))
                   where id = ${id} and company_id = ${companyId} and signed_at is null and stopped_at is null`
        return (await readSend(sql, companyId, id)) ?? ('missing' as const)
      }),
    )
    if (!row) fail(400, 'We could not open the link again.')
    if (row === 'missing') fail(404, GONE)
    return c.json(termsSend.parse(row))
  })

  .post('/sends/:id/email', edit, async (c) => {
    const id = uuidParam(c)
    const body = termsSendEmailRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) fail(422, 'Please check the email address.')
    const row = await attempt(c, 'terms_designs.send_one', async () =>
      (await withService(c.env, (sql) => sql<Sent[]>`
        select id, token, client_name, doc from terms_design_sends
         where id = ${id} and company_id = ${c.get('auth').companyId} and stopped_at is null`))[0] ?? ('missing' as const))
    if (!row) fail(400, 'We could not send it.')
    if (row === 'missing') fail(404, GONE)
    const r = await emailLink(c, row, body.data.to, body.data.message || null)
    return c.json(termsSendEmailResponse.parse({ email_status: r.status, email_error: r.error ?? null }))
  })

  /** One more person signs the same words: a copy of the copy, whatever the document says now. */
  .post('/sends/:id/signer', edit, async (c) => {
    const id = uuidParam(c)
    const body = termsSignerRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) fail(422, 'Write the name of the person who will sign, and check the email address.')
    const auth = c.get('auth')
    const row = await attempt(c, 'terms_designs.signer', () =>
      withService(c.env, async (sql) => {
        const [o] = await sql<(Omit<NewCopy, 'who'> & { id: string })[]>`
          select id, design_id, project_id, copy_of, title, doc from terms_design_sends
           where id = ${id} and company_id = ${auth.companyId} and stopped_at is null`
        if (!o) return 'missing' as const
        return makeCopy(sql, auth.companyId, auth.userId, { ...o, copy_of: o.copy_of ?? o.id, who: body.data })
      }),
    )
    if (!row) fail(400, 'We could not make the copy.')
    if (row === 'missing') fail(404, GONE)
    await audit(c, { action: 'terms_design.signer', entityType: 'terms_design_send', entityId: id })
    return c.json(termsSend.parse(row), 201)
  })

  /** The client signs on the studio's own phone or tablet. */
  .post('/sends/:id/sign-here', edit, async (c) => {
    const id = uuidParam(c)
    const body = termsSignRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) fail(422, 'Please write the name and sign in the box.')
    const companyId = c.get('auth').companyId
    const ip = resolveClientIp(c.req.raw.headers, c.env.CLIENT_IP_HEADER)
    const rows = await attempt(c, 'terms_designs.sign_here', () =>
      withService(c.env, async (sql) => {
        // In front of the studio, so an old link's date does not stand in the way.
        await sql`update terms_design_sends set expires_at = greatest(expires_at, now() + interval '1 day')
                   where id = ${id} and company_id = ${companyId} and signed_at is null and stopped_at is null`
        return sql<{ ok: boolean }[]>`
          select terms_design_sign(s.token, ${body.data.name}, ${body.data.signature}, ${body.data.lang}, ${ip === 'unknown' ? null : ip}, ${c.req.header('User-Agent') ?? null}, true) as ok
            from terms_design_sends s where s.id = ${id} and s.company_id = ${companyId}`
      }),
    )
    if (!rows) fail(400, 'We could not record the signature. Please try again.')
    if (!rows[0]?.ok) fail(409, 'These terms are already signed, or the link has stopped.')
    await audit(c, { action: 'terms_design.sign_here', entityType: 'terms_design_send', entityId: id })
    return c.json({ ok: true })
  })

  /** The link stops at once. A signed copy is kept, and still opens for the client who signed it. */
  .post('/sends/:id/stop', edit, async (c) => {
    const id = uuidParam(c)
    const rows = await attempt(c, 'terms_designs.stop', () =>
      withService(c.env, (sql) => sql`
        update terms_design_sends set stopped_at = coalesce(stopped_at, now())
         where id = ${id} and company_id = ${c.get('auth').companyId} and signed_at is null returning id`),
    )
    if (!rows) fail(400, 'We could not stop the link.')
    if (!rows.length) fail(409, 'This one is signed already, so it stays.')
    await audit(c, { action: 'terms_design.stop', entityType: 'terms_design_send', entityId: id })
    return c.json({ ok: true })
  })

  .get('/:id', view, async (c) => {
    const id = uuidParam(c)
    const rows = await attempt(c, 'terms_designs.get', () =>
      withUser(c.env, c.get('auth').userId, (sql) => sql`select id, title, doc, updated_at from terms_designs where id = ${id} and company_id = ${c.get('auth').companyId}`),
    )
    if (!rows) fail(400, 'We could not open these terms.')
    if (!rows[0]) fail(404, GONE)
    return c.json(termsDesign.parse(rows[0]))
  })

  .post('/', edit, async (c) => {
    const body = termsDesignRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) fail(422, body.error.issues[0]?.message ?? 'Please check the terms.')
    const rows = await attempt(c, 'terms_designs.create', () =>
      withUser(c.env, c.get('auth').userId, (sql) => sql`
        insert into terms_designs (title, doc) values (${body.data.title}, ${sql.json(body.data.doc as never)}::jsonb) returning id, title, doc, updated_at`),
    )
    if (!rows?.[0]) fail(400, 'We could not save the terms.')
    return c.json(termsDesign.parse(rows[0]), 201)
  })

  .patch('/:id', edit, async (c) => {
    const id = uuidParam(c)
    const body = termsDesignPatch.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) fail(422, body.error.issues[0]?.message ?? 'Please check the terms.')
    const d = body.data
    const rows = await attempt(c, 'terms_designs.save', () =>
      withUser(c.env, c.get('auth').userId, (sql) => sql`
        update terms_designs set title = coalesce(${d.title ?? null}, title),
               doc = case when ${!!d.doc} then ${sql.json((d.doc ?? {}) as never)}::jsonb else doc end, updated_at = now()
         where id = ${id} and company_id = ${c.get('auth').companyId} returning id, title, doc, updated_at`),
    )
    if (!rows) fail(400, 'We could not save the terms.')
    if (!rows[0]) fail(404, GONE)
    return c.json(termsDesign.parse(rows[0]))
  })

  .delete('/:id', edit, async (c) => {
    const id = uuidParam(c)
    const rows = await attempt(c, 'terms_designs.delete', () =>
      withUser(c.env, c.get('auth').userId, (sql) => sql`delete from terms_designs where id = ${id} and company_id = ${c.get('auth').companyId} returning id`),
    )
    if (!rows) fail(400, 'We could not delete the terms.')
    if (!rows.length) fail(404, GONE)
    await audit(c, { action: 'terms_design.delete', entityType: 'terms_design', entityId: id })
    return c.json({ ok: true })
  })

  /** One client's own copy, frozen as it stands now, with a link of its own. */
  .post('/:id/send', edit, async (c) => {
    const id = uuidParam(c)
    const body = termsSendRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) fail(422, 'Write the client’s name, and check the email address.')
    const d = body.data
    const auth = c.get('auth')
    const row = await attempt(c, 'terms_designs.send', async () => {
      const t = await withUser(c.env, auth.userId, async (sql) => {
        const [doc] = await sql<{ title: string; doc: TermsDesignDoc }[]>`
          select title, doc from terms_designs where id = ${id} and company_id = ${auth.companyId}`
        if (!doc) return null
        // The caller's own sight of the project, and this studio's only.
        if (d.project_id && !(await sql`select 1 from projects where id = ${d.project_id} and company_id = ${auth.companyId}`).length) return null
        return doc
      })
      if (!t) return 'missing' as const
      const doc: TermsDesignDoc = {
        ...t.doc,
        ...(d.event !== undefined ? { event: d.event } : {}),
        ...(d.total !== undefined ? { total: d.total } : {}),
      }
      return withService(c.env, async (sql) => {
        const made = await makeCopy(sql, auth.companyId, auth.userId, { design_id: id, project_id: d.project_id ?? null, copy_of: null, title: t.title, doc, who: d })
        if (d.replaces)
          await sql`
            update terms_design_sends s set stopped_at = now()
              from terms_design_sends o
             where o.id = ${d.replaces} and o.company_id = ${auth.companyId} and s.company_id = o.company_id
               and coalesce(s.copy_of, s.id) = coalesce(o.copy_of, o.id)
               and s.signed_at is null and s.stopped_at is null`
        return made
      })
    })
    if (!row) fail(400, 'We could not make the link.')
    if (row === 'missing') fail(404, GONE)
    await audit(c, { action: 'terms_design.send', entityType: 'terms_design', entityId: id })
    return c.json(termsSend.parse(row), 201)
  })

const goodToken = (t: string) => /^[0-9a-f-]{20,80}$/i.test(t)
const NO_LINK = 'This link is not available. Ask the studio for a new one.'

/** The client's page (/t/<token>): the terms as they were sent, and signing them once. */
export const publicTermsDesignsRouter = new Hono<AppEnv>()
  .get('/terms-designs/:token', async (c) => {
    const token = c.req.param('token')
    if (!goodToken(token)) fail(404, NO_LINK)
    const row = await attempt(c, 'terms_designs.public', async () =>
      (await withService(c.env, (sql) => sql<{ company_id: string; lapsed: boolean }[]>`
        select company_id, title, number, client_name, doc, created_at as sent_at, signed_at, signed_name, signature, signed_here, signed_hash,
               signed_at is null and expires_at <= now() as lapsed
          from terms_design_sends where token = ${token} and stopped_at is null`))[0] ?? ('missing' as const))
    if (!row) fail(400, 'This page did not load. Please try again.')
    if (row === 'missing') fail(404, NO_LINK)
    // Signed terms open for good; unsigned ones for two weeks from the last send.
    if (row.lapsed) fail(410, 'This link has run out. Ask the studio to send it again.')
    const out = publicTermsDesign.parse(row)
    try {
      const h = c.req.header('Authorization') ?? ''
      const uid = h.startsWith('Bearer ') ? ((await verifyToken(c.env, h.slice(7)))?.uid ?? null) : null
      await withService(c.env, async (sql) => {
        // The studio looking at its own link is not the client opening it; a refresh is not a visit.
        const own = uid ? (await sql`select 1 from users where user_id = ${uid} and company_id = ${row.company_id} limit 1`).length > 0 : false
        if (!own)
          await sql`update terms_design_sends set views = views + 1, last_viewed_at = now()
                     where token = ${token} and (last_viewed_at is null or last_viewed_at < now() - interval '10 minutes')`
      })
    } catch {
      // Counting an open must never break the page.
    }
    return c.json(out)
  })

  .post('/terms-designs/:token/sign', async (c) => {
    const token = c.req.param('token')
    if (!goodToken(token)) fail(404, NO_LINK)
    const body = termsSignRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) fail(422, 'Please write your name and sign in the box.')
    const ip = resolveClientIp(c.req.raw.headers, c.env.CLIENT_IP_HEADER)
    const rows = await attempt(c, 'terms_designs.sign', () =>
      withService(c.env, (sql) => sql<{ ok: boolean }[]>`
        select terms_design_sign(${token}, ${body.data.name}, ${body.data.signature}, ${body.data.lang}, ${ip === 'unknown' ? null : ip}, ${c.req.header('User-Agent') ?? null}) as ok`),
    )
    if (!rows) fail(400, 'We could not record your signature. Please try again.')
    if (!rows[0]?.ok) fail(409, 'These terms are already signed, or the link has stopped.')
    return c.json({ ok: true })
  })

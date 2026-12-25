import { Hono, type Context } from 'hono'
import { waNumber } from '@ipc/domain'
import {
  crewGapRequest,
  crewMessage,
  crewSendRequest,
  crewSendResponse,
  crewWhatsappSetup,
  studioWhatsappTemplate,
  z,
  type CrewField,
} from '@ipc/contracts'
import type { AppEnv } from '../../context'
import { requireAuth } from '../../middleware/auth'
import { requireAction } from '../../middleware/permissions'
import { fail } from '../../middleware/errors'
import { withService, withUser } from '../../lib/db'
import { attempt } from '../../lib/attempt'
import { audit } from '../../lib/audit'
import { studioWork, worksOn } from '../../lib/scope'
import { describeError, log } from '../../lib/log'
import { MANAGERS, plansWays } from './shared'

/**
 * Message the booked crew of a function on WhatsApp (0339), under
 * /whatsapp/crew. It goes from the studio's own number (0203) with one of its
 * approved templates -- or, on WasenderAPI (0346), in the studio's own words
 * with {{first_name}}, {{function}} ... in them -- filled in per person, and the sender keeps the pause the
 * studio set between one message and the next (15-20 s by default).
 */

interface Person {
  user_id: string
  name: string | null
  phone: string | null
  role: string | null
}
interface Shoot {
  id: string
  project_id: string
  name: string
  shoot_date: string | null
  start_at: string | null
  location: string | null
  map_link: string | null
  project_name: string
}

const dateWords = (iso: string | null) =>
  iso ? new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }) : ''
const timeWords = (iso: string | null) =>
  iso ? new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }) : ''

/** One {{n}} for one person. A blank goes as "-" (WhatsApp refuses an empty one). */
export function crewFieldValue(f: CrewField, p: Pick<Person, 'name' | 'role'>, s: Omit<Shoot, 'id' | 'project_id'>, studio: string): string {
  const v = (() => {
    switch (f.kind) {
      case 'first_name':
        return (p.name ?? '').trim().split(/\s+/)[0] ?? ''
      case 'name':
        return p.name ?? ''
      case 'function':
        return s.name
      case 'date':
        return dateWords(s.shoot_date ?? s.start_at)
      case 'time':
        return timeWords(s.start_at)
      case 'venue':
        return s.location ?? ''
      case 'map':
        return s.map_link ?? s.location ?? ''
      case 'project':
        return s.project_name
      case 'role':
        return p.role ?? ''
      case 'studio':
        return studio
      case 'text':
        return f.text ?? ''
    }
  })()
  const clean = v.replace(/[\r\n\t]+/g, ' ').replace(/ {4,}/g, '   ').trim()
  return clean ? clean.slice(0, 1000) : '-'
}

/**
 * The studio's connection, without its secrets. Read by the service: no
 * signed-in user may read company_whatsapp (0203). Read as the person, as
 * this did until 0346, it answered 403 to every studio.
 */
const connection = (c: Context<AppEnv>) =>
  withService(c.env, (sql) => sql<
    { display_phone: string | null; status: string; crew_gap_min_s: number; crew_gap_max_s: number; provider: 'meta' | 'wasender'; crew_text: string | null }[]
  >`select display_phone, status, crew_gap_min_s, crew_gap_max_s, provider, crew_text
      from company_whatsapp where company_id = ${c.get('auth').companyId}`)

const WORDS = new Set<string>(['first_name', 'name', 'function', 'date', 'time', 'venue', 'map', 'project', 'role', 'studio'])

/** The studio's own words for one person. A detail that is not known yet leaves nothing behind. */
export function crewText(text: string, p: Pick<Person, 'name' | 'role'>, s: Omit<Shoot, 'id' | 'project_id'>, studio: string): string {
  return text
    .replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (all, k: string) => {
      if (!WORDS.has(k)) return all
      const v = crewFieldValue({ kind: k as CrewField['kind'] }, p, s, studio)
      return v === '-' ? '' : v
    })
    .replace(/[ \t]+\n/g, '\n')
    .trim()
}

export const crewWhatsappRoutes = new Hono<AppEnv>()
  .use('*', requireAuth)

  .get('/setup', requireAction('projects', 'view'), async (c) => {
    const out = await attempt(c, 'whatsapp.crew_setup', () =>
      withUser(c.env, c.get('auth').userId, async (sql) => {
        const can = await plansWays(sql)
        const templates = await sql`
          select name, language, status, category, body, param_count from company_whatsapp_templates
           where company_id = get_current_company_id() and upper(status) = 'APPROVED'
           order by name, language`
        return { can, templates }
      }),
    )
    const conn = await attempt(c, 'whatsapp.crew_number', () => connection(c))
    if (!out || !conn) fail(400, 'We could not load your WhatsApp number.')
    const w = conn[0]
    return c.json(
      crewWhatsappSetup.parse({
        connected: w?.status === 'connected',
        entitled: w?.provider === 'meta' ? out.can.meta : out.can.wasender,
        display_phone: w?.display_phone ?? null,
        provider: w?.provider ?? 'meta',
        text: w?.crew_text ?? null,
        gap: { min: w?.crew_gap_min_s ?? 15, max: w?.crew_gap_max_s ?? 20 },
        templates: studioWhatsappTemplate.array().parse(out.templates),
      }),
    )
  })

  .put('/gap', async (c) => {
    if (!MANAGERS.has(c.get('auth').role)) fail(403, 'Only the owner or an admin can change this.')
    const parsed = crewGapRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!parsed.success) fail(422, parsed.error.issues[0]?.message ?? 'Pick a pause between 5 seconds and 10 minutes.')
    const g = parsed.data
    const rows = await attempt(c, 'whatsapp.crew_gap', () =>
      withService(c.env, (sql) => sql`
        update company_whatsapp set crew_gap_min_s = ${g.min}, crew_gap_max_s = ${g.max}
         where company_id = ${c.get('auth').companyId} returning company_id`),
    )
    if (!rows?.length) fail(409, 'Connect your WhatsApp number first.')
    await audit(c, { action: 'whatsapp.crew_gap', entityType: 'company', entityId: c.get('auth').companyId, after: g })
    return c.json({ ok: true })
  })

  .get('/', requireAction('projects', 'view'), async (c) => {
    const projectId = c.req.query('project_id') ?? ''
    if (!z.string().uuid().safeParse(projectId).success) fail(422, 'Invalid project id.')
    const rows = await attempt(c, 'whatsapp.crew_list', () =>
      withUser(c.env, c.get('auth').userId, (sql) => sql`
        select id, shoot_id, person_name, status, send_after, sent_at, error, template_name
          from crew_whatsapp_messages
         where project_id = ${projectId}::uuid
           -- A team member reads the log of projects they work on, not the studio's (audit, 22 Dec).
           and ${studioWork(c) ? sql`true` : worksOn(sql, c.get('auth').userId, sql`project_id`)}
         order by created_at desc, send_after desc
         limit 200`),
    )
    if (!rows) fail(400, 'We could not load the messages.')
    return c.json({ items: crewMessage.array().parse(rows) })
  })

  .post('/send', requireAction('projects', 'edit'), async (c) => {
    const parsed = crewSendRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!parsed.success) fail(422, 'Please check the message.')
    const d = parsed.data
    const auth = c.get('auth')
    const conn = await attempt(c, 'whatsapp.crew_number', () => connection(c))
    if (!conn) fail(400, 'We could not load your WhatsApp number.')
    if (!conn[0]) fail(422, 'Connect your WhatsApp number first.')
    const own = conn[0].provider === 'wasender'
    const out = await attempt(
      c,
      'whatsapp.crew_send',
      () =>
        withUser(c.env, auth.userId, async (sql) => {
          const [shoot] = await sql<Shoot[]>`
            select s.id, s.project_id, s.name, s.shoot_date::text as shoot_date, s.start_at::text as start_at,
                   s.location, s.map_link, p.name as project_name
              from shoots s join projects p on p.id = s.project_id
             where s.id = ${d.shoot_id} and s.company_id = get_current_company_id()`
          if (!shoot) return { missing: true as const }
          // The plan decides here as it does everywhere else (0347).
          if (!(await plansWays(sql))[own ? 'wasender' : 'meta']) return { noPlan: true as const }
          const [brand] = await sql<{ name: string }[]>`
            select coalesce(nullif(display_name, ''), name) as name from companies where id = get_current_company_id()`
          const people = await sql<Person[]>`
            select distinct on (u.user_id) u.user_id, u.name, u.phone, t.service_name as role
              from team_assignment_slots t join users u on u.user_id = t.user_id
             where t.shoot_id = ${d.shoot_id} and t.status = 'booked' and t.company_id = get_current_company_id()
             order by u.user_id, t.start_at`
          const wanted = d.user_ids ? new Set(d.user_ids) : null
          const skipped: { name: string; reason: string }[] = []
          if (own ? !d.text : !d.template_name) return { stale: true as const }
          const rows: { user_id: string; person_name: string | null; to_phone: string; shoot_id: string; params: string[]; body: string | null }[] = []
          for (const p of people) {
            if (wanted && !wanted.has(p.user_id)) continue
            const to = waNumber(p.phone)
            if (!to) {
              skipped.push({ name: p.name ?? 'Someone', reason: 'No mobile number' })
              continue
            }
            rows.push({
              user_id: p.user_id,
              person_name: p.name,
              to_phone: to,
              shoot_id: shoot.id,
              params: own ? [] : d.fields.map((f) => crewFieldValue(f, p, shoot, brand?.name ?? '')),
              body: own ? crewText(d.text!, p, shoot, brand?.name ?? '') : null,
            })
          }
          if (rows.length === 0) return { none: true as const, skipped }
          const [q] = await sql<{ queued: number; first_at: string | null; last_at: string | null }[]>`
            select queued, first_at::text as first_at, last_at::text as last_at
              from crew_whatsapp_queue(${shoot.project_id}::uuid, ${d.template_name ?? null}, ${d.language ?? null}, ${sql.json(rows as never)}::jsonb)`
          return { q, skipped, project_id: shoot.project_id }
        }),
      {
        onCode: (code, err) =>
          code === '22023' ? fail(422, err instanceof Error ? err.message : 'This message cannot be sent.') : undefined,
      },
    )
    if (!out) fail(400, 'We could not line the messages up.')
    if ('missing' in out) fail(404, 'That function was not found.')
    if ('noPlan' in out) fail(403, 'Your plan does not have this WhatsApp number any more.')
    if ('stale' in out) fail(409, 'Your WhatsApp connection changed. Close this and open it again.')
    if ('none' in out) fail(422, out.skipped.length ? 'Nobody booked on this function has a mobile number.' : 'Nobody is booked on this function yet.')
    // The words are offered again next time.
    if (own) {
      await withService(c.env, (sql) => sql`update company_whatsapp set crew_text = ${d.text!} where company_id = ${auth.companyId}`).catch(
        (err: unknown) => log.warn({ ...describeError(err) }, 'crew words not kept'),
      )
    }
    await audit(c, {
      action: 'whatsapp.crew_send',
      entityType: 'shoot',
      entityId: d.shoot_id,
      after: { template: d.template_name ?? 'own words', queued: out.q?.queued ?? 0, skipped: out.skipped.length },
    })
    return c.json(
      crewSendResponse.parse({
        queued: out.q?.queued ?? 0,
        first_at: out.q?.first_at ? new Date(out.q.first_at).toISOString() : null,
        last_at: out.q?.last_at ? new Date(out.q.last_at).toISOString() : null,
        skipped: out.skipped,
      }),
      201,
    )
  })

  .post('/cancel', requireAction('projects', 'edit'), async (c) => {
    const body = z.object({ project_id: z.string().uuid() }).safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) fail(422, 'Invalid project id.')
    const rows = await attempt(c, 'whatsapp.crew_cancel', () =>
      withUser(c.env, c.get('auth').userId, (sql) => sql<{ n: number }[]>`select crew_whatsapp_cancel(${body.data.project_id}::uuid) as n`),
    )
    if (!rows) fail(400, 'We could not stop the messages.')
    return c.json({ stopped: rows[0]?.n ?? 0 })
  })

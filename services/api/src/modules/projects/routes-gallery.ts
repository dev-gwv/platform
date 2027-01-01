import { Hono, type Context } from 'hono'
import { createGalleryRequest, galleryOpenLink, openGalleryRequest, projectGallery } from '@ipc/contracts'
import type { AppEnv } from '../../context'
import { requireAction } from '../../middleware/permissions'
import { fail } from '../../middleware/errors'
import { uuidParam } from '../../lib/params'
import { withService, withUser } from '../../lib/db'
import { attempt } from '../../lib/attempt'
import { audit } from '../../lib/audit'
import { todayInIndia } from '../../lib/dates'
import {
  createFramelineGallery,
  driveOut,
  FRAMELINE_SAYS,
  framelineConnected,
  framelineSignInUrl,
  framelineTrouble,
  nameMissing,
  planEndedOn,
  readFramelineGallery,
  readFramelineStudio,
  type FramelineFailure,
  type FramelineGallery,
  type FramelinePerson,
} from '../../lib/frameline'
import { saveGallerySnapshot } from '../../lib/gallery-sync'
import { coverFor } from '../../lib/gallery-cover'

/**
 * A project's photo gallery in Frameline, the gallery add-on (0261).
 *
 * Who runs projects makes it and opens it; Frameline keeps the photos and its
 * own billing. The guests' link and PIN are kept here so the Gallery tab and
 * the client's tracking page never wait on another app to draw.
 */

interface GalleryRow {
  event_id: string
  short_id: string
  gallery_url: string
  pin: string | null
  full_access_pin: string | null
  photo_count: number
  visits: number
  guests: number | null
  expires_at: string | null
  created_at: string
}

interface ClientRow {
  name: string
  phone: string | null
}

const galleryOut = (row: GalleryRow) => ({
  gallery_url: row.gallery_url,
  short_id: row.short_id,
  pin: row.pin,
  full_access_pin: row.full_access_pin,
  photo_count: row.photo_count,
  visits: row.visits,
  guests: row.guests,
  expires_at: row.expires_at,
  created_at: row.created_at,
})

/** Frameline's answer in the row's shape, for the reply straight after a refresh. */
const fromFrameline = (row: Pick<GalleryRow, 'created_at'>, g: FramelineGallery): GalleryRow => ({
  event_id: g.eventId,
  short_id: g.shortId,
  gallery_url: g.galleryUrl,
  pin: g.pin,
  full_access_pin: g.fullAccessPin ?? null,
  photo_count: g.photoCount,
  visits: g.visits ?? 0,
  guests: g.guests ?? null,
  expires_at: g.expiresAt ?? null,
  created_at: row.created_at,
})

/** Keeps the row in step with Frameline (and rings the bell for new photos). Never fails the page. */
const refresh = (c: Context<AppEnv>, projectId: string, g: FramelineGallery) =>
  attempt(c, 'gallery.sync', () => withService(c.env, (sql) => saveGallerySnapshot(sql, c.get('auth').companyId, projectId, g)))

/**
 * Who the person is, for Frameline. Frameline matches people by email only
 * when it is confirmed, so "confirmed" means the inbox was proven (the
 * confirmation link, a password reset or Google -- 0294), never
 * `email_verified`, which a studio sets on any team login it makes. A failed
 * read means "not confirmed": never the other way round.
 */
export async function personOf(c: Context<AppEnv>): Promise<FramelinePerson> {
  const auth = c.get('auth')
  const facts = await attempt(c, 'gallery.person', () =>
    withService(c.env, async (sql) => {
      const [co] = await sql<{ name: string | null }[]>`
        select coalesce(nullif(btrim(display_name), ''), name) as name from companies where id = ${auth.companyId}`
      const [au] = await sql<{ v: boolean }[]>`
        select (au.email_proven_at is not null) as v from auth.users au where au.id = auth_identity_of(${auth.userId})`
      return { companyName: co?.name ?? '', emailVerified: au?.v === true, cover: await coverFor(sql, auth.companyId) }
    }),
  )
  // A failed read leaves `cover` out, so Frameline keeps the last one it was told rather than losing it.
  return { auth, companyName: facts?.companyName ?? '', emailVerified: facts?.emailVerified ?? false, ...(facts ? { cover: facts.cover } : {}) }
}

/** Import from Google Drive is for Pro and above (owner, 31 Oct; 0292). */
export const DRIVE_IMPORT_PLAN = 'Import from Google Drive comes with Pro and Studio Max. Upgrade on Plan & billing to use it.'

/** Whether the studio's plan has Drive import; null when it could not be read. */
export const hasDriveImport = (c: Context<AppEnv>) =>
  attempt(c, 'gallery.drive_plan', () =>
    withService(c.env, async (sql) => {
      const [r] = await sql<{ ok: boolean }[]>`select company_drive_import(${c.get('auth').companyId}) as ok`
      return r?.ok === true
    }),
  )

/** The kept gallery, or `{ row: null }` before there is one; null itself means the read failed. */
const readRow = (c: Context<AppEnv>, projectId: string) =>
  attempt(c, 'gallery.read', () =>
    withUser(c.env, c.get('auth').userId, async (sql) => {
      const rows = await sql<GalleryRow[]>`
        select event_id, short_id, gallery_url, pin, full_access_pin, photo_count, visits, guests,
               to_char(expires_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as expires_at,
               to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as created_at
          from project_galleries where project_id = ${projectId}`
      const [client] = await sql<ClientRow[]>`
        select cl.name, nullif(cl.phone, '') as phone
          from projects p join clients cl on cl.id = p.client_id where p.id = ${projectId}`
      return { row: rows[0] ?? null, client: client ?? null }
    }),
  )

/**
 * A gallery Frameline no longer has (deleted or moved to its trash): the kept
 * row goes, so the tab offers Create gallery again (Frameline makes it afresh)
 * and the client's page stops showing a dead link. Only the row for that very
 * event, so a gallery made again in the meantime is left alone. Nothing else
 * reads the row's history.
 */
const forget = (c: Context<AppEnv>, projectId: string, eventId: string) =>
  attempt(c, 'gallery.forget', () =>
    withUser(c.env, c.get('auth').userId, async (sql) => {
      const gone = await sql`delete from project_galleries where project_id = ${projectId} and event_id = ${eventId} returning project_id`
      return gone.length > 0
    }),
  )

/** What a failed Create gallery says, by why. */
export function createFailure(kind: FramelineFailure): { status: 409 | 502 | 503; message: string } {
  if (kind === 'owner_first') return { status: 409, message: 'Your studio’s owner needs to make the first gallery. After that, anyone who runs projects can.' }
  if (kind === 'drive_off') return { status: 409, message: FRAMELINE_SAYS.drive_off }
  if (kind === 'no_name') return { status: 503, message: FRAMELINE_SAYS.no_name }
  if (framelineTrouble(kind) === 'misconfigured') return { status: 502, message: FRAMELINE_SAYS.misconfigured }
  return { status: 503, message: FRAMELINE_SAYS.no_answer }
}

export const projectGalleryRoutes = new Hono<AppEnv>()
  /** The tab: the gallery if there is one, and what Frameline says about it now. */
  .get('/:id/gallery', requireAction('projects', 'edit'), async (c) => {
    const projectId = uuidParam(c)
    const read = await readRow(c, projectId)
    if (!read) fail(400, 'We could not load the gallery.')
    let { row } = read
    const connected = framelineConnected(c.env)
    let live = null
    let trouble: 'unreachable' | 'misconfigured' | null = null
    let planEnded: string | null = null
    let drive = null
    if (connected && !row) {
      // Before Create gallery: whether to ask which kind of gallery.
      const studio = await readFramelineStudio(c.env, await personOf(c))
      if (studio.ok) drive = driveOut(studio.data.drive)
    }
    if (connected && row) {
      const person = await personOf(c)
      // The plan beside the gallery, both at once: a plan that ended is the
      // studio's next thing even while the gallery itself still opens.
      const [r, studio] = await Promise.all([readFramelineGallery(c.env, person, projectId), readFramelineStudio(c.env, person)])
      if (studio.ok) drive = driveOut(studio.data.drive)
      if (r.ok) {
        live = { photo_count: r.data.photoCount, status: r.data.status, originals_in: r.data.originalsIn ?? null, photos_from: r.data.photosFrom ?? null }
        // A PIN changed in Frameline shows here (and on the client's page) from this read on.
        await refresh(c, projectId, r.data)
        row = fromFrameline(row, r.data)
      } else if (r.kind === 'missing') {
        if (await forget(c, projectId, row.event_id)) {
          await audit(c, { action: 'project.gallery_gone', entityType: 'project', entityId: projectId, before: { event_id: row.event_id } })
          row = null
        } else {
          trouble = 'unreachable'
        }
      } else {
        trouble = framelineTrouble(r.kind)
      }
      // A studio with no Frameline plan of its own has none to end: its galleries come with our plan.
      if (row && studio.ok && studio.data.linked && !studio.data.drive?.only) planEnded = planEndedOn(studio.data.validTill)
    }
    return c.json(
      projectGallery.parse({
        connected,
        gallery: row ? galleryOut(row) : null,
        live,
        trouble,
        plan_ended_on: planEnded,
        client: read.client,
        drive,
        // A read that fails shows the button; the import itself checks again.
        drive_import: drive?.import_available ? ((await hasDriveImport(c)) ?? true) : true,
      }),
    )
  })

  /** "Create gallery": made once per project in Frameline, then kept here. */
  .post('/:id/gallery', requireAction('projects', 'edit'), async (c) => {
    const projectId = uuidParam(c)
    if (!framelineConnected(c.env)) fail(503, FRAMELINE_SAYS.not_connected)
    const auth = c.get('auth')
    const asked = createGalleryRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!asked.success) fail(400, 'We could not read what to make.')

    // The project's name, and the day the gallery is for: the wedding if there
    // is one, else the first shoot, else today.
    const found = await attempt(c, 'gallery.project', () =>
      withUser(c.env, auth.userId, async (sql) => {
        const [p] = await sql<{ name: string }[]>`select name from projects where id = ${projectId}`
        if (!p) return { project: null, client: null }
        const [client] = await sql<ClientRow[]>`
          select cl.name, nullif(cl.phone, '') as phone
            from projects p join clients cl on cl.id = p.client_id where p.id = ${projectId}`
        const [s] = await sql<{ d: string | null }[]>`
          select to_char(shoot_date, 'YYYY-MM-DD') as d from shoots
           where project_id = ${projectId} and shoot_date is not null and status <> 'cancelled'
           order by (name ~* 'wedding' and name !~* '(pre|post)[\\s-]*wedding') desc, shoot_date
           limit 1`
        return { project: { name: p.name, date: s?.d ?? null }, client: client ?? null }
      }),
    )
    if (!found) fail(400, 'We could not read the project.')
    const project = found.project
    if (!project) fail(404, 'Project not found.')

    const r = await createFramelineGallery(c.env, await personOf(c), {
      id: projectId,
      name: project.name,
      date: `${project.date ?? todayInIndia()}T00:00:00.000Z`,
      city: '',
      originalsIn: asked.data.originals_in,
      photosFrom: asked.data.photos_from,
    })
    if (!r.ok) {
      const why = createFailure(r.kind)
      console.error(`[gallery] create for ${projectId} failed: ${r.kind} ${r.status}`)
      fail(why.status, why.message)
    }

    const saved = await attempt(c, 'gallery.save', () =>
      withUser(c.env, auth.userId, (sql) => sql`
        insert into project_galleries (project_id, company_id, event_id, short_id, gallery_url, pin, created_by)
        values (${projectId}, ${auth.companyId}, ${r.data.eventId}, ${r.data.shortId}, ${r.data.galleryUrl}, ${r.data.pin}, ${auth.userId})
        on conflict (project_id) do update
          set event_id = excluded.event_id, short_id = excluded.short_id,
              gallery_url = excluded.gallery_url, pin = excluded.pin`),
    )
    if (!saved) fail(400, 'The gallery was made but we could not save its link. Press Create gallery again.')
    await refresh(c, projectId, r.data)
    await audit(c, {
      action: 'project.gallery_create',
      entityType: 'project',
      entityId: projectId,
      after: { event_id: r.data.eventId, short_id: r.data.shortId },
    })
    return c.json(
      projectGallery.parse({
        connected: true,
        gallery: galleryOut(fromFrameline({ created_at: r.data.createdAt }, r.data)),
        live: { photo_count: r.data.photoCount, status: r.data.status, originals_in: r.data.originalsIn ?? null, photos_from: r.data.photosFrom ?? null },
        // So Send to the client works straight away, without a second read.
        client: found.client,
      }),
    )
  })

  /**
   * "Open gallery": a sign-in link into Frameline as this person, at this
   * project's event (or the events list before there is one). Good for one
   * minute and once, so the page asks for it at the moment it is pressed.
   * `to: 'import'` lands on the event's Import from Google Drive window
   * instead; Frameline asks the owner to connect Drive there if it is not yet.
   */
  .post('/:id/gallery/open', requireAction('projects', 'edit'), async (c) => {
    const projectId = uuidParam(c)
    if (!framelineConnected(c.env)) fail(503, FRAMELINE_SAYS.not_connected)
    const asked = openGalleryRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!asked.success) fail(400, 'We could not open the gallery.')
    const read = await readRow(c, projectId)
    if (!read) fail(400, 'We could not open the gallery.')
    const person = await personOf(c)
    if (nameMissing(person)) fail(503, FRAMELINE_SAYS.no_name)
    const at = read.row ? `/events/${read.row.event_id}` : '/events'
    const url = await framelineSignInUrl(c.env, person, read.row && asked.data.to === 'import' ? `${at}?modal=import` : at)
    return c.json(galleryOpenLink.parse({ url }))
  })

import { Hono } from 'hono'
import { guessSheetMap } from '@ipc/domain'
import {
  stBatchList,
  stBatchPatch,
  stBatchRequest,
  stOverview,
  stProgram,
  stProgramRequest,
  stSheetPreview,
  stSheetPreviewRequest,
  stSyncResult,
} from '@ipc/contracts'
import type { AppEnv } from '../../context'
import { requireAction } from '../../middleware/permissions'
import { fail } from '../../middleware/errors'
import { uuidParam } from '../../lib/params'
import { withUser } from '../../lib/db'
import { attempt } from '../../lib/attempt'
import { BATCH_COLUMNS, batchOut, loadBatch, type BatchRow } from './shared'
import { overviewOf } from './overview'
import { fetchSheetRows, SheetError, syncPaidList } from './sync'
import { zoomConfigured } from './zoom'

const edit = requireAction('success_tracker', 'edit')

/** Programs and batches, a batch's overview, and its paid-list sheet (0324). */
export const batchesRoutes = new Hono<AppEnv>()
  .get('/batches', async (c) => {
    const auth = c.get('auth')
    const out = await attempt(c, 'success.batches', () =>
      withUser(c.env, auth.userId, async (sql) => {
        const programs = await sql`select id, name, app_title from st_programs where company_id = ${auth.companyId} order by created_at`
        const batches = await sql<BatchRow[]>`
          select ${BATCH_COLUMNS(sql)} from st_batches b join st_programs p on p.id = b.program_id
           where b.company_id = ${auth.companyId}
           order by (b.status = 'archived'), b.starts_on desc nulls last, b.created_at desc`
        return { programs, batches: batches.map(batchOut) }
      }),
    )
    if (!out) fail(400, 'We could not load your batches.')
    return c.json(stBatchList.parse(out))
  })

  .post('/programs', edit, async (c) => {
    const body = stProgramRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) fail(422, 'Give the program a name.')
    const auth = c.get('auth')
    const row = await attempt(c, 'success.program_create', () =>
      withUser(c.env, auth.userId, async (sql) =>
        (await sql`
          insert into st_programs (company_id, name, app_title)
          values (${auth.companyId}, ${body.data.name}, ${body.data.app_title ?? 'Success Tracker'})
          returning id, name, app_title`)[0],
      ),
    )
    if (!row) fail(400, 'We could not save the program.')
    return c.json(stProgram.parse(row), 201)
  })

  .patch('/programs/:id', edit, async (c) => {
    const id = uuidParam(c)
    const body = stProgramRequest.partial().safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) fail(422, 'Check the program’s name and title.')
    const auth = c.get('auth')
    const row = await attempt(c, 'success.program_update', () =>
      withUser(c.env, auth.userId, async (sql) =>
        (await sql`
          update st_programs set name = coalesce(${body.data.name ?? null}, name), app_title = coalesce(${body.data.app_title ?? null}, app_title)
           where id = ${id} and company_id = ${auth.companyId} returning id, name, app_title`)[0] ?? 'missing',
      ),
    )
    if (!row) fail(400, 'We could not save the program.')
    if (row === 'missing') fail(404, 'We could not find that program.')
    return c.json(stProgram.parse(row))
  })

  .post('/batches', edit, async (c) => {
    const body = stBatchRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) fail(422, 'Give the batch a name and a program.')
    const auth = c.get('auth')
    const d = body.data
    const id = await attempt(c, 'success.batch_create', () =>
      withUser(c.env, auth.userId, async (sql) => {
        const [b] = await sql<{ id: string }[]>`
          insert into st_batches (company_id, program_id, name, starts_on, mission_count, status)
          values (${auth.companyId}, ${d.program_id}, ${d.name}, ${d.starts_on ?? null}, ${d.mission_count}, ${d.status})
          returning id`
        // The missions too, weekly from the first live, for the admin to rename.
        if (b && d.first_live_at) {
          const first = new Date(d.first_live_at).getTime()
          // From first_number (0332): a course already at mission 8 makes 8, 9, 10...
          const last = Math.min(100, d.first_number + d.mission_count - 1)
          for (let n = d.first_number; n <= last; n++) {
            const at = new Date(first + (n - d.first_number) * 7 * 86_400_000).toISOString()
            await sql`
              insert into st_missions (company_id, batch_id, number, title, live_at)
              values (${auth.companyId}, ${b.id}, ${n}, ${`Mission ${n}`}, ${at})`
          }
        }
        return b?.id ?? null
      }),
    )
    if (!id) fail(400, 'We could not save the batch.')
    return c.json({ id }, 201)
  })

  .patch('/batches/:id', edit, async (c) => {
    const id = uuidParam(c)
    const body = stBatchPatch.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) fail(422, body.error.issues[0]?.message ?? 'Check the batch’s details.')
    const auth = c.get('auth')
    const d = body.data
    const has = (k: keyof typeof d) => Object.prototype.hasOwnProperty.call(d, k)
    const ok = await attempt(c, 'success.batch_update', () =>
      withUser(c.env, auth.userId, async (sql) => {
        const rows = await sql`
          update st_batches set
            program_id = coalesce(${d.program_id ?? null}, program_id),
            name = coalesce(${d.name ?? null}, name),
            starts_on = case when ${has('starts_on')} then ${d.starts_on ?? null}::date else starts_on end,
            mission_count = coalesce(${d.mission_count ?? null}, mission_count),
            status = coalesce(${d.status ?? null}, status),
            settings = case when ${has('settings')} then ${d.settings ? sql.json(d.settings) : null}::jsonb else settings end,
            paid_sheet_url = case when ${has('paid_sheet_url')} then ${d.paid_sheet_url ?? null} else paid_sheet_url end,
            open_signin = coalesce(${d.open_signin ?? null}, open_signin),
            paid_sheet_map = case when ${has('paid_sheet_map')} then ${d.paid_sheet_map ? sql.json(d.paid_sheet_map) : null}::jsonb else paid_sheet_map end
           where id = ${id} and company_id = ${auth.companyId}
          returning id`
        return rows.length > 0 ? 'ok' : 'missing'
      }),
    )
    if (!ok) fail(400, 'We could not save the batch.')
    if (ok === 'missing') fail(404, 'We could not find that batch.')
    return c.json({ ok: true })
  })

  .get('/batches/:id/overview', async (c) => {
    const id = uuidParam(c)
    const auth = c.get('auth')
    const data = await attempt(c, 'success.overview', () => withUser(c.env, auth.userId, (sql) => loadBatch(sql, id)))
    if (!data) fail(404, 'We could not find that batch.')
    return c.json(stOverview.parse(overviewOf(data, Date.now(), zoomConfigured(c.env))))
  })

  // The first rows of the sheet, to choose which column is which.
  .post('/batches/:id/sheet/preview', edit, async (c) => {
    uuidParam(c)
    const body = stSheetPreviewRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) fail(422, 'Paste the Google Sheet’s link.')
    let rows: string[][]
    try {
      rows = await fetchSheetRows(body.data.url)
    } catch (e) {
      fail(422, e instanceof SheetError ? e.message : 'The sheet could not be read just now.')
    }
    const header = rows[0] ?? []
    return c.json(stSheetPreview.parse({ header, rows: rows.slice(1, 6), guess: { ...guessSheetMap(header), phone: Math.max(0, guessSheetMap(header).phone) } }))
  })

  .post('/batches/:id/sheet/sync', edit, async (c) => {
    const id = uuidParam(c)
    const auth = c.get('auth')
    // The batch must be this studio's: RLS answers that before the service-role sync runs.
    const mine = await attempt(c, 'success.sheet_owner', () =>
      withUser(c.env, auth.userId, async (sql) => (await sql`select 1 from st_batches where id = ${id}`).length > 0),
    )
    if (!mine) fail(404, 'We could not find that batch.')
    return c.json(stSyncResult.parse(await syncPaidList(c.env, id)))
  })

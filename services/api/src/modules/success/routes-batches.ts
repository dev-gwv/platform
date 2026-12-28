import { Hono } from 'hono'
import type { TransactionSql } from 'postgres'
import { guessSheetMap } from '@ipc/domain'
import {
  stBatchDryRun,
  stBatchList,
  stBatchPatch,
  stBatchRequest,
  stNewKeyRequest,
  stOverview,
  stProgram,
  stProgramRequest,
  stSheetPreview,
  stSheetPreviewRequest,
  stSyncResult,
  type StReminderSwitches,
} from '@ipc/contracts'
import type { AppEnv } from '../../context'
import { requireAction } from '../../middleware/permissions'
import { fail } from '../../middleware/errors'
import { uuidParam } from '../../lib/params'
import { withUser } from '../../lib/db'
import { attempt } from '../../lib/attempt'
import { BATCH_COLUMNS, batchOut, loadBatch, type BatchRow } from './shared'
import { overviewOf } from './overview'
import { readStudentSheet, sheetAccountFor, sheetReader, SheetError, syncPaidList } from './sync'
import { meetingIdFrom, zoomAllowed } from './zoom'
import { dryRun, meetingIdToStore } from './batch-change'
import { afterChange } from './certificates'

const edit = requireAction('success_tracker', 'edit')

/** On a reminder that was waiting when its switch was turned off (0349). */
export const SWITCHED_OFF = 'Switched off'

/**
 * A switch turned off stops what it had lined up: this batch's waiting
 * reminders of that kind that went by themselves (a pressed one is a person's
 * own, and has its own Stop the rest). No login may touch st_reminders (0349),
 * so this one statement runs as the service, inside the save's own
 * transaction and only after row security has let this person change the
 * batch; the role goes straight back.
 */
async function stopSwitchedOff(sql: TransactionSql, companyId: string, batchId: string, on: StReminderSwitches): Promise<void> {
  if (on.class && on.assignment && on.at_risk) return
  await sql`set local role service_role`
  await sql`
    update st_reminders set status = 'cancelled', error = ${SWITCHED_OFF}
     where company_id = ${companyId} and batch_id = ${batchId} and status = 'queued' and created_by is null
       and ((kind = 'class' and ${!on.class}) or (kind = 'assignment' and ${!on.assignment}) or (kind = 'at_risk' and ${!on.at_risk}))`
  await sql`set local role authenticated`
}

/**
 * Programs and batches, a batch's overview, its settings (with a dry run of
 * what a save would set off), its join link and list-push address, and its
 * student-list sheet (0324, 0344).
 */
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

  // A new batch. "Same settings and certificate as Batch 7" (copy_from) copies
  // that batch's settings (the help contacts are in them), its certificate and
  // its weekly Zoom. The meeting ID is read from the join link when it holds one.
  // What its WhatsApp reminders say is copied too (0352); which ones go by
  // themselves (0349) is never copied: a new batch sends nothing
  // by itself until its own switches are turned on.
  .post('/batches', edit, async (c) => {
    const body = stBatchRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) fail(422, body.error.issues[0]?.message ?? 'Give the batch a name and a program.')
    const auth = c.get('auth')
    const d = body.data
    const id = await attempt(c, 'success.batch_create', () =>
      withUser(c.env, auth.userId, async (sql) => {
        const [p] = await sql`select 1 from st_programs where id = ${d.program_id} and company_id = ${auth.companyId}`
        if (!p) return 'no_program' as const
        const [from] = d.copy_from
          ? await sql<{ settings: unknown; certificate: unknown; reminder_words: unknown; zoom_meeting_id: string | null; join_url: string | null }[]>`
              select settings, certificate, reminder_words, zoom_meeting_id, join_url from st_batches where id = ${d.copy_from} and company_id = ${auth.companyId}`
          : []
        if (d.copy_from && !from) return 'no_copy' as const
        const joinUrl = d.join_url ?? from?.join_url ?? null
        // Their own link without an ID in it never inherits another batch's meeting.
        const meeting = d.zoom_meeting_id ?? meetingIdFrom(d.join_url) ?? (d.join_url ? null : (from?.zoom_meeting_id ?? null))
        const [b] = await sql<{ id: string }[]>`
          insert into st_batches (company_id, program_id, name, starts_on, mission_count, status, settings, certificate, reminder_words, zoom_meeting_id, join_url)
          values (${auth.companyId}, ${d.program_id}, ${d.name}, ${d.starts_on ?? null}, ${d.mission_count}, ${d.status},
                  ${sql.json((from?.settings ?? {}) as never)}::jsonb, ${sql.json((from?.certificate ?? {}) as never)}::jsonb,
                  ${sql.json((from?.reminder_words ?? {}) as never)}::jsonb, ${meeting}, ${joinUrl})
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
    if (id === 'no_program') fail(404, 'We could not find that program.')
    if (id === 'no_copy') fail(404, 'We could not find the batch to copy from.')
    if (!id) fail(400, 'We could not save the batch.')
    return c.json({ id }, 201)
  })

  // Change a batch. Only what is sent changes (a field left out is left
  // alone). `dry: true` saves nothing and answers what the save would set off
  // at once, so the screen can ask first. Saving the sheet's columns reads the
  // sheet at once; saving the rule or the certificate gives the certificates
  // that are now due.
  .patch('/batches/:id', edit, async (c) => {
    const id = uuidParam(c)
    const raw: unknown = await c.req.json().catch(() => ({}))
    const body = stBatchPatch.safeParse(raw)
    if (!body.success) fail(422, body.error.issues[0]?.message ?? 'Check the batch’s details.')
    const auth = c.get('auth')
    const d = body.data
    // From the body as it came: the contract turns a missing link into null, which must not clear it.
    const sent = (k: keyof typeof d) => !!raw && typeof raw === 'object' && Object.prototype.hasOwnProperty.call(raw, k)

    if (d.dry) {
      const out = await attempt(c, 'success.batch_dry', () =>
        withUser(c.env, auth.userId, async (sql) => {
          const data = await loadBatch(sql, id)
          if (!data || data.batch.company_id !== auth.companyId) return 'missing' as const
          return dryRun(
            data,
            {
              ...(sent('settings') && d.settings ? { settings: d.settings } : {}),
              ...(sent('certificate') && d.certificate ? { certificate: d.certificate } : {}),
              status: d.status,
              mission_count: d.mission_count,
            },
            Date.now(),
          )
        }),
      )
      if (!out) fail(400, 'We could not check that.')
      if (out === 'missing') fail(404, 'We could not find that batch.')
      return c.json(stBatchDryRun.parse(out))
    }

    const meeting = meetingIdToStore({ id: sent('zoom_meeting_id'), url: sent('join_url') }, d.zoom_meeting_id, d.join_url)
    const settingsSent = sent('settings') && !!d.settings
    const certSent = sent('certificate') && !!d.certificate
    // 0349: the three switches are saved together; one left out of them is off.
    const reminders = sent('reminders') && d.reminders ? d.reminders : null
    const sheetGone = sent('paid_sheet_url') && !d.paid_sheet_url
    const row = await attempt(c, 'success.batch_update', () =>
      withUser(c.env, auth.userId, async (sql) => {
        // A mission that only repeats the batch's weekly link or meeting (every
        // mission set up before 0344 holds its own copy) follows the new one;
        // a mission really given another keeps it. Before the batch changes,
        // while its old values are still there to compare with.
        if (sent('join_url') || meeting !== undefined) {
          await sql`
            update st_missions m
               set join_url = case when ${sent('join_url')} and m.join_url is not distinct from b.join_url then null else m.join_url end,
                   zoom_meeting_id = case when ${meeting !== undefined} and m.zoom_meeting_id is not distinct from b.zoom_meeting_id then null
                                          else m.zoom_meeting_id end
              from st_batches b
             where b.id = m.batch_id and b.id = ${id} and b.company_id = ${auth.companyId}
               and (m.join_url is not null or m.zoom_meeting_id is not null)`
        }
        const rows = await sql<{ paid_sheet_url: string | null; has_map: boolean }[]>`
          update st_batches set
            program_id = coalesce(${d.program_id ?? null}, program_id),
            name = coalesce(${d.name ?? null}, name),
            starts_on = case when ${sent('starts_on')} then ${d.starts_on ?? null}::date else starts_on end,
            mission_count = coalesce(${d.mission_count ?? null}, mission_count),
            status = coalesce(${d.status ?? null}, status),
            settings = case when ${settingsSent} then ${sql.json((d.settings ?? {}) as never)}::jsonb else settings end,
            certificate = case when ${certSent} then ${sql.json((d.certificate ?? {}) as never)}::jsonb else certificate end,
            zoom_meeting_id = case when ${meeting !== undefined} then ${meeting ?? null} else zoom_meeting_id end,
            join_url = case when ${sent('join_url')} then ${d.join_url ?? null} else join_url end,
            paid_sheet_url = case when ${sent('paid_sheet_url')} then ${d.paid_sheet_url ?? null} else paid_sheet_url end,
            paid_sheet_map = case when ${sent('paid_sheet_map')} then ${d.paid_sheet_map ? sql.json(d.paid_sheet_map) : null}::jsonb else paid_sheet_map end,
            -- No sheet any more: its last trouble is not a trouble any more.
            paid_sync_error = case when ${sheetGone} then null else paid_sync_error end,
            open_signin = coalesce(${d.open_signin ?? null}, open_signin),
            reminders = case when ${!!reminders} then ${sql.json((reminders ?? {}) as never)}::jsonb else reminders end,
            reminder_words = case when ${sent('reminder_words') && !!d.reminder_words} then ${sql.json((d.reminder_words ?? {}) as never)}::jsonb else reminder_words end
           where id = ${id} and company_id = ${auth.companyId}
          returning paid_sheet_url, (paid_sheet_map is not null) as has_map`
        if (rows[0] && reminders) await stopSwitchedOff(sql, auth.companyId, id, reminders)
        return rows[0] ?? ('missing' as const)
      }),
    )
    if (!row) fail(400, 'We could not save the batch.')
    if (row === 'missing') fail(404, 'We could not find that batch.')
    // The columns were just chosen: read the sheet now and say what came in.
    const sync = sent('paid_sheet_map') && row.paid_sheet_url && row.has_map ? await syncPaidList(c.env, id) : null
    const matters = settingsSent || certSent || d.status !== undefined || d.mission_count !== undefined || !!sync?.ok
    const issued = matters ? await afterChange(c.env, id) : 0
    return c.json({ ok: true, sync, issued })
  })

  // A new join link, or a new address for TagMango / Pabbly. The old one stops working at once.
  .post('/batches/:id/keys', edit, async (c) => {
    const id = uuidParam(c)
    const body = stNewKeyRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) fail(422, 'Choose which link to make again.')
    const auth = c.get('auth')
    const which = body.data.which
    const make = () =>
      attempt(
        c,
        'success.batch_key',
        () =>
          withUser(c.env, auth.userId, async (sql) => {
            const rows =
              which === 'join'
                ? await sql<{ join_code: string; ingest_key: string }[]>`
                    update st_batches set join_code = st_code(8) where id = ${id} and company_id = ${auth.companyId}
                    returning join_code, ingest_key`
                : await sql<{ join_code: string; ingest_key: string }[]>`
                    update st_batches set ingest_key = replace(gen_random_uuid()::text, '-', ''), ingest_last_error = null, ingest_last_error_at = null
                     where id = ${id} and company_id = ${auth.companyId}
                    returning join_code, ingest_key`
            return rows[0] ?? ('missing' as const)
          }),
        // A code another batch already has (one in a billion): draw again.
        { onCode: (code) => (code === '23505' ? ('again' as const) : undefined) },
      )
    let out = await make()
    for (let i = 0; out === 'again' && i < 3; i++) out = await make()
    if (!out || out === 'again') fail(400, 'We could not make a new link. Try again.')
    if (out === 'missing') fail(404, 'We could not find that batch.')
    return c.json({ ok: true, join_code: out.join_code, ingest_key: out.ingest_key })
  })

  .get('/batches/:id/overview', async (c) => {
    const id = uuidParam(c)
    const auth = c.get('auth')
    const out = await attempt(c, 'success.overview', () =>
      withUser(c.env, auth.userId, async (sql) => {
        const data = await loadBatch(sql, id)
        // Zoom reads only for a studio switched on for the server's keys; everyone else uploads the file.
        return data ? { data, zoom: await zoomAllowed(c.env, sql, data.batch.company_id) } : null
      }),
    )
    if (!out) fail(404, 'We could not find that batch.')
    // Only a studio that may use the server's Google account is told the address to share a sheet with.
    const reader = (await sheetAccountFor(c.env, out.data.batch.company_id)) ? sheetReader(c.env) : null
    return c.json(stOverview.parse(overviewOf(out.data, Date.now(), out.zoom, reader)))
  })

  // The first rows of the sheet, to choose which column is which. The batch
  // must be this studio's, and the server's own Google account reads only for
  // the platform's own studios: it can open any sheet shared with it, so
  // another studio could have read one that is not theirs by pasting its link.
  .post('/batches/:id/sheet/preview', edit, async (c) => {
    const id = uuidParam(c)
    const body = stSheetPreviewRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) fail(422, 'Paste the Google Sheet’s link.')
    const auth = c.get('auth')
    const mine = await attempt(c, 'success.sheet_owner', () =>
      withUser(c.env, auth.userId, async (sql) => (await sql`select 1 from st_batches where id = ${id} and company_id = ${auth.companyId}`).length > 0),
    )
    if (!mine) fail(404, 'We could not find that batch.')
    let rows: string[][]
    try {
      rows = await readStudentSheet(c.env, body.data.url, await sheetAccountFor(c.env, auth.companyId))
    } catch (e) {
      fail(422, e instanceof SheetError ? e.message : 'The sheet could not be read just now.')
    }
    const header = rows[0] ?? []
    const guess = guessSheetMap(header)
    return c.json(stSheetPreview.parse({ header, rows: rows.slice(1, 6), guess: { ...guess, phone: Math.max(0, guess.phone) } }))
  })

  .post('/batches/:id/sheet/sync', edit, async (c) => {
    const id = uuidParam(c)
    const auth = c.get('auth')
    // The batch must be this studio's: RLS answers that before the service-role sync runs.
    const mine = await attempt(c, 'success.sheet_owner', () =>
      withUser(c.env, auth.userId, async (sql) => (await sql`select 1 from st_batches where id = ${id} and company_id = ${auth.companyId}`).length > 0),
    )
    if (!mine) fail(404, 'We could not find that batch.')
    const result = await syncPaidList(c.env, id)
    // Someone newly on the paid list may have been waiting only for that.
    if (result.ok) await afterChange(c.env, id)
    return c.json(stSyncResult.parse(result))
  })

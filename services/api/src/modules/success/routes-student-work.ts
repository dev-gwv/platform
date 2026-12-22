import { Hono } from 'hono'
import { isOnTime, videoLink } from '@ipc/domain'
import { z } from '@ipc/contracts'
import type { AppEnv } from '../../context'
import { fail } from '../../middleware/errors'
import { uuidParam } from '../../lib/params'
import { withService } from '../../lib/db'
import { attempt } from '../../lib/attempt'
import { serve } from '../files/router'
import { loadBatch } from './shared'
import { dueOf, isOpen } from './work'
import { aiConfigured, runAiCheck } from './ai-check'
import { studentMember } from './routes-student'

/** AI checks one student gets on one assignment before a mentor takes over. */
const AI_MAX_TRIES = 5

/**
 * A student sends an assignment (0326), under /public/success with their own
 * session. Photos go into the app's `files` table (the same storage as every
 * upload), already made small on the phone; each is taken up to 8 MB. A send
 * replaces the student's previous version until one has passed. Only ever
 * the signed-in student's own assignment, files and sends.
 */

export const PHOTO_MAX_BYTES = 8 * 1024 * 1024
const PHOTO_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif'])
// Since 0332 a PDF counts as one of the "photos" too (a worksheet, a plan, a design).
const FILE_MIMES = new Set([...PHOTO_MIMES, 'application/pdf'])
const EXT: Record<string, string> = { 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'application/pdf': 'pdf' }
const sent = z.object({ ok: z.boolean(), status: z.enum(['ai_checking', 'needs_review']) })

const asList = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined ? [] : [v])

export const studentWorkRoutes = new Hono<AppEnv>()
  .post('/success/assignments/:id/submit', async (c) => {
    const id = uuidParam(c)
    const memberId = await studentMember(c)
    const form = await c.req.parseBody({ all: true }).catch(() => null)
    if (!form) fail(422, 'Please add your photos or link and try again.')
    const photos = asList(form['photos']).filter((f): f is File => f instanceof File && f.size > 0)
    const rawLinks = asList(form['links']).filter(
      (l): l is string => typeof l === 'string' && l.trim() !== '',
    )
    const note =
      typeof form['note'] === 'string' ? form['note'].trim().slice(0, 2000) || null : null

    for (const p of photos) {
      const mime = (p.type || '').split(';')[0]!.trim().toLowerCase()
      if (!FILE_MIMES.has(mime))
        fail(422, 'Send photos, screenshots or a PDF. For a video or any other file, paste a Google Drive link.')
      if (p.size > PHOTO_MAX_BYTES) fail(422, 'One file is larger than 8 MB. Pick a smaller one, or paste a Google Drive link.')
    }
    const links: string[] = []
    for (const l of rawLinks) {
      const ok = videoLink(l)
      if (!ok) fail(422, 'That does not look like a web link. Copy it from the address bar or the Share button.')
      if (!links.includes(ok.url)) links.push(ok.url)
    }
    if (links.length > 3) fail(422, 'Send three links at most.')

    const now = Date.now()
    const ctx = await attempt(c, 'success.submit_load', () =>
      withService(c.env, async (sql) => {
        const [row] = await sql<{ batch_id: string; company_id: string }[]>`
          select m.batch_id, m.company_id from st_members m join st_assignments a on a.batch_id = m.batch_id
           where m.id = ${memberId} and a.id = ${id}`
        if (!row) return null
        const d = await loadBatch(sql, row.batch_id)
        return d ? { d, company: row.company_id } : null
      }),
    )
    // Another batch's assignment is the same answer as none at all.
    if (!ctx) fail(404, 'We could not find that assignment.')
    const a = ctx.d.assignments.find((x) => x.id === id)!
    if (!isOpen(ctx.d, a, now)) fail(409, 'This assignment opens after its live.')
    const prev = ctx.d.submissions.find((s) => s.assignment_id === id && s.member_id === memberId)
    if (prev?.status === 'passed') fail(409, 'This one has passed already. Well done!')

    if (a.photos_max === 0 && photos.length)
      fail(422, 'This assignment asks for a link, not files.')
    if (photos.length > a.photos_max && a.photos_max > 0)
      fail(422, `Send at most ${a.photos_max} files.`)
    if (photos.length < a.photos_min)
      fail(422, `Add ${a.photos_min} photo${a.photos_min === 1 ? '' : 's'} at least.`)
    if (a.link_rule === 'none' && links.length) fail(422, 'This assignment does not take a link.')
    if (a.link_rule === 'required' && !links.length)
      fail(422, 'Add your link.')
    if (a.text_rule === 'required' && !note) fail(422, 'Write your answer in the note.')
    if (!photos.length && !links.length && !note) fail(422, 'Add your files, your link or a note.')

    const sentAt = new Date(now).toISOString()
    const onTime = prev ? prev.on_time : isOnTime(sentAt, dueOf(ctx.d, a))
    // Each resend used to start another AI check with up to ten images, with
    // no end (audit, 22 Dec): a script could run thousands of vision calls a
    // day on the platform's key. After five tries a mentor checks it instead,
    // and after twenty the assignment takes no more resends.
    const tries = prev?.attempts ?? 0
    if (tries >= AI_MAX_TRIES * 4) fail(429, 'This has been sent many times. A mentor will look at what you sent.')
    const ai = aiConfigured(c.env) && tries < AI_MAX_TRIES
    const buffers = await Promise.all(
      photos.map(async (p) => ({ p, bytes: Buffer.from(await p.arrayBuffer()) })),
    )
    // A "PDF" must be one: the bytes start %PDF.
    for (const { p, bytes } of buffers)
      if (p.type.toLowerCase().startsWith('application/pdf') && bytes.subarray(0, 4).toString('latin1') !== '%PDF')
        fail(422, 'That PDF could not be read. Save it again and send it.')
    const subId = await attempt(c, 'success.submit', () =>
      withService(c.env, async (sql) => {
        const ids: string[] = []
        for (const [n, { p, bytes }] of buffers.entries()) {
          const mime = p.type.split(';')[0]!.trim().toLowerCase()
          const ext = EXT[mime] ?? 'jpg'
          const [f] = await sql<{ id: string }[]>`
            insert into files (company_id, name, mime, size_bytes, bytes, is_public)
            values (${ctx.company}, ${`${ext === 'pdf' ? 'file' : 'photo'}-${n + 1}.${ext}`}, ${mime}, ${bytes.length}, ${bytes}, false) returning id`
          ids.push(f!.id)
        }
        const [row] = await sql<{ id: string }[]>`
          insert into st_submissions (company_id, assignment_id, member_id, files, links, note, submitted_at, first_submitted_at,
                                      on_time, status, ai_error)
          values (${ctx.company}, ${id}, ${memberId}, ${ids}::uuid[], ${links}, ${note}, ${sentAt}, ${sentAt}, ${onTime},
                  ${ai ? 'ai_checking' : 'needs_review'}, ${ai ? null : tries >= AI_MAX_TRIES ? 'Sent several times: a mentor checks it.' : 'No AI key: a mentor checks it.'})
          on conflict (assignment_id, member_id) do update
             set files = excluded.files, links = excluded.links, note = excluded.note, submitted_at = excluded.submitted_at,
                 attempts = st_submissions.attempts + 1, status = excluded.status, ai_error = excluded.ai_error,
                 ai_score = null, ai_checks = '[]'::jsonb, ai_summary = null, ai_checked_at = null, link_checks = '[]'::jsonb,
                 reviewed_by = null, reviewed_at = null, review_note = null
           where st_submissions.status <> 'passed'
          returning id`
        if (!row) {
          if (ids.length) await sql`delete from files where id = any(${ids}::uuid[])`
          return 'passed' as const
        }
        // The previous version's photos are no longer anyone's.
        const old = (prev?.files ?? []).filter((x) => !ids.includes(x))
        if (old.length)
          await sql`delete from files where id = any(${old}::uuid[]) and company_id = ${ctx.company}`
        return row.id
      }),
    )
    if (subId === 'passed') fail(409, 'This one has passed already. Well done!')
    if (!subId) fail(503, 'We could not save your work just now. Please try again in a minute.')
    if (ai) void runAiCheck(c.env, subId)
    return c.json(sent.parse({ ok: true, status: ai ? 'ai_checking' : 'needs_review' }), 201)
  })

  /** One of the student's own photos. Anyone else's is "not found". */
  .get('/success/files/:id', async (c) => {
    const id = uuidParam(c)
    const memberId = await studentMember(c)
    const rows = await attempt(c, 'success.student_file', () =>
      withService(
        c.env,
        (sql) => sql<{ name: string; mime: string; bytes: Buffer }[]>`
        select f.name, f.mime, f.bytes from files f
         where f.id = ${id} and exists (select 1 from st_submissions s where s.member_id = ${memberId} and f.id = any(s.files))`,
      ),
    )
    if (!rows) fail(503, 'We could not load that photo.')
    if (!rows.length) fail(404, 'That photo was not found.')
    return serve(rows[0]!)
  })

import { Hono } from 'hono'
import { isOnTime, videoLink } from '@ipc/domain'
import { stSubmissionStatus, z } from '@ipc/contracts'
import type { AppEnv } from '../../context'
import { fail } from '../../middleware/errors'
import { uuidParam } from '../../lib/params'
import { withService } from '../../lib/db'
import { attempt } from '../../lib/attempt'
import { serve } from '../files/router'
import { loadBatch } from './shared'
import { dueOf, isOpen } from './work'
import { AI_CAP_WORDS, COACH_WILL_CHECK, aiConfigured, probeLinks, releaseAiCheck, runAiCheck, takeAiCheck } from './ai-check'
import { afterChange } from './certificates'
import { DayCounts, indiaDayOf, indiaMidnight } from './limits'
import { studentMember } from './student-session'

/**
 * A student sends an assignment (0326), under /public/success with their own
 * session. Photos go into the app's `files` table (the same storage as every
 * upload), already made small on the phone; each is taken up to 8 MB and a
 * send up to 40 MB. A send replaces the student's previous version until one
 * has passed. Only ever the signed-in student's own assignment, files and
 * sends.
 *
 * Anyone with a mobile number can join an open batch, so a send is bounded
 * (0344): what a file is comes from its first bytes, never from its label; a
 * student sends one assignment at most eight times an India day; and the same
 * press of Send arriving twice (a lost reply, tried again) is one send.
 */

export const PHOTO_MAX_BYTES = 8 * 1024 * 1024
export const SEND_MAX_BYTES = 40 * 1024 * 1024
export const SENDS_PER_DAY = 8
/** Test seam: `sendCounts.clear()` between tests. */
export const sendCounts = new DayCounts()

type FileMime = 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp' | 'application/pdf'
// Since 0332 a PDF counts as one of the "photos" too (a worksheet, a plan, a design).
const EXT: Record<FileMime, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'application/pdf': 'pdf',
}
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const sent = z.object({ ok: z.boolean(), status: stSubmissionStatus })

const asList = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined ? [] : [v])

/**
 * What a file is, read from its first bytes: a JPEG, PNG, GIF or WEBP picture
 * or a PDF; null for anything else. The label a phone (or anyone) puts on an
 * upload proves nothing, and it is this answer that is stored and served.
 */
export function sniffMime(b: Uint8Array): FileMime | null {
  const at = (i: number, ...bytes: number[]) => bytes.every((x, n) => b[i + n] === x)
  if (at(0, 0xff, 0xd8, 0xff)) return 'image/jpeg'
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png'
  if (at(0, 0x47, 0x49, 0x46, 0x38)) return 'image/gif'
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp'
  if (at(0, 0x25, 0x50, 0x44, 0x46)) return 'application/pdf'
  return null
}

/** AI checks one student gets on one assignment, ever, before a coach takes over (audit, 22 Dec). */
const AI_MAX_TRIES = 5

/** How many times today (India) this send's row already shows it was sent: all of them, when its first send was today. */
export const sentToday = (prev: { first_submitted_at: string; attempts: number } | undefined, now: number): number =>
  prev && indiaDayOf(prev.first_submitted_at) === indiaDayOf(now) ? prev.attempts : 0

export const studentWorkRoutes = new Hono<AppEnv>()
  .post('/success/assignments/:id/submit', async (c) => {
    const id = uuidParam(c)
    const memberId = await studentMember(c)
    const form = await c.req.parseBody({ all: true }).catch(() => null)
    if (!form) fail(422, 'Add at least one: photos, a link or a note.')
    const photos = asList(form['photos']).filter((f): f is File => f instanceof File && f.size > 0)
    const rawLinks = asList(form['links']).filter(
      (l): l is string => typeof l === 'string' && l.trim() !== '',
    )
    const note =
      typeof form['note'] === 'string' ? form['note'].trim().slice(0, 2000) || null : null
    // The phone's own id for this press of Send: the same press sent again is the same send.
    const rawSendId = asList(form['send_id'])[0]
    const sendId = typeof rawSendId === 'string' && UUID_RE.test(rawSendId.trim()) ? rawSendId.trim().toLowerCase() : null

    if (photos.some((p) => p.size > PHOTO_MAX_BYTES))
      fail(422, 'One file is larger than 8 MB. Pick a smaller one, or paste a Google Drive link.')
    if (photos.reduce((n, p) => n + p.size, 0) > SEND_MAX_BYTES)
      fail(422, 'Your files add up to more than 40 MB. Send fewer or smaller ones, or paste a Google Drive link.')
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
        if (!d) return null
        // Sends of this studio the AI has already answered today: the floor of its day's count.
        const [checked] = await sql<{ n: number }[]>`
          select count(*)::int as n from st_submissions
           where company_id = ${row.company_id} and ai_checked_at >= ${indiaMidnight()}::timestamptz`
        return { d, company: row.company_id, batch: row.batch_id, checkedToday: checked?.n ?? 0 }
      }),
    )
    // Another batch's assignment is the same answer as none at all.
    if (!ctx) fail(404, 'We could not find that assignment.')
    const a = ctx.d.assignments.find((x) => x.id === id)!
    const me = ctx.d.members.find((m) => m.id === memberId)
    if (!me) fail(404, 'We could not find that assignment.')
    const prev = ctx.d.submissions.find((s) => s.assignment_id === id && s.member_id === memberId)
    // The same press of Send, arriving again: the send it already made, as it stands now.
    if (sendId && prev?.last_send_id === sendId) return c.json(sent.parse({ ok: true, status: prev.status }))
    if (!isOpen(ctx.d, a, now)) fail(409, 'This assignment opens after its live class.')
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
    if (!photos.length && !links.length && !note) fail(422, 'Add at least one: photos, a link or a note.')

    const buffers = await Promise.all(
      photos.map(async (p) => {
        const bytes = Buffer.from(await p.arrayBuffer())
        return { bytes, mime: sniffMime(bytes) }
      }),
    )
    if (buffers.some((b) => !b.mime))
      fail(422, 'One of your files is not a photo, a screenshot or a PDF. For a video or any other file, paste a Google Drive link.')

    // The December audit's lasting limits (kept on the row, so a restart or a new day does not reset them): after
    // five tries a coach checks it instead of the AI, and after twenty the assignment takes no more.
    const tries = prev?.attempts ?? 0
    if (tries >= AI_MAX_TRIES * 4) fail(429, 'This has been sent many times. Your coach will look at what you sent.')
    const countKey = `${memberId}|${id}`
    const already = sentToday(prev, now)
    if (!sendCounts.take(countKey, SENDS_PER_DAY, already))
      fail(429, `You have sent this one ${SENDS_PER_DAY} times today. Try again tomorrow, or message your coach.`)

    const sentAt = new Date(now).toISOString()
    // On time is the first send's, by this student's own deadline (never earlier than their joining day plus the batch's days).
    const onTime = prev ? prev.on_time : isOnTime(sentAt, dueOf(ctx.d, a, me.created_at))
    // Five sends ever is its own reason, with its own words: unlike the day's caps it does not lift tomorrow.
    const ai = !aiConfigured(c.env)
      ? ('off' as const)
      : tries >= AI_MAX_TRIES
        ? ('tries' as const)
        : takeAiCheck(ctx.company, { member: memberId, assignment: id, floor: already }, ctx.checkedToday)
    const status = ai === 'ok' ? 'ai_checking' : 'needs_review'
    const aiError =
      ai === 'ok' ? null : ai === 'off' ? 'The AI check is not switched on, so this one waits for you.' : AI_CAP_WORDS[ai]
    const files = buffers.map((b, n) => {
      const mime = b.mime!
      return { name: `${mime === 'application/pdf' ? 'file' : 'photo'}-${n + 1}.${EXT[mime]}`, mime, bytes: b.bytes }
    })
    const meta = files.map((f) => ({ name: f.name, mime: f.mime, size: f.bytes.length }))

    const save = () =>
      attempt(
        c,
        'success.submit',
        () =>
          withService(c.env, async (sql) => {
            const ids: string[] = []
            for (const f of files) {
              const [row] = await sql<{ id: string }[]>`
                insert into files (company_id, name, mime, size_bytes, bytes, is_public)
                values (${ctx.company}, ${f.name}, ${f.mime}, ${f.bytes.length}, ${f.bytes}, false) returning id`
              ids.push(row!.id)
            }
            // What was sent is written down with the send (files_meta), so the screens can still say
            // "3 photos" once the files are removed; a new version starts that record again. The
            // version it replaces loses its files by 0344's trigger, whichever request wins.
            const [row] = await sql<{ id: string }[]>`
              insert into st_submissions (company_id, assignment_id, member_id, files, links, note, submitted_at, first_submitted_at,
                                          on_time, status, ai_error, ai_summary, files_meta, last_send_id)
              values (${ctx.company}, ${id}, ${memberId}, ${ids}::uuid[], ${links}, ${note}, ${sentAt}, ${sentAt}, ${onTime},
                      ${status}, ${aiError}, ${status === 'needs_review' ? COACH_WILL_CHECK : null}, ${sql.json(meta as never)}, ${sendId})
              on conflict (assignment_id, member_id) do update
                 set files = excluded.files, links = excluded.links, note = excluded.note, submitted_at = excluded.submitted_at,
                     attempts = st_submissions.attempts + 1, status = excluded.status, ai_error = excluded.ai_error,
                     ai_score = null, ai_checks = '[]'::jsonb, ai_summary = excluded.ai_summary, ai_checked_at = null,
                     link_checks = '[]'::jsonb, reviewed_by = null, reviewed_at = null, review_note = null,
                     files_meta = excluded.files_meta, files_removed = 0, files_removed_at = null,
                     last_send_id = excluded.last_send_id
               where st_submissions.status <> 'passed'
                 and (excluded.last_send_id is null or st_submissions.last_send_id is distinct from excluded.last_send_id)
              returning id`
            if (row) return { id: row.id, replay: null }
            // Nothing was written: it has passed, or this very press of Send got there first. Either way these files are nobody's.
            if (ids.length) await sql`delete from files where id = any(${ids}::uuid[])`
            const [cur] = await sql<{ status: string; last_send_id: string | null }[]>`
              select status, last_send_id from st_submissions where assignment_id = ${id} and member_id = ${memberId}`
            return { id: null, replay: cur && sendId && cur.last_send_id === sendId ? cur.status : null }
          }),
        // The studio's plan has no room left for uploads: not the student's to fix, and never "upgrade your plan".
        { onCode: (code) => (code === '54000' ? ('full' as const) : undefined) },
      )
    // A send that was not stored, for whatever reason, is not one of today's eight -- and the AI check set
    // aside for it was never made, so it is not one of the student's three or the studio's day either.
    const notStored = () => {
      sendCounts.release(countKey)
      if (ai === 'ok') releaseAiCheck(ctx.company, { member: memberId, assignment: id })
    }
    const saved = await save().catch((err: unknown) => {
      notStored()
      throw err
    })
    if (!saved || saved === 'full' || !saved.id) notStored()
    if (saved === 'full') fail(409, 'Your coach’s space for uploads is full. Send a Google Drive link for now.')
    if (!saved) fail(503, 'We could not save your work just now. Please try again in a minute.')
    if (saved.replay) return c.json(sent.parse({ ok: true, status: saved.replay }))
    if (!saved.id) fail(409, 'This one has passed already. Well done!')
    if (ai === 'ok') void runAiCheck(c.env, saved.id)
    else {
      if (links.length) void probeLinks(c.env, saved.id)
      // Waiting for the coach counts as sent: this may be the last thing between the student and their
      // certificate. (While the AI is checking, nothing is given: the certificate comes with its answer.)
      await afterChange(c.env, ctx.batch)
    }
    return c.json(sent.parse({ ok: true, status }), 201)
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
         where f.id = ${id}
           and exists (select 1 from st_submissions s where s.member_id = ${memberId} and s.files @> array[${id}::uuid])`,
      ),
    )
    if (!rows) fail(503, 'We could not load that photo.')
    if (!rows.length) fail(404, 'That photo was not found.')
    return serve(rows[0]!)
  })

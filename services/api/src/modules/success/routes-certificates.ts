import { Hono } from 'hono'
import {
  DEFAULT_ST_CERTIFICATE,
  stCertificateDocs,
  stCertificateDoc,
  stCertificateIssueRequest,
  stCertificatePatch,
  stCertificateRow,
  stIssueReadyRequest,
  stIssueReadyResult,
} from '@ipc/contracts'
import { printedName, validPrintedName } from '@ipc/domain'
import type { AppEnv } from '../../context'
import { requireAction } from '../../middleware/permissions'
import { fail } from '../../middleware/errors'
import { uuidParam } from '../../lib/params'
import { withService, withUser } from '../../lib/db'
import { attempt } from '../../lib/attempt'
import { loadBatch, scoreBatch } from './shared'
import { stageOf } from './graduation'
import {
  CERTIFICATE_FROM,
  certificateDoc,
  certificateRow,
  giveCertificates,
  issueCertificate,
  tidyName,
  type CertificateFull,
} from './certificates'

const edit = requireAction('success_tracker', 'edit')

/** Said when the name an admin typed cannot go on a certificate. The Fix name box says the same before it is sent. */
export const PRINTED_NAME = 'Type the student’s own name, in letters only: no numbers, commas or brackets, and 60 letters at most.'

/**
 * The name an admin typed for a certificate, as it is saved; null when it
 * may not be printed. Held to the rule a student's own correction is
 * (`validPrintedName`): a name with a comma or a bracket used to be saved
 * here, and then read as "no name yet" on the student's phone, who could
 * replace the admin's wording with their own.
 */
export function typedName(raw: string): string | null {
  const name = tidyName(raw.normalize('NFC'))
  return validPrintedName(name) ? name : null
}

/**
 * Certificates for the studio (0344): the batch's list, give one by hand
 * (whatever the rule says), correct the printed name, take one back with a
 * reason or give it back, and what a screen needs to draw one or all of them.
 * Every read and change runs as the signed-in person, so another studio's
 * student or certificate is simply not found; only the making of a new
 * certificate is the server's (`st_issue_certificate`), after that check.
 */
export const certificatesRoutes = new Hono<AppEnv>()
  .get('/batches/:id/certificates', async (c) => {
    const id = uuidParam(c)
    const auth = c.get('auth')
    const rows = await attempt(c, 'success.certificates', () =>
      withUser(c.env, auth.userId, async (sql) => {
        const [b] = await sql`select 1 from st_batches where id = ${id} and company_id = ${auth.companyId}`
        if (!b) return null
        return sql<CertificateFull[]>`
          ${CERTIFICATE_FROM(sql)} where c.batch_id = ${id} and c.company_id = ${auth.companyId}
          order by c.issued_at desc, c.number desc`
      }),
    )
    if (!rows) fail(404, 'We could not find that batch.')
    return c.json(stCertificateRow.array().parse(rows.map(certificateRow)))
  })

  /** Every certificate of the batch that stands, ready to draw: "Download all". */
  .get('/batches/:id/certificates/docs', async (c) => {
    const id = uuidParam(c)
    const auth = c.get('auth')
    const rows = await attempt(c, 'success.certificate_docs', () =>
      withUser(c.env, auth.userId, async (sql) => {
        const [b] = await sql`select 1 from st_batches where id = ${id} and company_id = ${auth.companyId}`
        if (!b) return null
        return sql<CertificateFull[]>`
          ${CERTIFICATE_FROM(sql)} where c.batch_id = ${id} and c.company_id = ${auth.companyId} and c.revoked_at is null
          order by c.number`
      }),
    )
    if (!rows) fail(404, 'We could not find that batch.')
    // The design is the batch's, the same on every one: sent once (100 graduates would repeat a logo 100 times).
    const docs = rows.map((r) => certificateDoc(c.env, r))
    return c.json(
      stCertificateDocs.parse({
        design: docs[0]?.design ?? DEFAULT_ST_CERTIFICATE,
        docs: docs.map(({ design: _design, ...rest }) => rest),
      }),
    )
  })

  /** "Give their certificates": everyone who has finished and is waiting -- all of them, or only those marked paid. */
  .post('/batches/:id/certificates/issue-ready', edit, async (c) => {
    const id = uuidParam(c)
    const body = stIssueReadyRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) fail(422, 'Choose who gets a certificate: everyone who finished, or only those marked paid.')
    const auth = c.get('auth')
    const ready = await attempt(c, 'success.certificates_ready', () =>
      withUser(c.env, auth.userId, async (sql) => {
        const d = await loadBatch(sql, id)
        if (!d) return null
        return scoreBatch(d, Date.now())
          .filter((s) => stageOf(s) === 'ready' && (body.data.include_unpaid || s.member.paid))
          .map((s) => ({ id: s.member.id, name: s.member.name }))
      }),
    )
    if (!ready) fail(404, 'We could not find that batch.')
    return c.json(stIssueReadyResult.parse({ given: await giveCertificates(c.env, ready, auth.userId) }))
  })

  /**
   * Give one student their certificate by hand, whatever the rule says. One
   * they already hold is answered as it is; one that was taken back is given
   * back, with the name as asked.
   */
  .post('/members/:id/certificate', edit, async (c) => {
    const id = uuidParam(c)
    const body = stCertificateIssueRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) fail(422, PRINTED_NAME)
    const asked = body.data.name === undefined ? null : typedName(body.data.name)
    if (body.data.name !== undefined && asked === null) fail(422, PRINTED_NAME)
    const auth = c.get('auth')
    const before = await attempt(c, 'success.certificate_issue', () =>
      withUser(c.env, auth.userId, async (sql) => {
        const [m] = await sql<{ name: string; archived_at: string | null }[]>`
          select name, archived_at from st_members where id = ${id} and company_id = ${auth.companyId}`
        if (!m) return 'missing' as const
        const [cert] = await sql<{ id: string; revoked_at: string | null }[]>`
          select id, revoked_at from st_certificates where member_id = ${id} and company_id = ${auth.companyId} for update`
        if (cert && !cert.revoked_at) return { made: false, name: m.name }
        if (m.archived_at) return 'removed' as const
        if (cert) {
          await sql`
            update st_certificates
               set revoked_at = null, revoked_by = null, revoke_reason = null,
                   name = ${asked === null ? sql`name` : asked}, name_before = ${asked === null ? sql`name_before` : null}
             where id = ${cert.id}`
          return { made: false, name: m.name }
        }
        return { made: true, name: m.name }
      }),
    )
    if (!before) fail(400, 'We could not give the certificate.')
    if (before === 'missing') fail(404, 'We could not find that student.')
    if (before === 'removed') fail(409, 'Bring this student back first.')
    let fresh = false
    if (before.made) {
      // The student is this studio's (checked above as the signed-in person); making the certificate is the server's.
      const made = await attempt(c, 'success.certificate_make', () =>
        withService(c.env, async (sql) => ({
          cert: await issueCertificate(sql, id, asked ?? (printedName(tidyName(before.name)) || null), auth.userId),
        })),
      )
      if (!made) fail(400, 'We could not give the certificate.')
      if (!made.cert) fail(409, 'Bring this student back first.')
      fresh = made.cert.fresh
    }
    const row = await attempt(c, 'success.certificate_read', () =>
      withUser(c.env, auth.userId, async (sql) =>
        (await sql<CertificateFull[]>`${CERTIFICATE_FROM(sql)} where c.member_id = ${id} and c.company_id = ${auth.companyId}`)[0] ?? null,
      ),
    )
    if (!row) fail(400, 'We could not give the certificate.')
    return c.json(stCertificateRow.parse(certificateRow(row)), fresh ? 201 : 200)
  })

  /** Correct the printed name, take the certificate back (with why), or give it back. */
  .patch('/certificates/:id', edit, async (c) => {
    const id = uuidParam(c)
    const body = stCertificatePatch.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) fail(422, body.error.issues.some((i) => i.path[0] === 'name') ? PRINTED_NAME : (body.error.issues[0]?.message ?? 'Nothing to change.'))
    const v = body.data
    const name = v.name === undefined ? null : typedName(v.name)
    if (v.name !== undefined && name === null) fail(422, PRINTED_NAME)
    const reason = v.reason?.trim() || null
    if (v.revoked === true && !reason) fail(422, 'Say why you are taking it back.')
    const auth = c.get('auth')
    const row = await attempt(c, 'success.certificate_update', () =>
      withUser(c.env, auth.userId, async (sql) => {
        const [cur] = await sql<{ id: string; name: string; revoked_at: string | null }[]>`
          select id, name, revoked_at from st_certificates where id = ${id} and company_id = ${auth.companyId} for update`
        if (!cur) return 'missing' as const
        // A name the admin sets is the name: what the student's own correction replaced is no longer of interest.
        if (name !== null && name !== cur.name)
          await sql`update st_certificates set name = ${name}, name_before = null where id = ${id}`
        // Taken back keeps its first day and reason when pressed twice; given back clears all three.
        if (v.revoked === true && !cur.revoked_at)
          await sql`update st_certificates set revoked_at = now(), revoked_by = ${auth.userId}, revoke_reason = ${reason} where id = ${id}`
        if (v.revoked === false && cur.revoked_at)
          await sql`update st_certificates set revoked_at = null, revoked_by = null, revoke_reason = null where id = ${id}`
        return (await sql<CertificateFull[]>`${CERTIFICATE_FROM(sql)} where c.id = ${id}`)[0] ?? ('missing' as const)
      }),
    )
    if (!row) fail(400, 'We could not save that.')
    if (row === 'missing') fail(404, 'We could not find that certificate.')
    return c.json(stCertificateRow.parse(certificateRow(row)))
  })

  /** Everything needed to draw one certificate (also one that was taken back: its `revoked_at` says so). */
  .get('/certificates/:id/doc', async (c) => {
    const id = uuidParam(c)
    const auth = c.get('auth')
    const found = await attempt(c, 'success.certificate_doc', () =>
      withUser(c.env, auth.userId, async (sql) => ({
        cert: (await sql<CertificateFull[]>`${CERTIFICATE_FROM(sql)} where c.id = ${id} and c.company_id = ${auth.companyId}`)[0] ?? null,
      })),
    )
    if (!found) fail(400, 'We could not load that certificate.')
    if (!found.cert) fail(404, 'We could not find that certificate.')
    return c.json(stCertificateDoc.parse(certificateDoc(c.env, found.cert)))
  })

import { Hono } from 'hono'
import { isPlaceholderName, normalCertCode, printedName, validPrintedName } from '@ipc/domain'
import { stCertificateDoc, stCertificateNameRequest, stJoinInfo, stVerify } from '@ipc/contracts'
import type { AppEnv } from '../../context'
import { fail } from '../../middleware/errors'
import { rateLimit } from '../../middleware/security'
import { withService } from '../../lib/db'
import { attempt } from '../../lib/attempt'
import { CERTIFICATE_FROM, certificateDoc, tidyName, type CertificateFull } from './certificates'
import { studentMember } from './student-session'

/**
 * A student's certificate (0344), under /public/success: their own, with
 * their session; the name on it, which they may correct once; and two routes
 * anyone may open without signing in -- "is this certificate real?" by its
 * code, and what a join link's first screen says. The check answers with the
 * certificate and nothing else: never a phone, an email or a score.
 */

const NAME_WORDS = 'Type your name as it should be printed: 2 to 60 letters, no numbers or symbols.'

/** Anyone may check a certificate; nobody may try codes all day. */
const verifyLimit = rateLimit({
  windowMs: 60_000,
  limit: 30,
  scope: 'ip',
  message: 'Too many checks from here. Please wait a minute and try again.',
})

export const studentCertificateRoutes = new Hono<AppEnv>()
  .get('/success/certificate', async (c) => {
    const memberId = await studentMember(c)
    const found = await attempt(c, 'success.my_certificate', () =>
      withService(c.env, async (sql) => ({
        cert: (await sql<CertificateFull[]>`${CERTIFICATE_FROM(sql)} where c.member_id = ${memberId}`)[0] ?? null,
      })),
    )
    if (!found) fail(503, 'We could not load your certificate just now. Try again in a moment.')
    if (!found.cert) fail(404, 'No certificate yet.')
    if (found.cert.revoked_at) fail(410, 'Your coach has taken back your certificate.')
    return c.json(stCertificateDoc.parse(certificateDoc(c.env, found.cert)))
  })

  /**
   * The student corrects the spelling of their own name, once. What it read
   * before is kept for the coach. A certificate that carries the list's
   * stand-in for a missing name ("Student 2210") is given its name here
   * first: that is not a correction, so it uses nothing up and the stand-in
   * is not kept. Only that stand-in: any other name is one a person wrote --
   * also one that could not be typed here ("Ravi Kumar 2", "Kiran (Pune)") --
   * and replacing it is the one correction, with the old one kept.
   */
  .post('/success/certificate/name', async (c) => {
    const memberId = await studentMember(c)
    const body = stCertificateNameRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) fail(422, NAME_WORDS)
    const typed = tidyName(body.data.name.normalize('NFC'))
    if (!validPrintedName(typed)) fail(422, NAME_WORDS)
    const name = printedName(typed)
    const out = await attempt(c, 'success.my_certificate_name', () =>
      withService(c.env, async (sql) => {
        const [cur] = await sql<{ id: string; name: string; name_fixes: number; revoked_at: string | null }[]>`
          select id, name, name_fixes, revoked_at from st_certificates where member_id = ${memberId} for update`
        if (!cur) return 'none' as const
        if (cur.revoked_at) return 'taken_back' as const
        if (isPlaceholderName(cur.name)) {
          await sql`update st_certificates set name = ${name} where id = ${cur.id}`
          // The stand-in on the student's own row goes too, so Home, the coach's list and Zoom's matching
          // by name have the real one. A name the coach has typed there is never touched from the phone.
          await sql`update st_members set name = ${name} where id = ${memberId} and st_placeholder_name(name)`
        } else if (cur.name !== name) {
          // The same spelling again uses nothing up.
          if (cur.name_fixes >= 1) return 'used' as const
          await sql`
            update st_certificates set name_before = name, name = ${name}, name_fixes = name_fixes + 1
             where id = ${cur.id}`
        }
        return (await sql<CertificateFull[]>`${CERTIFICATE_FROM(sql)} where c.id = ${cur.id}`)[0] ?? ('none' as const)
      }),
    )
    if (!out) fail(503, 'We could not save your name just now. Try again in a moment.')
    if (out === 'none') fail(404, 'No certificate yet.')
    if (out === 'taken_back') fail(410, 'Your coach has taken back your certificate.')
    if (out === 'used') fail(409, 'You have already changed your name once. Message your coach to change it again.')
    return c.json(stCertificateDoc.parse(certificateDoc(c.env, out)))
  })

  /** Is this certificate real? For anyone, whatever has become of the batch. */
  .get('/success/verify/:code', verifyLimit, async (c) => {
    c.header('Cache-Control', 'no-store')
    const code = normalCertCode(c.req.param('code') ?? '')
    if (!code) return c.json(stVerify.parse({ status: 'unknown', doc: null }))
    const found = await attempt(c, 'success.verify', () =>
      withService(c.env, async (sql) => ({
        cert: (await sql<CertificateFull[]>`${CERTIFICATE_FROM(sql)} where c.code = ${code}`)[0] ?? null,
      })),
    )
    if (!found) fail(503, 'We could not check this certificate just now. Try again in a moment.')
    if (!found.cert) return c.json(stVerify.parse({ status: 'unknown', doc: null }))
    // One that was taken back is said to be so, and nothing of it is drawn.
    if (found.cert.revoked_at) return c.json(stVerify.parse({ status: 'revoked', doc: null }))
    return c.json(stVerify.parse({ status: 'valid', doc: certificateDoc(c.env, found.cert) }))
  })

  /** A join link's first screen: whose batch it is, and whether it still takes new students. */
  .get('/success/join/:code', async (c) => {
    const code = (c.req.param('code') ?? '').trim().toUpperCase()
    const old = 'This link is old. Ask your coach for the new one.'
    if (!/^[A-Z0-9]{4,40}$/.test(code)) fail(404, old)
    const found = await attempt(c, 'success.join_info', () =>
      withService(c.env, async (sql) => ({ info: (await sql<{ r: unknown }[]>`select st_join_info(${code}) as r`)[0]?.r ?? null })),
    )
    if (!found) fail(503, 'We could not open this link just now. Try again in a moment.')
    if (!found.info) fail(404, old)
    return c.json(stJoinInfo.parse(found.info))
  })

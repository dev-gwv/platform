import type { TransactionSql } from 'postgres'
import { isPlaceholderName, printedName, successSettings, tidyName } from '@ipc/domain'
import type { StCertificateDoc, StCertificateRow } from '@ipc/contracts'
import type { Env } from '../../context'
import { withService } from '../../lib/db'
import { describeError, log } from '../../lib/log'
import { BATCH_COLUMNS, MISSION_COLUMNS, certificateDesign, loadBatch, scoreBatch, type BatchData, type BatchRow, type MissionRow } from './shared'
import { Together } from './together'
import { courseDone, designSaved, dueCertificates } from './graduation'

/**
 * Giving certificates (0344, docs/decisions/success-tracker.md). Who should
 * hold one is worked out in `graduation.ts`; this file writes. A certificate
 * is only ever made by `st_issue_certificate`, which answers one that exists
 * already as it is -- so nothing here can take one back, give one twice, or
 * undo an admin's "taken back".
 */

/** A name as it is stored (the rule is the domain's, shared with the box it is typed in). */
export { tidyName }

/**
 * Can this batch give any certificate by itself right now? The three things
 * that hold every student back at once -- the course still running, the
 * design never saved, "give them by themselves" off -- are known from the
 * batch and its missions alone, so a batch in the middle of its course costs
 * two small reads and no more.
 */
export function mayGiveNow(d: Pick<BatchData, 'batch' | 'missions' | 'settings'>, now: number): boolean {
  return d.settings.graduation.auto_issue && designSaved(d) && courseDone(d, now)
}

/** Give one student their certificate. Null when they are removed or gone; `fresh` = made by this call. */
export async function issueCertificate(
  sql: TransactionSql,
  memberId: string,
  name: string | null,
  by: string | null,
): Promise<{ id: string; fresh: boolean } | null> {
  const [row] = await sql<{ id: string | null; fresh: boolean | null }[]>`
    select c.id, c.created_at = now() as fresh from st_issue_certificate(${memberId}, ${name}, ${by}) c`
  return row?.id ? { id: row.id, fresh: !!row.fresh } : null
}

/**
 * Give each of these students their certificate, one at a time, so one that
 * fails does not hold back the rest. Returns how many were made now. A
 * student the list gave no name ("Student 2210") is passed over: there is
 * nothing to print, and they stay waiting until they have a name.
 */
export async function giveCertificates(
  env: Env,
  students: ReadonlyArray<{ id: string; name: string }>,
  by: string | null,
): Promise<number> {
  let given = 0
  for (const s of students) {
    if (isPlaceholderName(tidyName(s.name))) continue
    try {
      const made = await withService(env, (sql) => issueCertificate(sql, s.id, printedName(tidyName(s.name)) || null, by))
      if (made?.fresh) given++
    } catch (err) {
      const d = describeError(err)
      log.error({ member: s.id, code: d.code, message: d.message }, 'success: a certificate could not be given')
    }
  }
  return given
}

/** The students of a batch the rule gives a certificate to now. Empty when the batch cannot give any. */
export async function dueIn(sql: TransactionSql, batchId: string, now: number): Promise<{ id: string; name: string }[]> {
  const [batch] = await sql<BatchRow[]>`
    select ${BATCH_COLUMNS(sql)} from st_batches b join st_programs p on p.id = b.program_id where b.id = ${batchId}`
  if (!batch) return []
  const missions = await sql<MissionRow[]>`select ${MISSION_COLUMNS(sql)} from st_missions where batch_id = ${batchId} order by number`
  if (!mayGiveNow({ batch, missions, settings: successSettings(batch.settings) }, now)) return []
  const d = await loadBatch(sql, batchId)
  if (!d) return []
  return dueCertificates(scoreBatch(d, now)).map((s) => ({ id: s.member.id, name: s.member.name }))
}

/**
 * After anything that can make a student finish (a send, a check, a review,
 * a changed assignment, mission, rule or student): give the certificates the
 * batch's rule now gives. Returns how many. Never throws -- the thing that
 * was saved stays saved, and the hourly sweep tries again.
 */
export async function afterChange(env: Env, batchId: string): Promise<number> {
  // A class sending its work in the same minutes is one look at the batch, not hundreds.
  return changes.run(batchId, () => lookForCertificates(env, batchId))
}

const changes = new Together<number>()

async function lookForCertificates(env: Env, batchId: string): Promise<number> {
  try {
    const due = await withService(env, (sql) => dueIn(sql, batchId, Date.now()))
    if (!due.length) return 0
    const given = await giveCertificates(env, due, null)
    if (given) log.info({ batch: batchId, given }, 'success: certificates given')
    return given
  } catch (err) {
    const d = describeError(err)
    log.error({ batch: batchId, code: d.code, message: d.message }, 'success: certificates could not be checked')
    return 0
  }
}

/** How long after its last live class a finished batch is still looked at. */
const FINISHED_DAYS = 45

/**
 * The hourly sweep: every running batch, and finished ones whose last live
 * class was in the last 45 days (a check that came back late, a rule changed
 * after the course). A batch that cannot give any certificate just now is
 * not even opened: its design was never saved, certificates are given by
 * hand, or a live class is still to come (the full rule is `mayGiveNow`;
 * these are the parts of it the database can see in one read of all
 * batches). Never throws.
 */
export async function sweepGraduations(env: Env): Promise<number> {
  try {
    const batches = await withService(
      env,
      (sql) => sql<{ id: string }[]>`
        select b.id from st_batches b
         where b.certificate <> '{}'::jsonb
           and (b.settings #> '{graduation,auto_issue}') is distinct from 'false'::jsonb
           and (b.status = 'finished'
                or (b.status = 'active'
                    and not exists (select 1 from st_missions m
                                     where m.batch_id = b.id and (m.live_at is null or m.live_at > now()))))
           and (b.status = 'active'
                or exists (select 1 from st_missions m
                            where m.batch_id = b.id and m.live_at > now() - make_interval(days => ${FINISHED_DAYS})))
         order by b.created_at limit 2000`,
    )
    let given = 0
    for (const b of batches) given += await afterChange(env, b.id)
    return given
  } catch (err) {
    const d = describeError(err)
    log.error({ code: d.code, message: d.message }, 'success: the certificate sweep could not run')
    return 0
  }
}

// ── Reading a certificate ──────────────────────────────────────────────

/** A certificate with what drawing it needs: the batch's design and the studio's name. */
export interface CertificateFull {
  id: string
  company_id: string
  batch_id: string
  member_id: string
  member_name: string
  member_removed: boolean
  number: string
  code: string
  name: string
  program_name: string
  batch_name: string
  issued_at: string
  name_fixes: number
  name_before: string | null
  revoked_at: string | null
  /** Why it was taken back and by whom, for the studio alone: never in what a student or the check page is sent. */
  revoke_reason: string | null
  revoked_by_name: string | null
  design: unknown
  studio: string
}

/** `from` and the columns of a CertificateFull; add your own `where`. The studio's name as on what it sends (lib/studio-brand.ts). */
export const CERTIFICATE_FROM = (sql: TransactionSql) => sql`
  select c.id, c.company_id, c.batch_id, c.member_id, m.name as member_name, (m.archived_at is not null) as member_removed,
         c.number, c.code, c.name, c.program_name, c.batch_name, c.issued_at, c.name_fixes, c.name_before, c.revoked_at,
         c.revoke_reason, nullif(trim(ru.name), '') as revoked_by_name,
         b.certificate as design, coalesce(nullif(trim(co.display_name), ''), co.name) as studio
    from st_certificates c
    join st_members m on m.id = c.member_id
    join st_batches b on b.id = c.batch_id
    join companies co on co.id = c.company_id
    left join users ru on ru.user_id = c.revoked_by`

/** Where anyone can check a certificate: the app's own address and the code. */
export const verifyUrl = (env: Pick<Env, 'APP_URL'>, code: string): string =>
  `${(env.APP_URL || 'https://studioautopilot.in').replace(/\/+$/, '')}/c/${code}`

/** Everything a screen needs to draw one certificate. Never a phone, an email or a score. */
export function certificateDoc(env: Pick<Env, 'APP_URL'>, c: CertificateFull): StCertificateDoc {
  return {
    certificate: { id: c.id, number: c.number, code: c.code, name: c.name, issued_at: c.issued_at, revoked_at: c.revoked_at },
    program_name: c.program_name,
    batch_name: c.batch_name,
    studio: c.studio,
    verify_url: verifyUrl(env, c.code),
    design: certificateDesign(c.design),
  }
}

/**
 * A certificate in the admin's list. `name_before` only when the student
 * changed the name themselves; why it was taken back, and by whom, only
 * while it is.
 */
export function certificateRow(c: CertificateFull): StCertificateRow {
  return {
    id: c.id,
    number: c.number,
    code: c.code,
    name: c.name,
    issued_at: c.issued_at,
    revoked_at: c.revoked_at,
    member_id: c.member_id,
    member_name: c.member_name,
    name_before: c.name_fixes > 0 ? c.name_before : null,
    revoke_reason: c.revoked_at ? c.revoke_reason : null,
    revoked_by_name: c.revoked_at ? c.revoked_by_name : null,
  }
}

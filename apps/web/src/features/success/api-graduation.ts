import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  stBatchDryRun,
  stCertificateDoc,
  stCertificateDocs,
  stCertificateRow,
  stImportResult,
  stIssueReadyResult,
  stMember,
  stQueueItem,
  stSyncResult,
  z,
} from '@ipc/contracts'
import type { StCertificateDesign, StCertificateDoc, StReminderSwitches, StReminderWords, StSettings } from '@ipc/contracts'
import { callApi } from '@/shared/api/client'
import { adminKeys, asRead } from './api'

/**
 * Graduation, certificates and the student list, studio side (0344): the
 * calls Students, Settings and the certificate designer make that are not in
 * `api.ts`. Every write refreshes the whole tracker through `adminKeys.all`,
 * as the writes there do.
 */

// What a write answers is not read: the lists are asked again.
const done = z.unknown()

export const graduationKeys = {
  /** Under `adminKeys.members`, so anything that refreshes the students refreshes this too. */
  students: (batchId: string) => [...adminKeys.members(batchId), 'with-removed'] as const,
  certificates: (batchId: string) => ['success-admin', 'certificates', batchId] as const,
  doc: (certificateId: string) => ['success-admin', 'certificate-doc', certificateId] as const,
  sends: (batchId: string) => ['success-admin', 'student-sends', batchId] as const,
}

const studentList = stMember.array()
const sendList = stQueueItem.array()
const certificateList = stCertificateRow.array()
// A kept answer is read through its contract again (`asRead`): one function a list, made once.
const read = {
  students: asRead(studentList),
  sends: asRead(sendList),
  certificates: asRead(certificateList),
  doc: asRead(stCertificateDoc),
}

function useWrite<V, T extends z.ZodTypeAny>(fn: (v: V) => Promise<z.infer<T>>) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: fn,
    onSuccess: () => qc.invalidateQueries({ queryKey: adminKeys.all }),
  })
}

// ── Students ───────────────────────────────────────────────────────────

/** Every student of the batch, the removed ones too (`removed_at` set): one list for the tab and its "2 removed" line. */
export const useStudents = (batchId: string) =>
  useQuery({
    queryKey: graduationKeys.students(batchId),
    queryFn: () => callApi(`/success/batches/${batchId}/members?removed=1`, { responseSchema: studentList }),
    select: read.students,
  })

export interface StudentBody {
  name?: string
  phone?: string
  /** Left out = left alone; null clears it. */
  email?: string | null
  paid?: boolean
  /** true removes, false brings back. */
  archived?: boolean
  /**
   * true stops WhatsApp reminders to this student's number, false allows them again (0349).
   * Sent only once `useReminders` has answered: an older server would drop it and say "saved".
   */
  no_reminders?: boolean
}

export const useAddStudent = () =>
  useWrite((v: { batchId: string; name: string; phone: string; email: string | null; paid: boolean }) =>
    callApi(`/success/batches/${v.batchId}/members`, {
      method: 'POST',
      body: { name: v.name, phone: v.phone, email: v.email, paid: v.paid },
      responseSchema: done,
    }),
  )

export const useEditStudent = () =>
  useWrite((v: { id: string } & StudentBody) => {
    const { id, ...body } = v
    return callApi(`/success/members/${id}`, { method: 'PATCH', body, responseSchema: done })
  })

export const useImportStudents = () =>
  useWrite((v: { batchId: string; text: string }) =>
    callApi(`/success/batches/${v.batchId}/members/import`, {
      method: 'POST',
      body: { text: v.text },
      responseSchema: stImportResult,
    }),
  )

/** Every send of the batch, for one student's drawer: which assignments they have sent, and how each stands. */
export const useBatchSends = (batchId: string, enabled: boolean) =>
  useQuery({
    queryKey: graduationKeys.sends(batchId),
    enabled,
    staleTime: 30_000,
    queryFn: () => callApi(`/success/batches/${batchId}/submissions?which=all`, { responseSchema: sendList }),
    select: read.sends,
  })

// ── Certificates ───────────────────────────────────────────────────────

export const certificatesQuery = (batchId: string, enabled = true) =>
  queryOptions({
    queryKey: graduationKeys.certificates(batchId),
    enabled,
    queryFn: () => callApi(`/success/batches/${batchId}/certificates`, { responseSchema: certificateList }),
    select: read.certificates,
  })
export const useCertificates = (batchId: string, enabled = true) => useQuery(certificatesQuery(batchId, enabled))

/** Everything needed to draw one certificate. */
export const useCertificateDoc = (certificateId: string | null) =>
  useQuery({
    queryKey: graduationKeys.doc(certificateId ?? ''),
    enabled: !!certificateId,
    queryFn: () => callApi(`/success/certificates/${certificateId}/doc`, { responseSchema: stCertificateDoc }),
    select: read.doc,
  })

/** Every certificate of the batch that stands, for "Download all certificates". Asked on the press, not kept. */
export const fetchCertificateDocs = async (batchId: string): Promise<StCertificateDoc[]> => {
  // The design comes once for the batch; each certificate gets it back here.
  const r = await callApi(`/success/batches/${batchId}/certificates/docs`, { responseSchema: stCertificateDocs })
  return r.docs.map((d) => ({ ...d, design: r.design }))
}

/** Give one student their certificate by hand, whatever the rule says; `name` = as it is printed. */
export const useIssueCertificate = () =>
  useWrite((v: { memberId: string; name?: string }) =>
    callApi(`/success/members/${v.memberId}/certificate`, {
      method: 'POST',
      body: v.name ? { name: v.name } : {},
      responseSchema: done,
    }),
  )

/** Correct the printed name, take a certificate back (with why), or give it back. */
export const usePatchCertificate = () =>
  useWrite((v: { id: string; name?: string; revoked?: boolean; reason?: string | null }) => {
    const { id, ...body } = v
    return callApi(`/success/certificates/${id}`, { method: 'PATCH', body, responseSchema: done })
  })

/** "Give their certificates": everyone who is ready, or only those marked paid. */
export const useIssueReady = () =>
  useWrite((v: { batchId: string; include_unpaid: boolean }) =>
    callApi(`/success/batches/${v.batchId}/certificates/issue-ready`, {
      method: 'POST',
      body: { include_unpaid: v.include_unpaid },
      responseSchema: stIssueReadyResult,
    }),
  )

// ── The batch ──────────────────────────────────────────────────────────

/** What a Settings section may change. Only the keys present are sent, so nothing else is touched. */
export interface BatchPatch {
  name?: string
  program_id?: string
  status?: 'draft' | 'active' | 'finished' | 'archived'
  settings?: StSettings
  paid_sheet_url?: string | null
  paid_sheet_map?: { name: number; phone: number; email: number; paid: number } | null
  open_signin?: boolean
  zoom_meeting_id?: string | null
  join_url?: string | null
  certificate?: StCertificateDesign
  /** Which reminders go by themselves (0349). Sent only once `useReminders` has answered, for a Wasender number. */
  reminders?: StReminderSwitches
  /** What the reminders say (0352). Sent only when the batch came with its words. */
  reminder_words?: StReminderWords
}

/**
 * What a save answers beyond "ok", read only when it is there (an older
 * server answers `{ ok }` alone): the sentence of the sheet read that a save
 * of the columns sets off, and how many certificates the save gave.
 */
const saveAnswer = z
  .object({ sync: stSyncResult.nullish().catch(null), issued: z.number().int().nullish().catch(null) })
  .transform((v) => ({ sync: v.sync ?? null, issued: v.issued ?? 0 }))
export type SaveAnswer = z.infer<typeof saveAnswer>

export const useSaveBatch = () =>
  useWrite((v: { id: string; patch: BatchPatch }) =>
    callApi(`/success/batches/${v.id}`, { method: 'PATCH', body: v.patch, responseSchema: saveAnswer }),
  )

/** Saves nothing: what saving this would set off at once (certificates given, files removed). */
export const dryRunBatch = (id: string, patch: BatchPatch) =>
  callApi(`/success/batches/${id}`, {
    method: 'PATCH',
    body: { ...patch, dry: true },
    responseSchema: stBatchDryRun,
  })

/** A new join link or a new list address; the old one stops working at once. */
export const useNewKey = () =>
  useWrite((v: { batchId: string; which: 'join' | 'ingest' }) =>
    callApi(`/success/batches/${v.batchId}/keys`, {
      method: 'POST',
      body: { which: v.which },
      responseSchema: done,
    }),
  )

/** Read the Google Sheet now; the answer is the sentence to show ("84 students · 5 new · 3 rows skipped…"). */
export const useSyncSheet = () =>
  useWrite((batchId: string) =>
    callApi(`/success/batches/${batchId}/sheet/sync`, { method: 'POST', responseSchema: stSyncResult }),
  )

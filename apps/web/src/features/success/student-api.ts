import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { stCertificateDoc, stJoinInfo, stLeaders, stSignInResponse, stStudentState, stVerify, z, type StStudentState, type StStudentSubmission } from '@ipc/contracts'
import { ApiError } from '@/shared/api/client'
import { config } from '@/shared/config'
import { W } from './student/words'

/**
 * The student app's own small client (0324). A student is not signed in to
 * the studio: their token is their own, kept on their phone and sent as a
 * Bearer header to /public/success. The studio's screens are in `api.ts` and
 * `api-work.ts`.
 *
 * Every request says which client it is (0344, rule 12): the website updates
 * before the API, and an API that knows this header answers in the new words
 * (`live`, `pending`, `before`); one that does not is an old one, and the
 * screens then hide what it cannot know (see `serverIsOld`).
 */
const CLIENT = { 'X-Success-Client': '2' } as const

// ── What is kept on the phone ──────────────────────────────────────────

const TOKEN_KEY = 'success-student-token'
const TITLE_KEY = 'success-app-title'
const JOIN_KEY = 'success-join-code'
const JOINED_KEY = 'success-join-in'

const read = (key: string): string | null => {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
const write = (key: string, value: string | null): void => {
  try {
    if (value) localStorage.setItem(key, value)
    else localStorage.removeItem(key)
  } catch {
    /* a private window: nothing is kept */
  }
}

export const studentToken = (): string | null => read(TOKEN_KEY)

/** When storage is blocked, the token still lives for this tab. */
let memoryToken: string | null = null
export const currentToken = (): string | null => studentToken() ?? memoryToken

export function setStudentToken(token: string | null): void {
  write(TOKEN_KEY, token)
  memoryToken = token
}

/** The title the student app last showed on this phone, for the sign-in page. */
export const lastAppTitle = (): string => read(TITLE_KEY) || 'Success Tracker'
export const rememberAppTitle = (title: string): void => write(TITLE_KEY, title)

/**
 * The join code (`/success?j=`, 0344) of the batch this phone last signed in
 * to, so the plain address still means that batch when the sign-in has run
 * out. Kept only by a sign-in that worked (`keepSignIn`) and dropped on
 * sign-out: a link that was merely opened leaves nothing behind.
 */
export const joinCode = (): string | null => read(JOIN_KEY)
export const rememberJoinCode = (code: string | null): void => write(JOIN_KEY, code)
/** The code this phone's sign-in was made with: the same link opened again goes straight in. */
export const signedInWith = (): string | null => read(JOINED_KEY)
export const setSignedInWith = (code: string | null): void => write(JOINED_KEY, code)

/** A sign-in that worked: its token, and the join code it was made with (none at the plain address). */
export function keepSignIn(token: string, code: string | null): void {
  setStudentToken(token)
  setSignedInWith(code)
  rememberJoinCode(code)
}

// ── Calls ──────────────────────────────────────────────────────────────

// Every sentence a student reads is in `student/words.ts`, these too.
const OFFLINE = W.common.offline

const errorOf = (json: unknown, fallback: string): string =>
  typeof json === 'object' && json && 'error' in json && typeof (json as { error: unknown }).error === 'string' ? (json as { error: string }).error : fallback

/**
 * An API from before 0344 does not know the client header, and a browser
 * then refuses the whole request before it is sent (the pre-flight fails,
 * which looks like no network). So a request that could not be made is tried
 * once more without the header, and for the next two minutes the header is
 * left off: the app keeps working against the old API in the old words.
 *
 * A request that simply dropped (a change of network) looks the same, and
 * the API is then the new one. So without the header the address says which
 * client this is (`plainPath`): an old API ignores that, and the new one
 * still answers in the new words.
 */
const PLAIN_KEY = 'success-plain-until'
let plainUntil = (() => {
  try {
    return Number(sessionStorage.getItem(PLAIN_KEY)) || 0
  } catch {
    return 0
  }
})()
const sayClient = (): boolean => Date.now() >= plainUntil
const wentPlain = (): void => {
  plainUntil = Date.now() + 120_000
  try {
    // Kept for the tab, so a page reload inside the two minutes does not ask the refused way again.
    sessionStorage.setItem(PLAIN_KEY, String(plainUntil))
  } catch {
    /* kept in memory only */
  }
}

/** The same request with the client said in its address, where a header cannot be sent. */
export const plainPath = (path: string): string => `${path}${path.includes('?') ? '&' : '?'}client=${CLIENT['X-Success-Client']}`

async function studentCall<T extends z.ZodTypeAny>(
  path: string,
  schema: T,
  init: { method?: string; body?: unknown; anonymous?: boolean; once?: boolean } = {},
): Promise<z.infer<T>> {
  const token = init.anonymous ? null : currentToken()
  const ask = (client: boolean) =>
    fetch(`${config.apiBaseUrl}/public/success${client ? path : plainPath(path)}`, {
      method: init.method ?? 'GET',
      headers: {
        ...(client ? CLIENT : {}),
        ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: init.body === undefined ? null : JSON.stringify(init.body),
      signal: AbortSignal.timeout(20_000),
    })
  let res: Response
  const client = sayClient()
  try {
    res = await ask(client)
  } catch (first) {
    // Only a request that never left (a TypeError), never one that timed out or may have arrived and must not be made twice.
    if (!client || init.once || !(first instanceof TypeError)) throw new ApiError(0, OFFLINE)
    try {
      res = await ask(false)
      wentPlain()
    } catch {
      throw new ApiError(0, OFFLINE)
    }
  }
  const json: unknown = await res.json().catch(() => ({}))
  if (!res.ok) throw new ApiError(res.status, errorOf(json, W.common.wrong))
  return schema.parse(json)
}

export interface SignInInput {
  phone: string
  batchId?: string | undefined
  name?: string | undefined
  join?: string | null | undefined
}

export const studentSignIn = (v: SignInInput) =>
  studentCall('/sign-in', stSignInResponse, {
    method: 'POST',
    anonymous: true,
    body: { phone: v.phone, batch_id: v.batchId ?? null, name: v.name ?? null, join: v.join ?? null },
  })

/**
 * A sign-in with the remembered join code. A code the server answers "nobody"
 * to (404) is forgotten and the sign-in tried once without it: a number that
 * is in another batch still gets in. `keep`: the person opened a link just
 * now -- that is about its batch, so there is no second try (it would sign
 * them in, or join them, somewhere they did not ask for).
 */
export async function signInWithCode<R>(send: (join: string | null) => Promise<R>, join: string | null, forget: () => void, keep = false): Promise<R> {
  try {
    return await send(join)
  } catch (e) {
    if (!join || keep || !(e instanceof ApiError) || e.status !== 404) throw e
    forget()
    return send(null)
  }
}

/**
 * The batch of a join link, before a number is sent under it: as already
 * read, or read now. A number goes out only for a link that is a batch's. To
 * the server a code no batch has is no code at all, so a number sent with
 * one would be answered as at the plain address, with whatever batch that
 * takes -- on a link that was sent for another. `dead`: nobody's link (the
 * screen says so). `failed`: it could not be read just now, in words to show.
 */
export async function linkBatch<B>(
  known: B | undefined,
  read: () => Promise<{ data: B | undefined; error: unknown }>,
): Promise<{ batch: B } | { dead: true } | { failed: string }> {
  if (known) return { batch: known }
  const r = await read()
  if (r.data) return { batch: r.data }
  if (r.error instanceof ApiError && r.error.status === 404) return { dead: true }
  return { failed: r.error instanceof ApiError ? r.error.message : W.common.wrong }
}

/** Whose batch a join link opens, for the first screen. 404: the link is no batch's any more. */
export const studentJoinInfo = (code: string) => studentCall(`/join/${encodeURIComponent(code)}`, stJoinInfo, { anonymous: true })

export function useJoinInfo(code: string | null) {
  return useQuery({
    queryKey: ['session', 'success-join', code],
    queryFn: () => studentJoinInfo(code!),
    enabled: !!code,
    staleTime: 5 * 60_000,
    retry: (n, e) => !(e instanceof ApiError && e.status >= 400 && e.status < 500) && n < 2,
  })
}

export async function studentSignOut(): Promise<void> {
  await studentCall('/sign-out', z.object({ ok: z.boolean() }), { method: 'POST' }).catch(() => undefined)
  setStudentToken(null)
  setSignedInWith(null)
  // Signing out is "someone else may use this phone": the plain address means no batch again.
  rememberJoinCode(null)
}

/** Keyed under 'session' so the device's query cache never keeps a student's data. */
export const studentKeys = {
  all: ['session', 'success-student'] as const,
  me: ['session', 'success-student', 'me'] as const,
  leaders: (scope: 'batch' | 'all') => ['session', 'success-student', 'leaders', scope] as const,
  certificate: ['session', 'success-student', 'certificate'] as const,
}

const notRefused = (n: number, e: unknown) => !(e instanceof ApiError && (e.status === 401 || e.status === 404 || e.status === 410)) && n < 2

/** How long a check has been running: from the newest send still being checked. Null when none is. */
export function checkingAge(s: Pick<StStudentState, 'assignments'> | undefined, now: number): number | null {
  const sent = (s?.assignments ?? [])
    .filter((a) => a.submission?.status === 'ai_checking' || a.submission?.status === 'submitted')
    .map((a) => new Date(a.submission!.submitted_at).getTime())
  return sent.length ? Math.max(0, now - Math.max(...sent)) : null
}

/** A check that has run this long is no longer watched: the result is there the next time the app is opened. */
export const CHECK_WATCH_MS = 3 * 60_000

/**
 * When to look at the server again by itself, in ms (false = not at all).
 * While a send is being checked: every 4 s at first, then slower, and after
 * three minutes not at all (a check that died is run again by the server's
 * hourly pass; asking every 4 s for an hour used up the address's allowance).
 * When a live class starts within six hours: at its start, so "Live now"
 * shows by itself. While one is on: every five minutes.
 */
export function nextLook(s: Pick<StStudentState, 'assignments' | 'missions' | 'graduation'> | undefined, now: number): number | false {
  if (!s) return false
  const waits: number[] = []
  const age = checkingAge(s, now)
  if (age !== null && age < CHECK_WATCH_MS) waits.push(age < 20_000 ? 4000 : age < 60_000 ? 8000 : age < 120_000 ? 15_000 : 30_000)
  // Everything met and no certificate yet: it is given within moments.
  const g = s.graduation
  if (g.rule !== '' && g.needed > 0 && g.left === 0 && g.blocked === null && !g.certificate) waits.push(30_000)
  for (const m of s.missions) {
    if (m.state === 'live') waits.push(5 * 60_000)
    else if ((m.state === 'next' || m.state === 'later') && m.live_at) {
      const until = new Date(m.live_at).getTime() - now
      if (until > -60_000 && until < 6 * 3_600_000) waits.push(Math.max(5000, until + 3000))
    }
  }
  return waits.length ? Math.min(...waits) : false
}

export function useStudentState() {
  return useQuery({
    queryKey: studentKeys.me,
    queryFn: () => studentCall('/me', stStudentState),
    enabled: !!currentToken(),
    refetchInterval: (q) => nextLook(q.state.data, Date.now()),
    // A student opens the app once or twice a week: coming back to it asks again (at most every 30 s).
    refetchOnWindowFocus: true,
    retry: notRefused,
  })
}

export function useStudentLeaders(scope: 'batch' | 'all', enabled = true) {
  return useQuery({
    queryKey: studentKeys.leaders(scope),
    queryFn: () => studentCall(`/leaders?scope=${scope}`, stLeaders),
    enabled: enabled && !!currentToken(),
    retry: notRefused,
  })
}

// ── The certificate (0344) ─────────────────────────────────────────────

/** Everything needed to draw the student's own certificate. 404: none yet. 410: taken back. */
export function useStudentCertificate(enabled: boolean) {
  return useQuery({
    queryKey: studentKeys.certificate,
    queryFn: () => studentCall('/certificate', stCertificateDoc),
    enabled: enabled && !!currentToken(),
    staleTime: 5 * 60_000,
    retry: notRefused,
  })
}

/** The student corrects the spelling of their own name on the certificate, once. */
export function useFixCertificateName() {
  const qc = useQueryClient()
  return useMutation({
    // Once only on the server, so never sent twice by itself.
    mutationFn: (name: string) => studentCall('/certificate/name', z.unknown(), { method: 'POST', body: { name }, once: true }),
    // The page says what went wrong beside the box.
    meta: { silent: true },
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: studentKeys.certificate }), qc.invalidateQueries({ queryKey: studentKeys.me })]),
  })
}

/** The public "is this certificate real?" answer. No sign-in, and none is sent. */
export const verifyCertificate = (code: string) => studentCall(`/verify/${encodeURIComponent(code)}`, stVerify, { anonymous: true })

export function useVerifyCertificate(code: string) {
  return useQuery({
    queryKey: ['session', 'success-verify', code],
    queryFn: () => verifyCertificate(code),
    enabled: !!code,
    staleTime: 60_000,
    retry: (n, e) => !(e instanceof ApiError && e.status >= 400 && e.status < 500) && n < 2,
  })
}

/** One of the student's own sent files, whole (for "Keep these" on a send-again). */
export async function fetchStudentFile(id: string, signal?: AbortSignal): Promise<Blob> {
  let res: Response
  try {
    res = await fetch(`${config.apiBaseUrl}/public/success/files/${id}`, {
      headers: { Authorization: `Bearer ${currentToken() ?? ''}` },
      ...(signal ? { signal } : {}),
    })
  } catch {
    throw new ApiError(0, OFFLINE)
  }
  if (!res.ok) throw new ApiError(res.status, W.common.fileNotOpened)
  return res.blob()
}

// ── Sending an assignment ──────────────────────────────────────────────

export interface SendInput {
  assignmentId: string
  photos: File[]
  links: string[]
  note: string
  /** One per press of Send, and the same again on a retry: the server never counts one send twice (0344). */
  sendId: string
}

export interface SendProgress {
  loaded: number
  total: number
  /** Every byte is up; the server is saving it. */
  uploaded: boolean
}

/** The upload stopped moving, or the reply never came. Nothing is lost: the same send can be tried again. */
export class SendStalled extends ApiError {
  constructor() {
    super(0, W.send.slow)
    this.name = 'SendStalled'
  }
}

export const STALL_MS = 60_000
export const REPLY_MS = 120_000

/**
 * The watchdog of a send. A send is never cut off for taking long -- on weak
 * data ten photos take minutes -- only when no bytes have moved for a minute,
 * or when everything is up and no reply has come for two.
 */
export function stallWatch(onStall: () => void, stallMs = STALL_MS, replyMs = REPLY_MS) {
  let timer: ReturnType<typeof setTimeout> | null = null
  let last = -1
  const arm = (ms: number) => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(onStall, ms)
  }
  arm(stallMs)
  return {
    /** Bytes sent so far: the clock starts again only when the number has grown. */
    moved(loaded: number) {
      if (loaded <= last) return
      last = loaded
      arm(stallMs)
    },
    uploaded() {
      arm(replyMs)
    },
    stop() {
      if (timer) clearTimeout(timer)
      timer = null
    },
  }
}

/** Send an assignment. XHR, not fetch, so the big button can show how far the upload has got. */
export function sendAssignment(v: SendInput, onProgress: (p: SendProgress) => void, client = sayClient()): Promise<{ status: 'ai_checking' | 'needs_review' }> {
  return new Promise((resolve, reject) => {
    const form = new FormData()
    form.append('send_id', v.sendId)
    for (const p of v.photos) form.append('photos', p, p.name)
    for (const l of v.links) form.append('links', l)
    if (v.note.trim()) form.append('note', v.note.trim())
    const xhr = new XMLHttpRequest()
    xhr.open('POST', `${config.apiBaseUrl}/public/success/assignments/${v.assignmentId}/submit`)
    if (client) xhr.setRequestHeader('X-Success-Client', CLIENT['X-Success-Client'])
    const token = currentToken()
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`)
    let stalled = false
    let started = false
    const watch = stallWatch(() => {
      stalled = true
      xhr.abort()
    })
    let total = v.photos.reduce((n, p) => n + p.size, 0)
    xhr.upload.onprogress = (e) => {
      started = true
      watch.moved(e.loaded)
      if (e.lengthComputable) total = e.total
      onProgress({ loaded: Math.min(e.loaded, total), total, uploaded: false })
    }
    xhr.upload.onload = () => {
      started = true
      watch.uploaded()
      onProgress({ loaded: total, total, uploaded: true })
    }
    xhr.onload = () => {
      watch.stop()
      let json: unknown = {}
      try {
        json = JSON.parse(xhr.responseText)
      } catch {
        json = {}
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve({ status: (json as { status?: string }).status === 'needs_review' ? 'needs_review' : 'ai_checking' })
        return
      }
      reject(new ApiError(xhr.status, errorOf(json, W.send.failed)))
    }
    xhr.onerror = () => {
      watch.stop()
      // Refused before a byte left, with the client header on: an old API. Once more without it (see `studentCall`).
      if (client && !started) {
        sendAssignment(v, onProgress, false).then((r) => {
          wentPlain()
          resolve(r)
        }, reject)
        return
      }
      reject(new ApiError(0, OFFLINE))
    }
    xhr.onabort = () => {
      watch.stop()
      reject(stalled ? new SendStalled() : new ApiError(0, OFFLINE))
    }
    xhr.send(form)
  })
}

/**
 * The student's state with a send written into it at once, so no screen says
 * "Send" for something just sent while the fresh state is still on its way
 * (or never arrives, on weak data). The files and the counts come with the
 * next read.
 */
export function withSend(s: StStudentState, v: Pick<SendInput, 'assignmentId' | 'links' | 'note' | 'sendId'>, status: 'ai_checking' | 'needs_review', nowIso: string): StStudentState {
  return {
    ...s,
    assignments: s.assignments.map((a) => {
      if (a.id !== v.assignmentId) return a
      const was = a.submission
      const sub: StStudentSubmission = {
        // The send's own id until the server's row arrives: a screen can tell "written here" from "read back".
        id: v.sendId,
        status,
        files: [],
        links: v.links,
        note: v.note.trim() || null,
        submitted_at: nowIso,
        first_submitted_at: was?.first_submitted_at ?? nowIso,
        on_time: was?.on_time ?? true,
        attempts: (was?.attempts ?? 0) + 1,
        link_checks: [],
        ai_score: null,
        ai_checks: [],
        ai_summary: null,
        ai_checked_at: null,
        reviewed_by_name: null,
        reviewed_at: null,
        review_note: null,
        decided_at: null,
        files_removed: null,
      }
      return { ...a, submission: sub }
    }),
  }
}

export function useSendAssignment() {
  const qc = useQueryClient()
  const [progress, setProgress] = useState<SendProgress | null>(null)
  const m = useMutation({
    mutationFn: (v: SendInput) => {
      setProgress({ loaded: 0, total: v.photos.reduce((n, p) => n + p.size, 0), uploaded: false })
      return sendAssignment(v, setProgress)
    },
    // The page says what went wrong under the button, with Try again: no toast on top of it.
    meta: { silent: true },
    onSuccess: (r, v) => {
      qc.setQueryData<StStudentState>(studentKeys.me, (s) => (s ? withSend(s, v, r.status, new Date().toISOString()) : s))
      // Not waited for: "Sent" shows at once, and the counts follow when the fresh state lands.
      void qc.invalidateQueries({ queryKey: studentKeys.me })
    },
    onError: (e) => {
      // Their sign-in has ended: reading the state again takes them to the sign-in page, and back here after it.
      if (e instanceof ApiError && e.status === 401) void qc.invalidateQueries({ queryKey: studentKeys.me })
    },
  })
  return { ...m, progress }
}

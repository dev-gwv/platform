import { sign, verify } from 'hono/jwt'
import type { AuthContext, Env } from '../context'

/**
 * Frameline, the gallery add-on (0261): its own app on Cloudflare, where the
 * studio uploads a project's photos and guests open them with the PIN.
 *
 * Studio AutoPilot speaks to it with tokens it signs itself, using the secret
 * both servers hold (FRAMELINE_SECRET here, STUDIOAUTOPILOT_SECRET there):
 *   - 'sso' tokens ride in the link "Open gallery" opens, and sign the person
 *     into Frameline as themselves;
 *   - 'api' tokens go server to server to make or read a project's gallery.
 * Each is good for one minute and once only (Frameline spends its jti), so a
 * link left in a browser history is worth nothing.
 *
 * Billing is Frameline's: a studio pays for the add-on from Frameline's own
 * wallet. Nothing here checks or charges for it.
 */

/** Frameline's issuer check: these tokens are ours and only ours. */
const ISSUER = 'studioautopilot'
const LIFETIME_SEC = 60
const TIMEOUT_MS = 10_000
/** Reading a big Drive pick and starting its import: Frameline asks Google about every photo picked. */
const DRIVE_TIMEOUT_MS = 25_000

/** Both settings, or the add-on is not connected. */
export function framelineConnected(env: Pick<Env, 'FRAMELINE_API_URL' | 'FRAMELINE_SECRET'>): boolean {
  return !!env.FRAMELINE_API_URL && !!env.FRAMELINE_SECRET && env.FRAMELINE_SECRET.length >= 32
}

const base = (env: Env) => env.FRAMELINE_API_URL!.replace(/\/+$/, '')

/** Just the call this file makes, so a test can stand in for it. */
export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>

/** Who the person is, as Frameline is told it. */
export interface FramelinePerson {
  auth: Pick<AuthContext, 'userId' | 'companyId' | 'isOwner' | 'displayName' | 'email'>
  companyName: string
  /**
   * Only when this login's inbox is proven (`auth.users.email_proven_at`:
   * the confirmation link, a password reset or Google), never from
   * `email_verified`, which a studio sets on any team login it makes. Team
   * logins may carry any email at all, so Frameline matches by email only on
   * this word, and gives everyone else a placeholder address instead.
   */
  emailVerified: boolean
  /**
   * What the studio's plan covers in Frameline (0307, `gallery_cover`): Google Drive galleries, up to `photos`
   * kept, until `until`. null: nothing (Starter). Left out: not read, so Frameline keeps what it was told last.
   */
  cover?: FramelineCover | null
}

export interface FramelineCover {
  plan: string
  /** ISO time. */
  until: string
  photos: number
}

/**
 * Pure apart from the clock and the random jti, so the claims are tested.
 *
 * The owner sets the studio up in Frameline (the add-on's wallet is theirs);
 * everyone else Studio AutoPilot lets open a gallery joins as an editor.
 */
export function framelineClaims(p: FramelinePerson, purpose: 'sso' | 'api', to?: string) {
  const now = Math.floor(Date.now() / 1000)
  return {
    iss: ISSUER,
    aud: 'frameline',
    sub: p.auth.userId,
    jti: crypto.randomUUID(),
    iat: now,
    exp: now + LIFETIME_SEC,
    purpose,
    cid: p.auth.companyId,
    // Frameline names a new studio from this, and only for the owner; an owner
    // whose name could not be read is stopped before any call (nameMissing).
    // The placeholder is for everyone else, who can never set a studio up.
    cname: p.companyName.trim().slice(0, 160) || 'Studio',
    name: p.auth.displayName.slice(0, 120),
    email: p.auth.email.slice(0, 254),
    email_verified: p.emailVerified,
    role: p.auth.isOwner ? 'owner' : 'editor',
    ...(to ? { to } : {}),
    ...(p.cover !== undefined ? { cover: p.cover } : {}),
  }
}

export function framelineToken(env: Env, p: FramelinePerson, purpose: 'sso' | 'api', to?: string): Promise<string> {
  return sign(framelineClaims(p, purpose, to), env.FRAMELINE_SECRET!, 'HS256')
}

/** The link "Open gallery" opens: one minute, once. */
export async function framelineSignInUrl(env: Env, p: FramelinePerson, to?: string): Promise<string> {
  const token = await framelineToken(env, p, 'sso', to)
  return `${base(env)}/v1/integrations/studioautopilot/sso?token=${encodeURIComponent(token)}`
}

/** A project's gallery, as Frameline reports it. */
export interface FramelineGallery {
  projectId: string
  eventId: string
  shortId: string
  name: string
  status: string
  photoCount: number
  galleryUrl: string
  pin: string | null
  /** The couple-and-family PIN; only when guests see just their own photos and the studio set one. */
  fullAccessPin?: string | null
  facePrivacy?: boolean
  expiresAt?: string
  visits?: number
  /** Signed-up guests; only on the single-gallery read. */
  guests?: number
  /** Where its full-size photos go: Frameline, or the studio's Google Drive. */
  originalsIn?: 'frameline' | 'drive'
  /** The kind of gallery: from Google Drive only, or uploaded only; null takes either. Missing from an older Frameline. */
  photosFrom?: 'drive' | 'computer' | null
  adminPath: string
  /** Frameline's Import from Google Drive window for this gallery (a sign-in `to`). */
  importPath?: string
  createdAt: string
}

/** Google Drive in Frameline for this studio. Connecting, picking and importing all happen in Frameline. */
export interface FramelineDrive {
  available: boolean
  importAvailable: boolean
  connected: boolean
  needsReconnect: boolean
  email: string | null
  defaultForNewEvents: boolean
  /** Frameline's Google Drive settings page (a sign-in `to`). */
  settingsPath: string
  /** Full-size photos always stay in the studio's Drive (no Frameline plan of its own); missing from an older Frameline. */
  only?: boolean
}

/** Frameline's Drive answer as the contracts carry it; null from a Frameline that does not say. */
export function driveOut(d: FramelineDrive | undefined | null) {
  if (!d) return null
  return {
    available: d.available,
    import_available: d.importAvailable,
    connected: d.connected,
    needs_reconnect: d.needsReconnect,
    email: d.email,
    default_for_new: d.defaultForNewEvents,
    only: d.only ?? false,
  }
}

/** The Frameline studio joined to this company, for Settings. */
export interface FramelineStudio {
  linked: boolean
  studioName: string | null
  plan: string | null
  validTill: string | null
  walletRupees: number | null
  photosUsed: number | null
  photosLimit: number | null
  galleries: number
  adminUrl: string
  /** Since Frameline's Drive work (30 Oct); missing from an older Frameline. */
  drive?: FramelineDrive
  /** What our plan covers there, and how much is used (Frameline 17 Nov); missing from an older Frameline. */
  cover?: { plan: string; until: string; photos: number; used: number; active: boolean } | null
  /** The Frameline plan the team gave it, apart from our cover; missing from an older Frameline. */
  ownPlan?: { plan: string; until: string } | null
}

/**
 * Deliberately not a thrown error, like lib/ai.ts: every caller decides what
 * the studio is told. 'owner_first' is Frameline saying only the owner may set
 * the studio up; 'missing' is a project whose gallery Frameline does not have
 * (never made, or deleted there); 'misconfigured' is a refusal that trying
 * again will not fix (the two secrets differ, Frameline is not set up for us,
 * or the address is wrong); 'refused' and 'unreachable' may pass; 'no_name' is
 * an owner whose studio name could not be read, so nothing was sent;
 * 'drive_off' is Google Drive not connected (or no longer let in) in
 * Frameline when something needs it; 'full' is Frameline's plan or the
 * gallery with no room for what was asked (402).
 */
export type FramelineFailure = 'not_connected' | 'owner_first' | 'missing' | 'misconfigured' | 'refused' | 'unreachable' | 'no_name' | 'drive_off' | 'full'
/** `detail` is Frameline's own sentence for a refusal (a plan with no room says how much is left). */
export type FramelineResult<T> = { ok: true; data: T } | { ok: false; kind: FramelineFailure; status: number; detail?: string }

/**
 * The owner's first call makes their Frameline studio, named from the company:
 * never send it without the name (it used to make a studio called "Studio").
 */
export const nameMissing = (p: FramelinePerson) => p.auth.isOwner && !p.companyName.trim()

/** What the studio is told when Frameline could not do it, by why. */
export const FRAMELINE_SAYS = {
  misconfigured: 'The gallery add-on isn’t linked properly. Book a support call and we’ll set it right.',
  no_answer: 'The gallery app did not answer. Please try again in a minute.',
  no_name: 'We could not read your studio’s name just now. Please try again in a minute.',
  not_connected: 'The gallery add-on is not connected yet. Ask us on WhatsApp to switch it on.',
  drive_off: 'Google Drive isn’t connected in Frameline. Connect it in Settings → Gallery, or make the gallery without it.',
} as const

/** Trouble the studio can do nothing about but tell us, apart from a blip that passes. */
export function framelineTrouble(kind: FramelineFailure): 'misconfigured' | 'unreachable' {
  return kind === 'misconfigured' || kind === 'not_connected' ? 'misconfigured' : 'unreachable'
}

/** How a refusal reads: 401/403/501, or a 404 that is not Frameline's own, will not pass on a retry. */
export function refusalKind(status: number, code: string | undefined): FramelineFailure {
  if (status === 409 && code === 'partner_studio_not_set_up') return 'owner_first'
  if (status === 409 && (code === 'drive_not_connected' || code === 'drive_revoked')) return 'drive_off'
  if (status === 402) return 'full'
  // Frameline's own "not found" carries its code; a bare 404 is the wrong address.
  if (status === 404) return code === 'not_found' ? 'missing' : 'misconfigured'
  if (status === 401 || status === 403 || status === 501 || code === 'not_configured') return 'misconfigured'
  return 'refused'
}

async function call<T>(env: Env, p: FramelinePerson, method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown, fetchImpl: FetchLike = fetch, timeoutMs = TIMEOUT_MS): Promise<FramelineResult<T>> {
  if (!framelineConnected(env)) return { ok: false, kind: 'not_connected', status: 0 }
  if (nameMissing(p)) {
    console.error(`[frameline] ${method} ${path} not sent: the studio's name could not be read`)
    return { ok: false, kind: 'no_name', status: 0 }
  }
  const abort = new AbortController()
  const timer = setTimeout(() => abort.abort(), timeoutMs)
  try {
    const res = await fetchImpl(`${base(env)}/v1/integrations/studioautopilot${path}`, {
      method,
      signal: abort.signal,
      headers: {
        Authorization: `Bearer ${await framelineToken(env, p, 'api')}`,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    })
    if (res.ok) return { ok: true, data: (await res.json()) as T }
    const problem = (await res.json().catch(() => ({}))) as { code?: string; detail?: string }
    const kind = refusalKind(res.status, problem.code)
    if (kind !== 'owner_first' && kind !== 'missing' && kind !== 'drive_off' && kind !== 'full') console.error(`[frameline] ${method} ${path} ${kind} ${res.status} ${problem.code ?? ''}`)
    return { ok: false, kind, status: res.status, ...(typeof problem.detail === 'string' ? { detail: problem.detail.slice(0, 300) } : {}) }
  } catch (e) {
    console.error(`[frameline] ${method} ${path} unreachable`, e instanceof Error ? e.message : e)
    return { ok: false, kind: 'unreachable', status: 0 }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Makes the project's gallery, or returns the one already made. `originalsIn`
 * 'drive' keeps its full-size photos in the studio's Google Drive; `photosFrom`
 * is the kind of gallery and wins over it. Neither: Frameline follows the
 * studio's own Drive default, else the first photos decide.
 */
export function createFramelineGallery(
  env: Env,
  p: FramelinePerson,
  project: { id: string; name: string; date: string; city: string; originalsIn?: 'frameline' | 'drive' | undefined; photosFrom?: 'drive' | 'computer' | undefined },
  fetchImpl?: FetchLike,
): Promise<FramelineResult<FramelineGallery>> {
  return call(
    env,
    p,
    'POST',
    '/events',
    {
      projectId: project.id,
      name: project.name,
      date: project.date,
      city: project.city,
      ...(project.originalsIn ? { originalsIn: project.originalsIn } : {}),
      ...(project.photosFrom ? { photosFrom: project.photosFrom } : {}),
    },
    fetchImpl,
  )
}

/** How the project's gallery is doing: photos so far, live or not. */
export function readFramelineGallery(env: Env, p: FramelinePerson, projectId: string, fetchImpl?: FetchLike): Promise<FramelineResult<FramelineGallery>> {
  return call(env, p, 'GET', `/events/${encodeURIComponent(projectId)}`, undefined, fetchImpl)
}

/** Every gallery made for this company, newest first. */
export function listFramelineGalleries(env: Env, p: FramelinePerson, fetchImpl?: FetchLike): Promise<FramelineResult<{ items: FramelineGallery[] }>> {
  return call(env, p, 'GET', '/events', undefined, fetchImpl)
}

/** The Frameline studio behind this company: linked yet, plan, wallet, photos used. */
export function readFramelineStudio(env: Env, p: FramelinePerson, fetchImpl?: FetchLike): Promise<FramelineResult<FramelineStudio>> {
  return call(env, p, 'GET', '/studio', undefined, fetchImpl)
}

/** The studio's plan changed: the token carries the new cover, and Frameline saves it (lib/gallery-cover.ts). */
export function tellFramelineCover(env: Env, p: FramelinePerson, fetchImpl?: FetchLike): Promise<FramelineResult<{ linked: boolean }>> {
  return call(env, p, 'POST', '/cover', undefined, fetchImpl)
}

/** The team sold the studio a Frameline plan (a year), or takes it back with null (Studio Access Manager). */
export function setFramelinePlan(env: Env, p: FramelinePerson, plan: string | null, fetchImpl?: FetchLike): Promise<FramelineResult<{ ownPlan: { plan: string; until: string } | null }>> {
  return call(env, p, 'POST', '/plan', { plan }, fetchImpl)
}

/** One press on Frameline's "WhatsApp us"; `companyId` null: the studio joined Frameline directly. */
export interface FramelineAsk {
  at: string
  studioId: string
  companyId: string | null
  studio: string
  person: string | null
  phone: string | null
  email: string | null
  page: string
  want: string
}

/** Who pressed WhatsApp us in Frameline, every studio: for platform admins only. */
export function readFramelineAsks(env: Env, p: FramelinePerson, days: number, fetchImpl?: FetchLike): Promise<FramelineResult<{ items: FramelineAsk[] }>> {
  return call(env, p, 'GET', `/interest?days=${days}`, undefined, fetchImpl)
}

/** Google Drive import on our Gallery tab (Frameline's /drive and /events/:p/drive-imports doors). */
export interface FramelineDriveImport {
  id: string
  eventId: string
  name: string
  status: 'running' | 'done' | 'failed' | 'cancelled'
  total: number
  done: number
  skipped: number
  failed: number
  albumsCreated: number
  quality: 'web' | 'original'
  createdAt: string
  finishedAt?: string
  error?: string
}

export interface FramelineDriveItem {
  id: string
  name: string
  mimeType: string
  size: number
  folderPath?: string
  importable: boolean
  reason?: string
}

/** A short-lived token for the studio's Drive, and the keys Google's picker needs on our page. */
export function readDrivePicker(env: Env, p: FramelinePerson, fetchImpl?: FetchLike): Promise<FramelineResult<{ accessToken: string; expiresAt: string; apiKey: string; appId?: string }>> {
  return call(env, p, 'GET', '/drive/picker', undefined, fetchImpl)
}

/** What the picked files and folders hold. */
export function expandDriveItems(
  env: Env,
  p: FramelinePerson,
  ids: string[],
  fetchImpl?: FetchLike,
): Promise<FramelineResult<{ items: FramelineDriveItem[]; closedFolders: { id: string; name: string }[]; unreadable?: number }>> {
  return call(env, p, 'POST', '/drive/expand', { ids }, fetchImpl, DRIVE_TIMEOUT_MS)
}

/** Copies picked Drive files into the project's gallery; Frameline does it in the background. */
export function startDriveImport(
  env: Env,
  p: FramelinePerson,
  projectId: string,
  input: { name: string; quality: 'web' | 'original'; items: { fileId: string; name: string; size: number; mimeType: string; albumName: string }[] },
  fetchImpl?: FetchLike,
): Promise<FramelineResult<FramelineDriveImport>> {
  return call(env, p, 'POST', `/events/${encodeURIComponent(projectId)}/drive-imports`, { ...input, watermark: false }, fetchImpl, DRIVE_TIMEOUT_MS)
}

/** The project gallery's Drive imports, newest first. */
export function listDriveImports(env: Env, p: FramelinePerson, projectId: string, fetchImpl?: FetchLike): Promise<FramelineResult<{ items: FramelineDriveImport[] }>> {
  return call(env, p, 'GET', `/events/${encodeURIComponent(projectId)}/drive-imports`, undefined, fetchImpl)
}

/** Stops an import: what came in stays. */
export function stopDriveImport(env: Env, p: FramelinePerson, projectId: string, importId: string, fetchImpl?: FetchLike): Promise<FramelineResult<FramelineDriveImport>> {
  return call(env, p, 'DELETE', `/events/${encodeURIComponent(projectId)}/drive-imports/${encodeURIComponent(importId)}`, undefined, fetchImpl)
}

/** Frameline's import in the contracts' shape. */
export const driveImportOut = (i: FramelineDriveImport) => ({
  id: i.id,
  name: i.name,
  status: i.status,
  total: i.total,
  done: i.done,
  skipped: i.skipped,
  failed: i.failed,
  albums_created: i.albumsCreated,
  quality: i.quality,
  created_at: i.createdAt,
  finished_at: i.finishedAt ?? null,
  error: i.error ?? null,
})

/**
 * A gallery-changed notice from Frameline (POST /webhooks/frameline), checked:
 * signed with the same shared secret, issued by Frameline for us, still fresh,
 * and naming the company it is about. The notice only says "go and look" --
 * the caller re-reads the gallery through the signed API -- so a replay does
 * nothing a fresh read would not.
 */
export async function verifyFramelineNotice(env: Env, token: string | undefined): Promise<{ companyId: string } | null> {
  if (!framelineConnected(env) || !token) return null
  try {
    const claims = (await verify(token, env.FRAMELINE_SECRET!, 'HS256')) as Record<string, unknown>
    if (claims.iss !== 'frameline' || claims.aud !== ISSUER || claims.purpose !== 'notice') return null
    if (typeof claims.iat !== 'number' || typeof claims.exp !== 'number' || claims.exp - claims.iat > 300) return null
    return typeof claims.cid === 'string' && claims.cid.length > 0 ? { companyId: claims.cid } : null
  } catch {
    return null
  }
}

/** The day Frameline's plan ended, or null while it runs (or nobody knows). */
export function planEndedOn(validTill: string | null | undefined, now: number = Date.now()): string | null {
  if (!validTill) return null
  const t = Date.parse(validTill)
  return Number.isFinite(t) && t < now ? validTill : null
}

import type { PlanGate } from '@ipc/contracts'
import type { AppRole, ResolvedAccess } from '@ipc/permissions'

/** Secrets + vars from the runtime env (process.env under Bun). */
export interface Env {
  ENVIRONMENT: string
  /** Postgres connection string the API connects as (the `authenticator` role). */
  DATABASE_URL: string
  /** HS256 secret for signing/verifying app JWTs (replaces GoTrue). */
  JWT_SECRET: string
  CRON_SECRET: string
  /** Email (Resend) for verification mail. */
  RESEND_API_KEY: string
  EMAIL_FROM: string
  /** Claude, for reading a studio's uploaded quotation (lib/quotation-reader.ts). Optional. */
  ANTHROPIC_API_KEY?: string
  /**
   * The help assistant's provider key (0247, lib/ai.ts). Optional: without it
   * the assistant answers "not switched on yet" and logs the question as
   * skipped, so nothing breaks and the gap is visible.
   *
   * Which provider it belongs to is AI_BASE_URL's business, not this key's --
   * Groq, OpenRouter, OpenAI and the rest all take a bearer token. The key
   * stays here and never in platform_settings; the model, the address and the
   * prompt are rows, so they change without a deploy.
   */
  AI_API_KEY?: string
  /** Chat-completions base URL. Empty means Groq (ASSISTANT_DEFAULT_BASE_URL in @ipc/contracts). */
  AI_BASE_URL?: string
  /** Model name. Empty means the default in lib/ai.ts. platform_settings wins over this. */
  AI_MODEL?: string
  /**
   * The second vendor's key (0260). Its address and model are rows on
   * platform_settings, the same way the first vendor's are; only the key lives
   * here.
   *
   * A separate key rather than a reused one on purpose: the failure this
   * exists to survive is a provider refusing us -- a spent free-tier quota, a
   * revoked key, an outage -- and a second address holding the same key
   * survives none of those.
   */
  AI_FALLBACK_API_KEY?: string
  /**
   * Frameline, the gallery add-on (0261, lib/frameline.ts): its API address
   * (e.g. https://frameline-api.example.workers.dev) and the secret both
   * servers share -- Frameline's STUDIOAUTOPILOT_SECRET, the same value. It
   * signs the single-use links "Open gallery" follows and the calls that make
   * a project's gallery. Optional: without both, the Gallery tab says the
   * add-on is not connected yet.
   */
  FRAMELINE_API_URL?: string
  FRAMELINE_SECRET?: string
  /** Where "Suggest a feature" is emailed (optional; the platform inbox has them all regardless). */
  PLATFORM_FEEDBACK_EMAIL?: string
  /** Booking page for an onboarding call (a Google appointment schedule); the welcome email's call button. Optional. */
  ONBOARDING_CALL_URL?: string
  /** Public web app origin, used to build the verification link. */
  APP_URL: string
  RAZORPAY_KEY_ID: string
  RAZORPAY_KEY_SECRET: string
  RAZORPAY_WEBHOOK_SECRET: string
  /** Meta lead-ads webhook subscription handshake secret. */
  META_VERIFY_TOKEN: string
  /** Meta app secret: verifies X-Hub-Signature-256 on lead-ads webhook posts. */
  META_APP_SECRET: string
  /** Legacy: one platform-wide page token. Since 0204 each studio's pages carry their own sealed token. */
  META_PAGE_ACCESS_TOKEN?: string
  /** WhatsApp Cloud API: the sending phone number id and its access token. */
  WHATSAPP_PHONE_NUMBER_ID: string
  WHATSAPP_ACCESS_TOKEN: string
  /**
   * Verify token for the WhatsApp Business Account webhook handshake
   * (GET /webhooks/whatsapp). Optional: falls back to META_VERIFY_TOKEN.
   */
  WHATSAPP_VERIFY_TOKEN?: string
  /** Encrypts each studio's WhatsApp access token at rest (lib/secret-box.ts). Required in production. */
  WHATSAPP_TOKEN_KEY?: string
  /** Meta app id + Embedded Signup configuration id: "Connect with Facebook" for a studio's number. Optional. */
  META_APP_ID?: string
  WHATSAPP_CONFIG_ID?: string
  /**
   * The group bot (deploy/wa-bot): where the API reaches it on the compose
   * network (default http://wa-bot:3001) and the secret it checks. Without the
   * secret the bot reads as off and the team's own numbers are used.
   */
  WA_BOT_URL?: string
  WA_BOT_SECRET?: string
  /** The same for Instagram messages (0342). Optional: without it the dialog asks by scope. */
  META_INSTAGRAM_CONFIG_ID?: string
  /** Facebook Login for Business configuration for lead ads (pages + leads_retrieval). Optional: without it the dialog asks by scope. */
  META_LOGIN_CONFIG_ID?: string
  /** Twilio Programmable Voice for click-to-call (lib/twilio.ts). All three or none. */
  TWILIO_ACCOUNT_SID: string
  TWILIO_AUTH_TOKEN: string
  TWILIO_FROM_NUMBER: string
  /** Mailbox sync (lib/email-sync.ts): 'gmail' | 'o365', a bearer token, and the mailbox address. */
  EMAIL_SYNC_PROVIDER: string
  EMAIL_SYNC_TOKEN: string
  EMAIL_SYNC_MAILBOX: string
  /**
   * Refresh-token cookie mode. '1' moves the refresh token into an HttpOnly
   * cookie on the API origin (see lib/session-cookie.ts). Unset = body token.
   */
  AUTH_COOKIE: string
  /** 'lax' (default) or 'none' (app and API on different sites; needs Secure). */
  AUTH_COOKIE_SAMESITE: string
  /** Optional cookie Domain attribute, e.g. .yourstudio.in */
  AUTH_COOKIE_DOMAIN: string
  /** Comma-separated allowlist of browser origins; empty = allow all (dev). */
  ALLOWED_ORIGINS: string
  /**
   * Header the proxy in front of the API writes the client address to.
   * Default X-Forwarded-For (last hop). See lib/client-ip.ts.
   */
  CLIENT_IP_HEADER: string
  /**
   * Sentry DSN. Unset = errors are logged only and no traces, cron check-ins
   * or performance data are sent. Read at startup by `instrument.ts`, which
   * is why it is process env rather than a binding.
   */
  SENTRY_DSN: string
  /**
   * 0..1. Share of requests traced. Default 0.1 in production, 1 elsewhere.
   * 0 turns tracing off while leaving error reporting on.
   */
  SENTRY_TRACES_SAMPLE_RATE: string
  /** debug | info | warn | error (default info). */
  LOG_LEVEL: string
  /** Build/release identifier surfaced by /health and error reports. */
  APP_VERSION: string
  /** Google OAuth Client ID for GIS id_token verification (optional). */
  GOOGLE_CLIENT_ID: string
  /**
   * The old app's public Firebase web key: imported people's first sign-in
   * checks their old password against it (lib/legacy-login.ts). Optional.
   */
  FIREBASE_WEB_API_KEY: string
  /**
   * A Google service account that can read the IPC Diamond member sheet
   * (lib/diamond-sheet.ts, 0262). Optional: without it the sheet is read as
   * a public "anyone with the link" CSV.
   */
  GOOGLE_SA_EMAIL?: string
  /**
   * 0328: more Google client ids whose sign-in tokens are accepted beside
   * GOOGLE_CLIENT_ID -- the phone apps' Android and iOS clients. Comma-separated.
   */
  GOOGLE_MOBILE_CLIENT_IDS?: string
  /** 0329: Sign in with Apple -- the iOS app's bundle id (and a Services ID for the web, if any). Comma-separated. */
  APPLE_CLIENT_IDS?: string
  /** 0328: a Firebase service account for phone push (FCM HTTP v1). All three, or no push. */
  FCM_PROJECT_ID?: string
  FCM_CLIENT_EMAIL?: string
  FCM_PRIVATE_KEY?: string
  /** Expo's access token, only if the Expo project turns on enhanced push security (iPhone push, 0328). */
  EXPO_ACCESS_TOKEN?: string
  /** 'on' lifts "one email a day" (lib/email.ts emailOneADay). Unset in production for now. */
  EMAIL_EVERY_KIND?: string
  GOOGLE_SA_PRIVATE_KEY?: string
  /**
   * The Success Tracker's Zoom app (Server-to-Server OAuth, 0324): reads the
   * participants report of each live mission. Optional: without them the
   * admin uploads Zoom's CSV instead.
   */
  ZOOM_ACCOUNT_ID: string
  ZOOM_CLIENT_ID: string
  ZOOM_CLIENT_SECRET: string
}

/**
 * Per-request auth context, resolved once by middleware and read everywhere.
 * Tenancy lives HERE, never in handlers — the repository layer takes
 * `companyId` from this and refuses a query without it.
 */
export interface AuthContext {
  userId: string
  companyId: string
  role: AppRole
  isOwner: boolean
  /** Member of the cross-tenant platform_admins allowlist (vendor console). */
  isPlatformAdmin: boolean
  displayName: string
  email: string
  planGate: PlanGate
  planExpiry: string | null
  access: ResolvedAccess
}

/** Hono generics: bind Env + typed context Variables. */
export interface AppEnv {
  Bindings: Env
  Variables: {
    auth: AuthContext
    /** Set by the request-id middleware on every request. */
    requestId: string
  }
}

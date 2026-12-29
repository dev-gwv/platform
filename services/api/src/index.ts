import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { cors } from 'hono/cors'
import { allowedOrigins, isProduction } from './lib/allowed-origins'
import type { AppEnv } from './context'
import { errorHandler, notFoundHandler } from './middleware/errors'
import { requestId } from './middleware/request-id'
import { securityHeaders, rateLimit } from './middleware/security'
import { setLogLevel } from './lib/log'
import { healthRouter } from './modules/health/router'
import { authRouter } from './modules/auth/router'
import { accessRouter } from './modules/access/router'
import { clientsRouter } from './modules/clients/router'
import { wishesRouter } from './modules/clients/wishes'
import { clientDetailsRouter, publicClientDetailsRouter } from './modules/clients/details'
import { projectsRouter } from './modules/projects/router'
import { shootsRouter } from './modules/shoots/router'
import { tasksRouter } from './modules/tasks/router'
import { teamRouter } from './modules/team/router'
import { allocationRouter } from './modules/allocation/router'
import { dataRouter } from './modules/data/router'
import { workRouter, workReminderSettingsRouter } from './modules/work/router'
import { billingRouter } from './modules/billing/router'
import { financialsRouter } from './modules/financials/router'
import { crmRouter } from './modules/crm/router'
import { webhooksRouter, metaRouter } from './modules/webhooks/router'
import { framelineWebhookRouter } from './modules/webhooks/frameline'
import { successIngestRouter } from './modules/success/routes-ingest'
import { platformSupportCallsRouter, supportRequestRouter } from './modules/support-calls/router'
import { platformMobileRouter, publicMobileRouter } from './modules/mobile/router'
import { ALWAYS_OPEN, APP_PLATFORM_HEADER, APP_VERSION_HEADER, tooOld } from './lib/push'
import { appMinimums } from './lib/push-store'
import { galleriesRouter } from './modules/galleries/router'
import { designsRouter, publicDesignsRouter } from './modules/designs/router'
import { hrRouter } from './modules/hr/router'
import { performanceRouter } from './modules/performance/router'
import { meRouter } from './modules/me/router'
import { cronRouter } from './modules/cron/router'
import { notificationsRouter } from './modules/notifications/router'
import { publicPlansRouter, subscriptionRouter } from './modules/subscription/router'
import { termsRouter, publicTermsRouter } from './modules/terms/router'
import { termsDesignsRouter, publicTermsDesignsRouter } from './modules/terms-designs/router'
import { publicQuotesRouter } from './modules/crm/quotes'
import { teamTermsRouter, publicTeamTermsRouter } from './modules/team-terms/router'
import { publicJoinRoutes } from './modules/team/routes-join'
import { documentsRouter, publicDocumentsRouter } from './modules/documents/router'
import { filesRouter, publicFilesRouter } from './modules/files/router'
import { enquiriesRouter } from './modules/enquiries/router'
import { partiesRouter } from './modules/parties/router'
import { settingsRouter } from './modules/settings/router'
import { platformRouter } from './modules/platform/router'
import { feedbackRouter } from './modules/feedback/router'
import { referralsRouter, publicReferralsRouter } from './modules/referrals/router'
import { teamPayoutsRouter } from './modules/team-payouts/router'
import { payrollRouter } from './modules/payroll/router'
import { remindersRouter } from './modules/reminders/router'
import { activityRouter } from './modules/activity/router'
import { clientPortalRouter, publicClientPortalRouter } from './modules/client-portal/router'
import { enquiryFormsRouter, publicEnquiryFormsRouter } from './modules/enquiry-forms/router'
import { enquiryPartnersRouter } from './modules/enquiry-forms/routes-partners'
import { leadsExportRouter } from './modules/enquiry-forms/routes-export'
import { crmCallsRouter } from './modules/crm-calls/router'
import { dashboardRouter } from './modules/dashboard/router'
import { crmSequencesRouter } from './modules/crm-sequences/router'
import { featuresRouter, platformFeaturesRouter } from './modules/features/router'
import { studioWhatsappRouter } from './modules/studio-whatsapp/router'
import { instagramRouter } from './modules/instagram/router'
import { crewWhatsappRoutes } from './modules/studio-whatsapp/routes-crew'
import { wasenderRoutes } from './modules/studio-whatsapp/routes-wasender'
import { whatsappSendRoutes } from './modules/studio-whatsapp/routes-send'
import { assistantRouter, platformAssistantRouter } from './modules/assistant/router'
import { platformHelpRouter, publicHelpRouter } from './modules/help/router'
import { calendarRouter, publicCalendarRouter } from './modules/calendar/router'
import { platformStudioReferralsRouter, studioReferralsRouter } from './modules/studio-referrals/router'
import { publicOnboardingRouter } from './modules/onboarding/router'
import { messagingRouter } from './modules/messaging/router'
import { reportsRouter } from './modules/reports/router'
import { publicSuccessRouter, successRouter } from './modules/success/router'
import { brainRouter } from './modules/brain/router'
import { platformBrainRouter } from './modules/brain/routes-platform'
import { keyApiRouter, mcpRouter } from './modules/brain/mcp'
import { useApp } from './modules/brain/caller'

const app = new Hono<AppEnv>()

app.use('*', async (c, next) => {
  setLogLevel(c.env.LOG_LEVEL)
  await next()
})
app.use('*', requestId)
app.use('*', securityHeaders)
// 0328: a phone app older than the oldest version allowed is told to update
// (426) instead of meeting an API it no longer matches. Only requests that name
// an app platform and version are ever checked; the website sends neither.
app.use('*', async (c, next) => {
  const platform = c.req.header(APP_PLATFORM_HEADER)
  if (!platform || ALWAYS_OPEN.has(c.req.path)) return next()
  const min = await appMinimums(c.env).catch(() => null)
  const old = min ? tooOld(platform, c.req.header(APP_VERSION_HEADER), min) : null
  if (!old) return next()
  return c.json({ error: 'This version of the app is too old. Please update it to keep going.', code: 'app_update_required', min_version: old.min, update_url: old.updateUrl }, 426)
})
// Registered below with app.onError, not here: Hono resolves a thrown error
// at the depth it was thrown, so an enclosing try/catch never sees it.
// CORS from an env allowlist. Fail-closed in production.
app.use('*', (c, next) => {
  const allow = allowedOrigins(c.env)
  const isProd = isProduction(c.env)
  if (allow.includes('*') && isProd) {
    console.warn('ALLOWED_ORIGINS contains * in production - denying')
  }
  return cors({
    origin: (origin) => {
      if (allow.length === 0) {
        return isProd ? '' : origin || '*'
      }
      if (allow.includes('*')) {
        return isProd ? '' : origin || '*'
      }
      return allow.includes((origin ?? '').replace(/\/+$/, '')) ? origin : ''
    },
    // `sentry-trace` and `baggage` carry the browser's trace id so a frontend
    // transaction and the API request it caused end up on one timeline. They
    // are NOT optional once the web build sets tracePropagationTargets: the
    // browser attaches them to every matching call, and a preflight that does
    // not allow them fails the request itself — the whole app, not just the
    // tracing.
    // X-Success-Client: the student app says which words it understands (0344).
    allowHeaders: ['Authorization', 'Content-Type', 'X-Request-Id', 'sentry-trace', 'baggage', 'X-Success-Client'],
    allowMethods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    // Without these the browser cannot read the ids the client shows in its
    // error states, nor the limit headers it could back off on.
    exposeHeaders: ['X-Request-Id', 'X-Correlation-Id', 'RateLimit-Limit', 'RateLimit-Remaining', 'Retry-After'],
    // The refresh cookie (AUTH_COOKIE=1) rides on credentialed requests. The
    // origin above is always echoed from the allowlist, never '*', which is
    // what makes credentials safe to allow.
    credentials: true,
    // Every call from the app is cross-origin with an Authorization header, so
    // the browser asks permission (an OPTIONS round trip to the VPS) before
    // each one. Without a max age Chrome remembers the answer for 5 seconds,
    // which doubled the wait on every page (speed audit, 11 Nov). Chrome caps
    // this at 2 hours.
    maxAge: 7200,
  })(c, next)
})

// ── Body size ─────────────────────────────────────────────────
// A request body is read whole into memory, so an unbounded one is a cheap way
// to exhaust the box. About 1 MB for everything; the routes that take a file
// or a big document get their own ceiling, a little over what they check
// themselves (multipart adds its own overhead).
const MB = 1024 * 1024
const tooLarge = (c: Context<AppEnv>) =>
  c.json({ error: 'That is too large to send. Make the file smaller and try again.' }, 413)
const BODY_LIMITS: ReadonlyArray<[RegExp, ReturnType<typeof bodyLimit>]> = [
  // The studio's own quotation PDF or photo (QUOTE_MAX_BYTES, 20 MB).
  [/^\/projects\/quotation\/read$/, bodyLimit({ maxSize: 21 * MB, onError: tooLarge })],
  // The owner's voice note on a support ticket (MAX_VOICE_BYTES, 20 MB).
  [/^\/platform\/support-calls\/tickets\/[^/]+\/voice$/, bodyLimit({ maxSize: 21 * MB, onError: tooLarge })],
  // Uploads: logos, photos, bills, voice notes (MAX_FILE_BYTES, 10 MB).
  [/^\/files\/?$/, bodyLimit({ maxSize: 11 * MB, onError: tooLarge })],
  // A student's assignment: up to 10 photos of at most 8 MB (0326), usually far smaller.
  [/^\/public\/success\/assignments\/[^/]+\/submit$/, bodyLimit({ maxSize: 45 * MB, onError: tooLarge })],
  // The old app's Studio Access export, up to 5,000 rows.
  [/^\/platform\/legacy\/import$/, bodyLimit({ maxSize: 8 * MB, onError: tooLarge })],
  // ID documents (ID_DOCUMENT_MAX_BYTES, 5 MB).
  [/^\/settings\/profile\/documents$/, bodyLimit({ maxSize: 6 * MB, onError: tooLarge })],
  // A designed quotation is one JSON document of up to 30 pages.
  [/^\/designs(\/|$)/, bodyLimit({ maxSize: 4 * MB, onError: tooLarge })],
  // A pasted lead list (up to 500,000 characters, escaped as JSON).
  [/^\/crm\/imports\//, bodyLimit({ maxSize: 2 * MB, onError: tooLarge })],
]
const defaultBodyLimit = bodyLimit({ maxSize: 1 * MB, onError: tooLarge })
app.use('*', async (c, next) => {
  if (c.req.method === 'GET' || c.req.method === 'HEAD' || c.req.method === 'OPTIONS') return next()
  const path = c.req.path
  const limit = BODY_LIMITS.find(([re]) => re.test(path))?.[1] ?? defaultBodyLimit
  return limit(c, next)
})

// ── Rate limits ───────────────────────────────────────────────
// The credential surfaces share ONE tight bucket per address: a password
// guesser gains nothing by alternating login and reset. Session upkeep
// (refresh, session hydrate, sign-out) is routine traffic that every open tab
// generates, so it gets its own, far roomier bucket — sharing the tight one
// meant an office NAT with a dozen people signed in was rate-limited out of
// its own app on a reload.
const CREDENTIAL_PATHS = [
  '/auth/login',
  // Sign-in like the rest, and each call makes an outbound request to Google.
  '/auth/google',
  // 0329: Sign in with Apple and the website's one-time sign-in code.
  '/auth/apple',
  '/auth/handoff',
  '/auth/delete-account',
  '/auth/register',
  '/auth/verify',
  '/auth/resend-verification',
  '/auth/forgot-password',
  '/auth/reset-password',
  '/auth/accept-invite',
  '/auth/invite',
]
const generalWebhookLimit = rateLimit({ windowMs: 60_000, limit: 60 })
const credentialLimiter = rateLimit({ windowMs: 60_000, limit: 30, scope: 'ip' })
for (const path of CREDENTIAL_PATHS) app.use(path, credentialLimiter)
app.use('/auth/session', rateLimit({ windowMs: 60_000, limit: 120 }))
app.use('/auth/refresh', rateLimit({ windowMs: 60_000, limit: 120 }))
app.use('/auth/logout', rateLimit({ windowMs: 60_000, limit: 60 }))
app.use('/auth/logout-all', rateLimit({ windowMs: 60_000, limit: 60 }))
app.use('/auth/change-password', rateLimit({ windowMs: 60_000, limit: 10 }))
// A question costs a call to the AI provider, so it sits in the expensive-write
// tier. Only the POST: the panel reads /assistant/state on every page it opens,
// and rate-limiting that would be rate-limiting the header. This is the abuse
// ceiling per address -- the per-studio allowance is assistant_asked_today()
// (0247), because a studio behind one office connection shares an address with
// its whole team.
const assistantLimiter = rateLimit({ windowMs: 60_000, limit: 10 })
app.use('/assistant/ask', async (c, next) => (c.req.method === 'POST' ? assistantLimiter(c, next) : next()))
// The brain (0345): a question costs money, and each try of a key asks the provider. The studio's daily count is in its router.
const brainLimiter = rateLimit({ windowMs: 60_000, limit: 15 })
app.use('/brain/ask', brainLimiter)
app.use('/brain/setup/ai', async (c, next) => (c.req.method === 'PUT' ? brainLimiter(c, next) : next()))
app.use('/brain/setup/ai/models', brainLimiter)
// Every studio's ChatGPT and Claude call from their makers' few addresses; each key has its own 120 a minute in the router.
const keyLimiter = rateLimit({ windowMs: 60_000, limit: 1200 })
// '/mcp/*' is '/mcp' too.
app.use('/mcp/*', keyLimiter)
app.use('/v1/*', keyLimiter)
// A thumb costs nothing to serve, but it is the only quality signal the feature
// has, and an unlimited endpoint that flips it is an unlimited way to poison it.
app.use('/assistant/feedback', rateLimit({ windowMs: 60_000, limit: 30 }))
// Buckets are per address and route pattern ('/public/quote/:token'), so
// guessing tokens is limited. A public file is named by a random uuid and one
// designed quotation shows dozens of them, so files get a roomier bucket.
const publicLimiter = rateLimit({ windowMs: 60_000, limit: 30 })
const publicFileLimiter = rateLimit({ windowMs: 60_000, limit: 600 })
// The Success Tracker's students (0344; owner, 29 Dec: hundreds sign in live
// with the coach, "do not put any ban"): a whole class opens the app in the
// same minute, and phones on one mobile carrier often share an address. So
// signing in, joining and everything a signed-in student opens has a ceiling
// only a flood reaches. The certificate check keeps the public one.
const studentLimiter = rateLimit({ windowMs: 60_000, limit: 6000 })
const STUDENT_DOORS = /^\/public\/success\/(sign-in|sign-out|join\/[^/]+)$/
app.use('/public/*', async (c, next) => {
  if (STUDENT_DOORS.test(c.req.path)) return studentLimiter(c, next)
  if (c.req.method === 'GET' && c.req.path.startsWith('/public/files/')) return publicFileLimiter(c, next)
  if (c.req.path.startsWith('/public/success/') && (c.req.header('Authorization') ?? '').startsWith('Bearer ')) return studentLimiter(c, next)
  return publicLimiter(c, next)
})
const enquiryLimiter = rateLimit({ windowMs: 60_000, limit: 10 })
// A client note on a deliverable notifies the studio: a much lower ceiling
// than reading, per address and link (the database also caps a link a day).
app.use('/public/portal/:token/feedback', rateLimit({ windowMs: 60_000, limit: 10 }))
// A QR enquiry makes a lead and pings the studio: same low ceiling per address.
app.use('/public/enquiry/:code', async (c, next) => (c.req.method === 'POST' ? enquiryLimiter(c, next) : next()))
app.use('/public/details/:token', async (c, next) => (c.req.method === 'POST' ? enquiryLimiter(c, next) : next()))
// An ended referral link's enquiry (0316) makes a lead and pings the studio too.
app.use('/public/referrals/studio/:slug/enquiry', async (c, next) => (c.req.method === 'POST' ? enquiryLimiter(c, next) : next()))
// The enquiry form (0274, spec 4.3): at most 10 sends an hour from one address,
// whatever form or partner code it goes through.
const formSendLimiter = rateLimit({
  windowMs: 60 * 60_000,
  limit: 10,
  scope: 'ip',
  message: 'Too many enquiries from this device. Please try again later.',
})
// A student's sign-in to the Success Tracker (0324) is by phone number alone,
// so it has its own ceiling per address; the per-number one and the caps on
// unknown numbers and joins are in its router (SIGN_IN_CAPS).
app.use(
  '/public/success/sign-in',
  // Joining is two calls, and hundreds join in the same minutes.
  rateLimit({ windowMs: 15 * 60_000, limit: 10_000, scope: 'ip', message: 'Too many tries. Please wait a few minutes and try again.' }),
)
// A student's assignment send (0326) stores photos and starts an AI check.
app.use(
  '/public/success/assignments/:id/submit',
  // Per address, so a whole class on one carrier fits; each student has their own limit in the route (0344).
  rateLimit({ windowMs: 10 * 60_000, limit: 3000, scope: 'ip', message: 'That is a lot of sends. Please wait a few minutes.' }),
)
// The whole-program leaderboard loads every batch of it, and a Zoom sync spends
// the platform's Zoom quota (audit, 22 Dec): each gets its own, lower ceiling.
// Only the whole-program board (?scope=all) is the heavy one; a batch's own board is one batch, like Home,
// and a class on one mobile carrier opens it from one address (0344).
const allTimeBoardLimit = rateLimit({ windowMs: 60_000, limit: 300, scope: 'ip' })
app.use('/public/success/leaders', async (c, next) => (c.req.query('scope') === 'all' ? allTimeBoardLimit(c, next) : next()))
app.use('/success/missions/:id/zoom-sync', rateLimit({ windowMs: 60_000, limit: 6 }))
app.use('/public/forms/:key', async (c, next) => (c.req.method === 'POST' ? formSendLimiter(c, next) : next()))
// Meta, WhatsApp and Razorpay sign every post (checked in the router), and
// every studio's traffic arrives from the same few Meta addresses to one
// path: 60 a minute dropped receipts and leads after one broadcast (bug
// sweep, 6 Nov). A far higher ceiling there, the old one for the rest.
app.use('/webhooks/meta', rateLimit({ windowMs: 60_000, limit: 3000 }))
app.use('/webhooks/whatsapp', rateLimit({ windowMs: 60_000, limit: 3000 }))
app.use('/webhooks/whatsapp/*', rateLimit({ windowMs: 60_000, limit: 3000 }))
app.use('/webhooks/wasender/*', rateLimit({ windowMs: 60_000, limit: 3000 }))
app.use('/webhooks/razorpay', rateLimit({ windowMs: 60_000, limit: 600 }))
// The Success Tracker's student list (0344): every studio's buyers arrive from
// Pabbly's same few addresses, and each address's key (128 random bits) has
// its own 120 a minute in the route.
app.use('/webhooks/success/*', rateLimit({ windowMs: 60_000, limit: 600 }))
app.use('/webhooks/*', async (c, next) => {
  const p = new URL(c.req.url).pathname
  if (p === '/webhooks/meta' || p === '/webhooks/razorpay' || p === '/webhooks/whatsapp' || p.startsWith('/webhooks/whatsapp/') || p.startsWith('/webhooks/wasender/') || p.startsWith('/webhooks/success/')) return next()
  return generalWebhookLimit(c, next)
})
app.use('/health', rateLimit({ windowMs: 60_000, limit: 60 }))
// Crash reports are public by necessity; keep the abuse ceiling low and explicit.
app.use('/health/client-errors', rateLimit({ windowMs: 60_000, limit: 20 }))
app.use('/cron/reminders', rateLimit({ windowMs: 60_000, limit: 10 }))
app.use('/cron/success', rateLimit({ windowMs: 60_000, limit: 10 }))

// ── Routers ───────────────────────────────────────────────────
// One router per domain. Domain modules mount their own auth + permission
// middleware; /health stays public.
app.route('/health', healthRouter)
app.route('/auth', authRouter)
app.route('/access', accessRouter)
app.route('/clients', clientsRouter)
app.route('/wishes', wishesRouter)
app.route('/client-details', clientDetailsRouter)
app.route('/projects', projectsRouter)
app.route('/shoots', shootsRouter)
app.route('/tasks', tasksRouter)
app.route('/team', teamRouter)
app.route('/allocation', allocationRouter)
app.route('/data', dataRouter)
app.route('/work', workRouter)
app.route('/work/reminder-settings', workReminderSettingsRouter)
app.route('/billing', billingRouter)
app.route('/financials', financialsRouter)
app.route('/crm', crmCallsRouter)
app.route('/dashboard', dashboardRouter)
app.route('/crm', crmSequencesRouter)
app.route('/crm', crmRouter)
app.route('/webhooks', webhooksRouter)
app.route('/webhooks', framelineWebhookRouter)
app.route('/webhooks', successIngestRouter)
app.route('/galleries', galleriesRouter)
app.route('/designs', designsRouter)
app.route('/public', publicDesignsRouter)
app.route('/meta', metaRouter)
app.route('/hr', hrRouter)
app.route('/performance', performanceRouter)
app.route('/me', meRouter)
app.route('/cron', cronRouter)
app.route('/notifications', notificationsRouter)
app.route('/subscription', subscriptionRouter)
app.route('/terms', termsRouter)
app.route('/terms-designs', termsDesignsRouter)
app.route('/team-terms', teamTermsRouter)
app.route('/public', publicTermsRouter)
app.route('/public', publicTermsDesignsRouter)
app.route('/documents', documentsRouter)
app.route('/files', filesRouter)
app.route('/enquiries', enquiriesRouter)
app.route('/parties', partiesRouter)
app.route('/public', publicQuotesRouter)
app.route('/public', publicTeamTermsRouter)
app.route('/public', publicJoinRoutes)
app.route('/public', publicDocumentsRouter)
app.route('/public', publicFilesRouter)
app.route('/public', publicCalendarRouter)
app.route('/calendar', calendarRouter)
app.route('/settings', settingsRouter)
app.route('/platform', platformRouter)
app.route('/platform', platformFeaturesRouter)
app.route('/assistant', assistantRouter)
app.route('/platform', platformHelpRouter)
app.route('/platform', platformSupportCallsRouter)
app.route('/support', supportRequestRouter)
app.route('/public', publicMobileRouter)
app.route('/platform', platformMobileRouter)
app.route('/platform', platformAssistantRouter)
app.route('/platform', platformStudioReferralsRouter)
app.route('/studio-referrals', studioReferralsRouter)
app.route('/public', publicHelpRouter)
app.route('/public', publicPlansRouter)
app.route('/features', featuresRouter)
app.route('/instagram', instagramRouter)
app.route('/whatsapp/crew', crewWhatsappRoutes)
app.route('/whatsapp/wasender', wasenderRoutes)
app.route('/whatsapp/send', whatsappSendRoutes)
app.route('/whatsapp', studioWhatsappRouter)
app.route('/feedback', feedbackRouter)
app.route('/referrals', referralsRouter)
app.route('/public', publicReferralsRouter)
app.route('/team-payouts', teamPayoutsRouter)
app.route('/payroll', payrollRouter)
app.route('/reminders', remindersRouter)
app.route('/activity', activityRouter)
app.route('/client-portal', clientPortalRouter)
app.route('/enquiry-forms', enquiryFormsRouter)
app.route('/enquiry-partners', enquiryPartnersRouter)
app.route('/leads-export', leadsExportRouter)
app.route('/public', publicEnquiryFormsRouter)
app.route('/public', publicClientPortalRouter)
app.route('/public', publicClientDetailsRouter)
app.route('/public', publicOnboardingRouter)
app.route('/messaging', messagingRouter)
app.route('/reports', reportsRouter)
app.route('/success', successRouter)
app.route('/brain', brainRouter)
app.route('/platform', platformBrainRouter)
// The same tools from outside, with a Studio AutoPilot key: MCP for Claude and ChatGPT, plain JSON for a custom GPT.
app.route('/mcp', mcpRouter)
app.route('/v1', keyApiRouter)
app.route('/public', publicSuccessRouter)

// Every failure leaves through here, in one JSON envelope the web client
// can read. Hono's own handler would return the bare message instead.
app.onError(errorHandler)
app.notFound(notFoundHandler)

// The brain looks and acts through this same app, as the person asking (0345).
useApp(app)

export default app

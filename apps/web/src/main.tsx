import { StrictMode } from 'react'
import { captureStudioRef } from './features/studio-referrals/studio-ref'
import { createRoot } from 'react-dom/client'
import '@/styles.css'
import { MutationCache, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider } from '@tanstack/react-router'
import { Toaster, toast, type ToasterProps } from 'sonner'
import { CheckCircle2, XCircle, AlertTriangle, Info, Loader2 } from 'lucide-react'
import { AuthProvider } from '@/shared/auth/AuthProvider'
import { MOCK_ENABLED } from '@/shared/dev/mock-flag'
import { installClientErrorReporting } from '@/shared/error/report'
import { repairAndReload } from '@/shared/error/chunk-repair'
import { initSentry, reactErrorHandler } from '@/shared/error/sentry'
import * as Sentry from '@sentry/react'
import { ThemeProvider } from '@/shared/theme/ThemeProvider'
import { ConfirmProvider } from '@/shared/ui/confirm'
import { router } from '@/app/router'
import { ApiError, onMoneyWrite } from '@/shared/api/client'
import { z } from '@ipc/contracts'
import { registerPwa } from '@/shared/pwa/install'
import { watchForNewRelease } from '@/shared/pwa/update'
import { setQueryClient } from '@/shared/api/query-client-ref'
import { persistCache, restoreCache } from '@/shared/api/persist-cache'
import { upgradeWord } from '@/shared/platform/store-app'

/** "Check the email: Invalid email" from a form's ZodError. */
function checkMessage(error: z.ZodError): string {
  const issue = error.issues[0]
  if (!issue) return 'Please check the details and try again.'
  const field = String(issue.path[issue.path.length - 1] ?? '').replace(/_/g, ' ')
  return field ? `Check the ${field}: ${issue.message}` : issue.message
}

const queryClient = new QueryClient({
  // Every failed mutation toasts its (UI-copy) error message — one place, all forms.
  mutationCache: new MutationCache({
    onError: (error, _vars, _ctx, mutation) => {
      // Background saves (e.g. a draft autosave) opt out with meta.silent:
      // the owner did not press anything, so a toast would come from nowhere.
      if (mutation.meta?.silent) return
      // The toast is the user's answer; Sentry is ours. A mutation that fails
      // for everyone looks, from here, like one person seeing one toast.
      // A plan limit (402, 0241) is not a fault: say it, and offer the way up.
      if (error instanceof ApiError && error.status === 402) {
        // Drive gallery photos used up: the import's own toast offers WhatsApp us (features/gallery/api.ts).
        if (/photos in Google Drive galleries/i.test(error.message)) return
        toast.error(error.message, {
          action: { label: upgradeWord(), onClick: () => void router.navigate({ to: '/settings/subscription' }) },
          duration: 10_000,
        })
        return
      }
      // Only a fault of ours goes to Sentry. An ApiError is the API's answer:
      // a 4xx is the user being told no (a missing phone, a taken name), a 5xx
      // is already filed by httpClientIntegration with the request beside it,
      // and status 0 is the user's own connection. Filing them buried the
      // real crashes under hundreds of "Add a phone number first".
      // A ZodError here is a form's own check on what was typed (a code with
      // a space, an email without @) before anything was sent: the person's to
      // fix, not ours, and its raw JSON was the toast.
      if (!(error instanceof ApiError) && !(error instanceof z.ZodError)) Sentry.captureException(error)
      // Many hooks toast their own error too, and theirs runs just after this
      // one, so the same words showed twice ("Add a phone number to this lead
      // before booking it." on Book it). Wait a tick and say it only once.
      const message = error instanceof z.ZodError ? checkMessage(error) : error instanceof Error ? error.message : 'Something went wrong.'
      setTimeout(() => {
        if (toast.getToasts().some((t) => 'title' in t && t.title === message)) return
        toast.error(message)
      }, 0)
    },
  }),
  defaultOptions: {
    // Surface errors immediately in dev instead of masking them as long loads.
    // Data counts as fresh for 30 s, so going back to a page shows it at once
    // without asking again, and is kept 30 minutes instead of 5, so a page
    // opened earlier draws from memory while it refreshes (speed audit, 11 Nov).
    // Every save still invalidates what it changed.
    queries: { retry: import.meta.env.DEV ? false : 2, refetchOnWindowFocus: false, staleTime: 30_000, gcTime: 30 * 60_000 },
  },
})

setQueryClient(queryClient)

// Sentry first, so a crash while the tree is mounting is still reported. It
// needs the router to name transactions after routes rather than URLs.
const sentryOn = MOCK_ENABLED ? false : initSentry(router)

// The beacon predates Sentry and stays as the fallback: it is what reports
// crashes when no DSN is configured. With Sentry on it stands down, or every
// crash would be filed twice, once as a Sentry issue and once as a log line.
// The mock preview has no backend to receive reports either way.
if (!MOCK_ENABLED && !sentryOn) installClientErrorReporting()

// After a deploy, a tab opened before it asks for chunk files that are gone,
// and the host answers with index.html, so the import fails ("Failed to fetch
// dynamically imported module"). The router reloads once for a page's own
// file; this covers every other late-loaded file. One reload per minute at
// most, so a host that is really down shows the error instead of looping.
window.addEventListener('vite:preloadError', (e) => {
  const KEY = 'chunk-reload-at'
  let last = 0
  try {
    last = Number(sessionStorage.getItem(KEY) ?? 0)
  } catch {
    /* storage blocked: fall through and reload once */
  }
  if (Date.now() - last < 60_000) return
  try {
    sessionStorage.setItem(KEY, String(Date.now()))
  } catch {
    /* reload anyway */
  }
  // No preventDefault: Vite then resolves the import with undefined, and the
  // router crashed reading the page off it ("reading 'ProjectQuotationPage'",
  // one Sentry issue per page) while the reload was already on its way. The
  // error goes on to the router as a stale-chunk warning instead.
  // A browser that kept a web page in place of a code file is mended first (chunk-repair.ts), or a reload would
  // read the same bad copy again.
  const message = (e as Event & { payload?: unknown }).payload
  void repairAndReload(message instanceof Error ? message.message : String(message ?? '')).then((reloading) => {
    if (!reloading) window.location.reload()
  })
})

// Home-screen install (no caching; see public/sw.js).
if (!MOCK_ENABLED) registerPwa()

// A tab left open for days moves to the newest release on its next link tap
// (see shared/pwa/update.ts).
if (!MOCK_ENABLED) watchForNewRelease((cb) => router.subscribe('onBeforeNavigate', (e) => cb(e.toLocation.href)))

// A referral link (?studio_ref=) on any page is remembered for sign-up.
captureStudioRef()

const el = document.getElementById('root')
if (!el) throw new Error('#root not found')

/** The look every toast shares (both toasters). */
const TOASTER = {
  closeButton: true,
  icons: {
    success: <CheckCircle2 className="size-5 text-success" />,
    error: <XCircle className="size-5 text-destructive" />,
    warning: <AlertTriangle className="size-5 text-warning" />,
    info: <Info className="size-5 text-primary" />,
    loading: <Loader2 className="size-5 animate-spin text-muted-foreground" />,
  },
  toastOptions: {
    unstyled: false,
    // Every side of the border is set with its own directional utility
    // (never the `border`/`border-color` shorthand) so the left-side
    // accent color below can never lose a same-property cascade tie to it.
    classNames: {
      toast:
        'rounded-xl border-t border-r border-b border-l-4 border-t-border border-r-border border-b-border bg-card text-foreground shadow-lg p-4 gap-3 items-start',
      title: 'font-semibold text-sm leading-snug',
      description: 'text-sm text-muted-foreground mt-0.5',
      icon: 'mt-0.5',
      closeButton: 'border-border bg-card text-muted-foreground hover:text-foreground',
      actionButton: 'bg-primary text-primary-foreground',
      cancelButton: 'bg-secondary text-secondary-foreground',
      success: 'border-l-success',
      error: 'border-l-destructive',
      warning: 'border-l-warning',
      info: 'border-l-primary',
    },
  },
} satisfies ToasterProps

// The margin is an ongoing one (owner, 5 Nov): a change that moves money -- a
// crew payout, an expense, a price, a payment -- re-reads the profit figures,
// so the project's Margin box moves the moment a cost is saved. Only those
// writes (MONEY_WRITE in the API client), not every save in the app.
onMoneyWrite(() => {
  void queryClient.invalidateQueries({ queryKey: ['financials', 'pnl'] })
})

// What this device read last time is put back before the first page draws,
// so a page opened before shows at once (owner, 12 Nov); then every new answer
// is kept for next time. A slow disk is waited on for 0.4 s at most.
void restoreCache(queryClient).finally(() => {
  persistCache(queryClient)
  createRoot(el, {
    // React 19 hands the framework these instead of letting them reach
    // window.onerror. Without them a render crash is reported by React to the
    // console and by nobody to Sentry — the class of bug most worth catching,
    // because the screen is blank and the user cannot tell you what they did.
    onUncaughtError: reactErrorHandler(),
    onCaughtError: reactErrorHandler(),
    onRecoverableError: reactErrorHandler(),
  }).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          <AuthProvider>
            <ConfirmProvider>
              <RouterProvider router={router} />
              {/* Top centre, under the top bar: on the right a toast sat on the
                  bell and the account menu, and on a drawer's close button
                  (audit, 5 Nov); the bottom right is the help bubble's. */}
              <Toaster position="top-center" offset={{ top: 68 }} {...TOASTER} />
              {/* Follow-up reminders stay until acted on, so they sit bottom right,
                  above the help bubble -- at the top they covered every page's
                  header and its buttons (owner audit, 10 Nov). `ipc-reminders`
                  (styles.css) steps them aside while a dialog is open and lifts
                  them over a sticky Save / Next bar on a phone (audit, 17 Nov:
                  they covered the wizard's Next and Add lead's buttons). */}
              <Toaster id="reminders" className="ipc-reminders" position="bottom-right" offset={{ bottom: 92, right: 16 }} mobileOffset={{ bottom: 140 }} {...TOASTER} />
            </ConfirmProvider>
          </AuthProvider>
        </ThemeProvider>
      </QueryClientProvider>
    </StrictMode>,
  )
})


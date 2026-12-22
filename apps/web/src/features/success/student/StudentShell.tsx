import { useEffect, useRef, type ReactNode } from 'react'
import { Link, useNavigate, useRouterState } from '@tanstack/react-router'
import { useQueryClient } from '@tanstack/react-query'
import { Home, ListChecks, Trophy, UserRound, type LucideIcon } from 'lucide-react'
import type { StStudentState } from '@ipc/contracts'
import { ApiError } from '@/shared/api/client'
import { cn } from '@/shared/ui/cn'
import { Skeleton } from '@/shared/ui/skeleton'
import { currentToken, rememberAppTitle, setStudentToken, studentKeys, studentSignOut, useStudentState } from '../student-api'
import { GraduationMoment } from './GraduationMoment'
import { OUTLINE, PRIMARY } from './ui'
import { W } from './words'

/**
 * The student app's frame (0324): a phone-width column, the program's name
 * drawn like the Studio AutoPilot wordmark (navy, then gold), and four tabs
 * along the bottom. Outside the studio's sign-in: a student is signed in by
 * their own phone-number token.
 */

/** "IPC Success Tracker": the first word navy, the rest gold. */
export function TrackerTitle({ title, className }: { title: string; className?: string }) {
  const [first, ...rest] = title.trim().split(/\s+/)
  return (
    <span
      className={cn('block truncate font-extrabold tracking-[-0.02em]', className)}
      style={{ fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif" }}
    >
      <span className="text-[#1b2a4a] dark:text-foreground">{first}</span>
      {rest.length > 0 && <span className="text-[#f2a618]"> {rest.join(' ')}</span>}
    </span>
  )
}

/** Point "Add to Home Screen" at the student app while it is open. */
export function useStudentManifest() {
  useEffect(() => {
    const link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]')
    const before = link?.getAttribute('href') ?? null
    link?.setAttribute('href', '/success.webmanifest')
    const title = document.title
    document.title = 'Success Tracker'
    let apple = document.querySelector<HTMLMetaElement>('meta[name="apple-mobile-web-app-title"]')
    const made = !apple
    if (!apple) {
      apple = document.createElement('meta')
      apple.name = 'apple-mobile-web-app-title'
      document.head.appendChild(apple)
    }
    apple.content = 'Success'
    return () => {
      if (link && before) link.setAttribute('href', before)
      document.title = title
      if (made) apple?.remove()
    }
  }, [])
}

type Tab = 'home' | 'missions' | 'leaders' | 'me'

const TABS: { key: Tab; label: string; to: string; icon: LucideIcon }[] = [
  { key: 'home', label: W.tabs.home, to: '/success/app', icon: Home },
  { key: 'missions', label: W.tabs.missions, to: '/success/app/missions', icon: ListChecks },
  { key: 'leaders', label: W.tabs.leaders, to: '/success/app/leaders', icon: Trophy },
  { key: 'me', label: W.tabs.me, to: '/success/app/me', icon: UserRound },
]

/** The page's data, or the way back to sign-in when the token is gone or refused. */
export function StudentShell({
  tab,
  children,
  moment = true,
}: {
  tab: Tab
  children: (s: StStudentState) => ReactNode
  /** The graduation moment may open over this page (not over the certificate itself). */
  moment?: boolean
}) {
  useStudentManifest()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const pathname = useRouterState({ select: (r) => r.location.pathname })
  const q = useStudentState()
  const refused = q.error instanceof ApiError && q.error.status === 401
  // The token that works for this tab, also where the phone keeps nothing (a private window, an in-app browser).
  const noToken = !currentToken()
  const title = q.data?.app_title
  useEffect(() => {
    if (title) rememberAppTitle(title)
  }, [title])
  // Once: while the sign-in page loads, this frame is still drawn and the address has already changed.
  const sentAway = useRef(false)
  useEffect(() => {
    if (refused) setStudentToken(null)
    if ((!refused && !noToken) || sentAway.current) return
    sentAway.current = true
    // Sign-in sends them on to where this link was heading.
    void navigate({ to: '/success', search: pathname === '/success/app' ? {} : { next: pathname }, replace: true } as never)
  }, [refused, noToken, navigate, pathname])

  async function otherNumber() {
    await studentSignOut()
    qc.removeQueries({ queryKey: studentKeys.all })
    void navigate({ to: '/success', replace: true })
  }

  return (
    <div className="min-h-dvh bg-background">
      <div className="mx-auto flex min-h-dvh w-full max-w-[440px] flex-col">
        <main className="min-w-0 flex-1 px-4 pb-6 pt-4">
          {q.data ? (
            <>
              {children(q.data)}
              {moment && <GraduationMoment s={q.data} />}
            </>
          ) : q.isError && !refused ? (
            <div className="mx-auto mt-24 max-w-[320px] space-y-3 text-center" role="alert">
              <p className="text-[18px] font-semibold">{W.common.didNotLoad}</p>
              <p className="text-[15px] text-muted-foreground">{q.error instanceof ApiError ? q.error.message : W.common.wrong}</p>
              <button type="button" className={cn(PRIMARY, 'mt-2')} onClick={() => void q.refetch()}>
                {W.common.tryAgain}
              </button>
              <button type="button" className={OUTLINE} onClick={() => void otherNumber()}>
                {W.common.otherNumber}
              </button>
            </div>
          ) : (
            <div className="space-y-4 pt-2" role="status" aria-label={W.common.loading}>
              <Skeleton className="h-8 w-48" />
              <Skeleton className="h-40 w-full rounded-3xl" />
              <Skeleton className="h-24 w-full rounded-2xl" />
              <Skeleton className="h-40 w-full rounded-2xl" />
            </div>
          )}
        </main>
        <nav aria-label={W.tabs.label} className="sticky bottom-0 z-20 border-t border-border bg-card/95 pb-[env(safe-area-inset-bottom)] backdrop-blur">
          <div className="grid grid-cols-4">
            {TABS.map((t) => (
              <Link
                key={t.key}
                to={t.to}
                aria-current={t.key === tab ? 'page' : undefined}
                className={cn('flex h-[64px] flex-col items-center justify-center gap-1 text-[12px] font-medium', t.key === tab ? 'text-tone-blue' : 'text-muted-foreground')}
              >
                <t.icon className="size-[22px]" strokeWidth={t.key === tab ? 2.4 : 1.8} aria-hidden />
                {t.label}
              </Link>
            ))}
          </div>
        </nav>
      </div>
    </div>
  )
}

/** A round badge with someone's initials, in one of the tones. */
/** A person's initials on a round tile; with none to show (their name is not known yet), a plain figure. */
export function Initials({ text, tone = 'blue', size = 40, ring }: { text: string; tone?: Tone; size?: number; ring?: boolean }) {
  return (
    <span
      className={cn('inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-white', AVATAR[tone], ring && 'ring-4 ring-[#f2a618]')}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.36) }}
      aria-hidden
    >
      {text || <UserRound style={{ width: Math.round(size * 0.5), height: Math.round(size * 0.5) }} />}
    </span>
  )
}

export type Tone = 'blue' | 'green' | 'violet' | 'amber' | 'rose' | 'teal' | 'slate'
const AVATAR: Record<Tone, string> = {
  blue: 'bg-tone-blue',
  green: 'bg-tone-green',
  violet: 'bg-tone-violet',
  amber: 'bg-tone-amber',
  rose: 'bg-tone-rose',
  teal: 'bg-tone-teal',
  slate: 'bg-muted-foreground',
}

/** The same person gets the same colour on every screen. */
export function toneFor(name: string): Tone {
  const tones: Tone[] = ['rose', 'teal', 'amber', 'blue', 'green', 'violet', 'slate']
  let h = 0
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return tones[h % tones.length]!
}

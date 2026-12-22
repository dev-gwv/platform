import { useEffect, type ReactNode } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { Home, ListChecks, Trophy, UserRound, type LucideIcon } from 'lucide-react'
import type { StStudentState } from '@ipc/contracts'
import { ApiError } from '@/shared/api/client'
import { cn } from '@/shared/ui/cn'
import { Skeleton } from '@/shared/ui/skeleton'
import { Button } from '@/shared/ui/button'
import { rememberAppTitle, setStudentToken, studentToken, useStudentState } from '../student-api'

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
      className={cn('whitespace-nowrap font-extrabold tracking-[-0.02em]', className)}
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
  { key: 'home', label: 'Home', to: '/success/app', icon: Home },
  { key: 'missions', label: 'Missions', to: '/success/app/missions', icon: ListChecks },
  { key: 'leaders', label: 'Leaders', to: '/success/app/leaders', icon: Trophy },
  { key: 'me', label: 'Me', to: '/success/app/me', icon: UserRound },
]

/** The page's data, or the way back to sign-in when the token is gone or refused. */
export function StudentShell({ tab, children }: { tab: Tab; children: (s: StStudentState) => ReactNode }) {
  useStudentManifest()
  const navigate = useNavigate()
  const q = useStudentState()
  const refused = q.error instanceof ApiError && q.error.status === 401
  const noToken = !studentToken()
  const title = q.data?.app_title
  useEffect(() => {
    if (title) rememberAppTitle(title)
  }, [title])
  useEffect(() => {
    if (refused) setStudentToken(null)
    if (refused || noToken) void navigate({ to: '/success', replace: true })
  }, [refused, noToken, navigate])

  return (
    <div className="min-h-dvh bg-background">
      <div className="mx-auto flex min-h-dvh w-full max-w-[440px] flex-col">
        <main className="flex-1 px-4 pb-6 pt-4">
          {q.data ? (
            children(q.data)
          ) : q.isError && !refused ? (
            <div className="mt-24 space-y-4 text-center">
              <p className="text-base font-medium">This did not load.</p>
              <p className="text-sm text-muted-foreground">{q.error instanceof Error ? q.error.message : ''}</p>
              <Button className="h-[48px] px-8" onClick={() => void q.refetch()}>
                Try again
              </Button>
            </div>
          ) : (
            <div className="space-y-4 pt-2">
              <Skeleton className="h-8 w-48" />
              <Skeleton className="h-40 w-full rounded-3xl" />
              <Skeleton className="h-24 w-full rounded-2xl" />
              <Skeleton className="h-40 w-full rounded-2xl" />
            </div>
          )}
        </main>
        <nav
          aria-label="Student app"
          className="sticky bottom-0 z-20 border-t border-border bg-card/95 pb-[env(safe-area-inset-bottom)] backdrop-blur"
        >
          <div className="grid grid-cols-4">
            {TABS.map((t) => (
              <Link
                key={t.key}
                to={t.to}
                aria-current={t.key === tab ? 'page' : undefined}
                className={cn(
                  'flex h-[64px] flex-col items-center justify-center gap-1 text-[12px] font-medium',
                  t.key === tab ? 'text-tone-blue' : 'text-muted-foreground',
                )}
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
export function Initials({ text, tone = 'blue', size = 40, ring }: { text: string; tone?: Tone; size?: number; ring?: boolean }) {
  return (
    <span
      className={cn('inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-white', AVATAR[tone], ring && 'ring-4 ring-[#f2a618]')}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.36) }}
      aria-hidden
    >
      {text}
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

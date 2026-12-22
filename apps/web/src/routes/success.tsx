import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { useQueryClient } from '@tanstack/react-query'
import { ChevronRight, Loader2 } from 'lucide-react'
import { validPrintedName } from '@ipc/domain'
import { ApiError } from '@/shared/api/client'
import { useUrlParam } from '@/shared/hooks/use-url-param'
import { cn } from '@/shared/ui/cn'
import { Skeleton } from '@/shared/ui/skeleton'
import {
  currentToken,
  joinCode,
  lastAppTitle,
  rememberJoinCode,
  setSignedInWith,
  setStudentToken,
  signedInWith,
  signInWithCode,
  studentKeys,
  studentSignIn,
  useJoinInfo,
  useStudentState,
} from '@/features/success/student-api'
import { TrackerTitle, useStudentManifest } from '@/features/success/student/StudentShell'
import { joinCodeOf, mobileDigits, mobileShown, mobileState, safeNext, tidyName } from '@/features/success/student/sign-in'
import { PRIMARY } from '@/features/success/student/ui'
import { W } from '@/features/success/student/words'

type Batch = { batch_id: string; batch_name: string; program_name: string }

/**
 * The student's sign-in (0324): their mobile number and nothing else (the
 * owner's choice; docs/decisions/success-tracker.md). A join link
 * (`/success?j=<code>`, 0344) names its batch on the first screen and is
 * remembered on the phone; a new number types a name and joins. After
 * sign-in the student goes where their link was heading (`?next=`).
 */
export function SuccessSignInPage() {
  useStudentManifest()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [jParam] = useUrlParam('j')
  const [nextParam] = useUrlParam('next')
  const linkCode = joinCodeOf(jParam)
  // Where the link was heading, as this page first read it: once the router has moved on, the address no longer says.
  const [next] = useState(() => safeNext(nextParam) ?? '/success/app')
  const left = useRef(false)
  const enter = useCallback(() => {
    if (left.current) return
    left.current = true
    void navigate({ to: next, replace: true } as never)
  }, [navigate, next])
  const [remembered, setRemembered] = useState(() => joinCodeOf(joinCode()))
  const asked = linkCode ?? remembered
  const info = useJoinInfo(asked)
  const oldLink = info.error instanceof ApiError && info.error.status === 404
  // A code no batch has counts as no code.
  const code = oldLink ? null : asked

  const [digits, setDigits] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [batches, setBatches] = useState<Batch[] | null>(null)
  const [joining, setJoining] = useState<Batch | null>(null)
  const [name, setName] = useState('')

  // The link's code is kept on the phone, so the plain address still means this batch.
  useEffect(() => {
    if (linkCode) rememberJoinCode(linkCode)
  }, [linkCode])
  useEffect(() => {
    if (!oldLink) return
    rememberJoinCode(null)
    setRemembered(null)
  }, [oldLink])

  // Already signed in. The same link again (or no link) goes straight in; a link to another batch asks for the number.
  const token = currentToken()
  const sameLink = !linkCode || linkCode === signedInWith()
  const me = useStudentState()
  const tokenDead = me.error instanceof ApiError && me.error.status === 401
  // Signed in before join links existed: the link of their own batch is recognised by its names.
  const sameBatch = !!me.data && !!info.data && me.data.batch_name === info.data.batch_name && me.data.program_name === info.data.program_name
  const goIn = !!token && !tokenDead && (sameLink || sameBatch)
  const checking = !!token && !tokenDead && !sameLink && !sameBatch && (me.isPending || info.isPending)
  useEffect(() => {
    if (tokenDead) setStudentToken(null)
  }, [tokenDead])
  useEffect(() => {
    if (!goIn) return
    if (linkCode && sameBatch) setSignedInWith(linkCode)
    enter()
  }, [goIn, linkCode, sameBatch, enter])

  const phone = mobileState(digits)
  const cleanName = tidyName(name)
  const nameReady = validPrintedName(cleanName)

  function restart() {
    setBatches(null)
    setJoining(null)
    setName('')
    setError(null)
  }

  async function go(batchId?: string, withName?: string) {
    setBusy(batchId ?? 'go')
    setError(null)
    try {
      let used = code
      const r = await signInWithCode(
        (join) => studentSignIn({ phone: digits, batchId, name: withName, join }),
        code,
        // A code answered "nobody" is forgotten: the next try goes without it.
        () => {
          used = null
          rememberJoinCode(null)
          setRemembered(null)
        },
        // A link to a real batch, opened just now, is about that batch alone.
        !!linkCode && !!info.data,
      )
      if (r.status === 'pick') {
        setJoining(null)
        setBatches(r.batches)
        return
      }
      if (r.status === 'name') {
        setBatches(null)
        setJoining(r)
        return
      }
      setStudentToken(r.token)
      setSignedInWith(used)
      qc.removeQueries({ queryKey: studentKeys.all })
      enter()
    } catch (e) {
      const unknown = e instanceof ApiError && e.status === 404
      // Not in this link's batch: the plain address is theirs again (it no longer "means" this batch).
      if (unknown && linkCode) rememberJoinCode(null)
      setError(unknown ? (info.data ? W.signIn.notInBatch(info.data.batch_name) : W.signIn.unknown) : e instanceof ApiError ? e.message : W.common.wrong)
    } finally {
      setBusy(null)
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault()
    if (phone === 'ready' && !busy) void go()
  }

  const alert = error && (
    <p role="alert" className="rounded-xl border border-border bg-muted px-4 py-3 text-[15px] font-medium">
      {error}
    </p>
  )
  const another = (
    <button type="button" className="min-h-[48px] w-full rounded-xl border border-border bg-card px-4 text-[15px] font-medium" onClick={restart}>
      {W.common.otherNumber}
    </button>
  )

  return (
    <div className="min-h-dvh bg-background">
      <div className="mx-auto flex min-h-dvh w-full max-w-[440px] flex-col px-5 pb-10 pt-12">
        <TrackerTitle title={info.data?.app_title ?? lastAppTitle()} className="text-[24px]" />

        {checking || goIn ? (
          <div className="mt-10 space-y-4" role="status" aria-label={W.common.loading}>
            <Skeleton className="h-9 w-56" />
            <Skeleton className="h-[64px] w-full rounded-2xl" />
            <Skeleton className="h-[56px] w-full rounded-xl" />
          </div>
        ) : joining ? (
          <form
            className="mt-8 space-y-4"
            onSubmit={(e) => {
              e.preventDefault()
              if (nameReady && !busy) void go(joining.batch_id, cleanName)
            }}
          >
            <div>
              <h1 className="text-[28px] font-bold leading-tight tracking-tight">{W.signIn.nameTitle}</h1>
              <p className="mt-1 text-[16px] text-muted-foreground">{W.signIn.joining(joining.batch_name)}</p>
            </div>
            <label htmlFor="st-name" className="sr-only">
              {W.signIn.nameLabel}
            </label>
            <input
              id="st-name"
              autoComplete="name"
              autoCapitalize="words"
              autoFocus
              placeholder={W.signIn.namePlaceholder}
              value={name}
              maxLength={60}
              onChange={(e) => setName(e.target.value)}
              className={cn(
                'h-[64px] w-full rounded-2xl border-2 bg-card px-4 text-[20px] font-semibold shadow-sm outline-none placeholder:font-normal placeholder:text-muted-foreground/60',
                nameReady ? 'border-tone-green/50 focus:border-tone-green' : 'border-dashed border-tone-amber focus:border-tone-amber',
              )}
            />
            <p className="text-[14.5px] text-muted-foreground">{cleanName.length >= 2 && !nameReady ? W.signIn.nameBad : W.signIn.nameNote}</p>
            {alert}
            <button type="submit" disabled={!nameReady || !!busy} className={cn(PRIMARY, 'min-h-[56px] text-[17px]')}>
              {busy && <Loader2 className="size-5 animate-spin" aria-hidden />} {W.signIn.join}
            </button>
            {another}
          </form>
        ) : batches ? (
          <div className="mt-8 space-y-3">
            <h1 className="text-[28px] font-bold leading-tight tracking-tight">{W.signIn.batchTitle}</h1>
            {batches.map((b) => (
              <button
                key={b.batch_id}
                type="button"
                disabled={!!busy}
                onClick={() => void go(b.batch_id)}
                className="flex min-h-[64px] w-full items-center gap-3 rounded-2xl border border-border bg-card px-4 py-2.5 text-left shadow-sm disabled:opacity-60"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[17px] font-semibold">{b.batch_name}</span>
                  <span className="block truncate text-[14px] text-muted-foreground">{b.program_name}</span>
                </span>
                {busy === b.batch_id ? <Loader2 className="size-5 shrink-0 animate-spin text-muted-foreground" aria-hidden /> : <ChevronRight className="size-5 shrink-0 text-muted-foreground" aria-hidden />}
              </button>
            ))}
            {alert}
            {another}
          </div>
        ) : (
          <form onSubmit={submit} className="mt-8 space-y-4">
            {oldLink && linkCode && <p className="rounded-xl border border-border bg-muted px-4 py-3 text-[15px] font-medium">{W.signIn.oldLink}</p>}
            {info.data && (
              <p className="rounded-xl border border-tone-blue/30 bg-tone-blue-soft px-4 py-3 text-[16px] font-semibold leading-snug text-tone-blue">
                {info.data.program_name} · {info.data.batch_name}
              </p>
            )}
            <h1 className="text-[28px] font-bold leading-tight tracking-tight">
              <label htmlFor="st-phone">{W.signIn.phoneTitle}</label>
            </h1>
            <div className="flex h-[64px] items-center rounded-2xl border-2 border-tone-blue/40 bg-card shadow-sm focus-within:border-tone-blue">
              <span className="pl-4 pr-2 text-[22px] font-semibold text-muted-foreground">+91</span>
              <input
                id="st-phone"
                type="tel"
                inputMode="numeric"
                autoComplete="tel-national"
                autoFocus
                placeholder="98765 43210"
                value={mobileShown(digits)}
                onChange={(e) => {
                  setDigits(mobileDigits(e.target.value))
                  setError(null)
                }}
                className="h-full min-w-0 flex-1 rounded-r-2xl bg-transparent pr-4 text-[22px] font-semibold tracking-wide outline-none placeholder:font-normal placeholder:text-muted-foreground/60"
              />
            </div>
            {phone === 'bad' && <p className="text-[14.5px] text-muted-foreground">{W.signIn.phoneHint}</p>}
            {alert}
            <button type="submit" disabled={phone !== 'ready' || !!busy} className={cn(PRIMARY, 'min-h-[56px] text-[17px]')}>
              {busy && <Loader2 className="size-5 animate-spin" aria-hidden />} {W.signIn.go}
            </button>
          </form>
        )}
      </div>
    </div>
  )
}

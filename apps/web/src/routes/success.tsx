import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { useQueryClient } from '@tanstack/react-query'
import { ApiError } from '@/shared/api/client'
import { useUrlParam } from '@/shared/hooks/use-url-param'
import { Skeleton } from '@/shared/ui/skeleton'
import {
  currentToken,
  joinCode,
  keepSignIn,
  lastAppTitle,
  linkBatch,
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
import { SignInSteps } from '@/features/success/student/SignInSteps'
import { TrackerTitle, useStudentManifest } from '@/features/success/student/StudentShell'
import { joinCodeOf, offersAnotherBatch, openedLink, safeNext, SIGN_IN_START, signInScreen } from '@/features/success/student/sign-in'
import { W } from '@/features/success/student/words'

/**
 * The student's sign-in (0324): their mobile number and nothing else (the
 * owner's choice; docs/decisions/success-tracker.md). A join link
 * (`/success?j=<code>`, 0344) names its batch on the first screen; a new
 * number types a name and joins, and a student whose batch has no name for
 * them is asked for it once. The link's code is kept on the phone only
 * once a sign-in made with it has worked, and is forgotten on sign-out: a
 * link that was merely opened must not turn the plain address into "you are
 * joining" another batch. A link that is no batch's any more (archived,
 * replaced, cut short) says so and takes no number: it is never the plain
 * address by another name. After sign-in the student goes where their link
 * was heading (`?next=`).
 */
export function SuccessSignInPage() {
  useStudentManifest()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [jParam, setJ] = useUrlParam('j')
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
  const noBatch = info.error instanceof ApiError && info.error.status === 404
  // The link that was opened is nobody's: the screen says so, and no number is taken under it.
  const deadLink = openedLink(jParam, !!linkCode && noBatch) === 'dead'
  // A code no batch has counts as no code (the one this phone remembers; a dead link sends nothing at all).
  const code = noBatch ? null : asked

  const [form, tell] = useReducer(signInScreen, SIGN_IN_START)
  const [busy, setBusy] = useState<string | null>(null)
  // They came by a link that no longer works and pressed "Already a student? Sign in": at the plain address
  // their number signs them in, and is never offered a batch to join. A good link opened later is itself again.
  const [cameByOldLink, setCameByOldLink] = useState(false)
  const fromOldLink = cameByOldLink && !linkCode

  // The code this phone remembers is no batch's any more: forgotten. (An old link that was only opened was never kept.)
  const staleCode = noBatch && asked === remembered
  useEffect(() => {
    if (!staleCode) return
    rememberJoinCode(null)
    setRemembered(null)
  }, [staleCode])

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
    // Their own batch's link: from now on this phone's sign-in counts as made with it.
    if (linkCode && sameBatch) {
      setSignedInWith(linkCode)
      rememberJoinCode(linkCode)
    }
    enter()
  }, [goIn, linkCode, sameBatch, enter])

  async function go(batchId?: string, withName?: string) {
    setBusy(batchId ?? 'go')
    tell({ type: 'sending' })
    // The batch the sentences name: the link's, or the one this phone remembers.
    let batch = info.data
    try {
      if (linkCode) {
        // Under a link, the number goes out only once the link's batch has been read (see `linkBatch`).
        const link = await linkBatch(info.data, () => info.refetch({ cancelRefetch: false }))
        // Nobody's link: the screen says so by now, and nothing is sent.
        if ('dead' in link) return
        if ('failed' in link) {
          tell({ type: 'failed', message: link.failed })
          return
        }
        batch = link.batch
      }
      let used = code
      const r = await signInWithCode(
        (join) => studentSignIn({ phone: form.digits, batchId, name: withName, join }),
        code,
        // A code answered "nobody" is forgotten: the next try goes without it.
        () => {
          used = null
          rememberJoinCode(null)
          setRemembered(null)
        },
        // A link opened just now is about its batch alone: never a second try somewhere else.
        !!linkCode,
      )
      if (r.status === 'pick') {
        tell({ type: 'which', batches: r.batches })
        return
      }
      if (offersAnotherBatch(r, fromOldLink)) {
        // Nobody's number, and they did not come to join this batch: said plainly, with nothing to join.
        tell({ type: 'failed', message: W.signIn.unknownOldLink })
        return
      }
      if (r.status === 'name') {
        tell({ type: 'who', batch: { batch_id: r.batch_id, batch_name: r.batch_name, program_name: r.program_name }, known: r.known })
        return
      }
      keepSignIn(r.token, used)
      qc.removeQueries({ queryKey: studentKeys.all })
      enter()
    } catch (e) {
      const unknown = e instanceof ApiError && e.status === 404
      // Not in this link's batch: if the plain address meant this batch, it no longer does.
      if (unknown && linkCode && linkCode === remembered) {
        rememberJoinCode(null)
        setRemembered(null)
      }
      const nobody = batch ? W.signIn.notInBatch(batch.batch_name) : fromOldLink ? W.signIn.unknownOldLink : W.signIn.unknown
      tell({ type: 'failed', message: unknown ? nobody : e instanceof ApiError ? e.message : W.common.wrong })
    } finally {
      setBusy(null)
    }
  }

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
        ) : (
          <SignInSteps
            form={form}
            busy={busy}
            batch={info.data ?? null}
            oldLink={deadLink}
            onNumber={(raw) => tell({ type: 'number', raw })}
            onName={(raw) => tell({ type: 'name', raw })}
            onGo={(batchId, name) => void go(batchId, name)}
            onAnother={() => tell({ type: 'another' })}
            onPlain={() => {
              // The plain address, with nothing of the link left: not its code, and not a number typed under it.
              tell({ type: 'another' })
              setCameByOldLink(true)
              setJ('')
            }}
          />
        )}
      </div>
    </div>
  )
}

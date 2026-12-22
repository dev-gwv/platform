import { useEffect, useState, type FormEvent } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { useQueryClient } from '@tanstack/react-query'
import { ChevronRight, Loader2 } from 'lucide-react'
import { ApiError } from '@/shared/api/client'
import { Button } from '@/shared/ui/button'
import { lastAppTitle, setStudentToken, studentSignIn, studentToken } from '@/features/success/student-api'
import { TrackerTitle, useStudentManifest } from '@/features/success/student/StudentShell'

type Batch = { batch_id: string; batch_name: string; program_name: string }

/**
 * The student's sign-in (0324): their mobile number and nothing else (the
 * owner's choice; docs/decisions/success-tracker.md). A number in two running
 * batches picks one. Open sign-in (0327): a number no batch knows picks an
 * open batch when there are several, types their name, and joins.
 */
export function SuccessSignInPage() {
  useStudentManifest()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [phone, setPhone] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [batches, setBatches] = useState<Batch[] | null>(null)
  const [joining, setJoining] = useState<Batch | null>(null)
  const [name, setName] = useState('')

  useEffect(() => {
    if (studentToken()) void navigate({ to: '/success/app', replace: true })
  }, [navigate])

  const digits = phone.replace(/\D/g, '').slice(-10)
  const ready = /^[6-9]\d{9}$/.test(digits)
  const cleanName = name.replace(/\s+/g, ' ').trim()
  const nameReady = cleanName.length >= 2 && cleanName.length <= 60

  function restart() {
    setBatches(null)
    setJoining(null)
    setName('')
    setError(null)
  }

  async function go(batchId?: string, withName?: string) {
    setBusy(true)
    setError(null)
    try {
      const r = await studentSignIn(digits, batchId, withName)
      if (r.status === 'pick') {
        setBatches(r.batches)
        return
      }
      if (r.status === 'name') {
        setBatches(null)
        setJoining(r)
        return
      }
      setStudentToken(r.token)
      qc.removeQueries({ queryKey: ['session', 'success-student'] })
      void navigate({ to: '/success/app', replace: true })
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong. Try again.')
    } finally {
      setBusy(false)
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault()
    if (ready && !busy) void go()
  }

  return (
    <div className="min-h-dvh bg-background">
      <div className="mx-auto flex min-h-dvh w-full max-w-[440px] flex-col px-5 pb-10 pt-12">
        <TrackerTitle title={lastAppTitle()} className="text-[24px]" />
        <h1 className="mt-10 text-[28px] font-bold leading-tight tracking-tight">Sign in with your phone</h1>
        <p className="mt-1 text-[16px] text-muted-foreground">Your 10-digit mobile number.</p>

        {joining ? (
          <form
            className="mt-8 space-y-4"
            onSubmit={(e) => {
              e.preventDefault()
              if (nameReady && !busy) void go(joining.batch_id, cleanName)
            }}
          >
            <p className="text-[15px] text-muted-foreground">
              Joining <span className="font-semibold text-foreground">{joining.batch_name}</span> · {joining.program_name}
            </p>
            <label htmlFor="st-name" className="block text-[16px] font-semibold">
              Your name
            </label>
            <input
              id="st-name"
              autoComplete="name"
              autoFocus
              placeholder="First and last name"
              value={name}
              maxLength={60}
              onChange={(e) => setName(e.target.value)}
              className={`h-[64px] w-full rounded-2xl border-2 bg-card px-4 text-[20px] font-semibold shadow-sm outline-none placeholder:font-normal placeholder:text-muted-foreground/60 ${
                nameReady ? 'border-tone-green/50 focus:border-tone-green' : 'border-dashed border-tone-amber focus:border-tone-amber'
              }`}
            />
            {error && (
              <p role="alert" className="rounded-xl bg-tone-rose-soft px-4 py-3 text-[15px] text-tone-rose">
                {error}
              </p>
            )}
            <Button type="submit" disabled={!nameReady || busy} className="h-[56px] w-full bg-tone-blue text-[17px] font-semibold text-white hover:bg-tone-blue/90">
              {busy && <Loader2 className="animate-spin" aria-hidden />} Join
            </Button>
            <button type="button" className="h-[44px] text-[15px] text-muted-foreground underline" onClick={restart}>
              Use another number
            </button>
          </form>
        ) : batches ? (
          <div className="mt-8 space-y-3">
            <p className="text-[16px] font-semibold">Which batch?</p>
            {batches.map((b) => (
              <button
                key={b.batch_id}
                type="button"
                disabled={busy}
                onClick={() => void go(b.batch_id)}
                className="flex min-h-[64px] w-full items-center gap-3 rounded-2xl border border-border bg-card px-4 text-left shadow-sm"
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-[17px] font-semibold">{b.batch_name}</span>
                  <span className="block text-[14px] text-muted-foreground">{b.program_name}</span>
                </span>
                <ChevronRight className="size-5 text-muted-foreground" aria-hidden />
              </button>
            ))}
            <button type="button" className="h-[44px] text-[15px] text-muted-foreground underline" onClick={restart}>
              Use another number
            </button>
          </div>
        ) : (
          <form onSubmit={submit} className="mt-8 space-y-4">
            <label htmlFor="st-phone" className="sr-only">
              Mobile number
            </label>
            <div className="flex h-[64px] items-center rounded-2xl border-2 border-tone-blue/40 bg-card shadow-sm focus-within:border-tone-blue">
              <span className="pl-4 pr-2 text-[22px] font-semibold text-muted-foreground">+91</span>
              <input
                id="st-phone"
                inputMode="numeric"
                autoComplete="tel-national"
                autoFocus
                placeholder="98765 43210"
                value={phone}
                maxLength={14}
                onChange={(e) => setPhone(e.target.value.replace(/[^\d\s]/g, ''))}
                className="h-full min-w-0 flex-1 rounded-r-2xl bg-transparent pr-4 text-[22px] font-semibold tracking-wide outline-none placeholder:font-normal placeholder:text-muted-foreground/60"
              />
            </div>
            {error && (
              <p role="alert" className="rounded-xl bg-tone-rose-soft px-4 py-3 text-[15px] text-tone-rose">
                {error}
              </p>
            )}
            <Button type="submit" disabled={!ready || busy} className="h-[56px] w-full bg-tone-blue text-[17px] font-semibold text-white hover:bg-tone-blue/90">
              {busy && <Loader2 className="animate-spin" aria-hidden />} Continue
            </Button>
          </form>
        )}
      </div>
    </div>
  )
}

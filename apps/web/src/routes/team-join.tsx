import { useEffect, useState, type FormEvent } from 'react'
import { useParams } from '@tanstack/react-router'
import { CheckCircle2, Loader2 } from 'lucide-react'
import { z } from '@ipc/contracts'
import { ApiError, callApi } from '@/shared/api/client'
import { Button } from '@/shared/ui/button'
import { Input, Label, Textarea } from '@/shared/ui/input'
import { cn } from '@/shared/ui/cn'
import { Wordmark } from '@/shared/ui/wordmark'

const look = z.object({ studio: z.string(), roles: z.array(z.object({ id: z.string(), name: z.string() })) })
type Look = z.infer<typeof look>

/**
 * /join/<token>: the page a team member opens from the studio's group (0335;
 * owner, 21 Dec: "All the details will be shared by the team member only").
 * They give their name, mobile, what they do, and optionally email, city and
 * a note; the studio adds them with one tap.
 */
export function TeamJoinPage() {
  const { token } = useParams({ from: '/join/$token' })
  const [studio, setStudio] = useState<Look | null>(null)
  const [missing, setMissing] = useState(false)
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [email, setEmail] = useState('')
  const [city, setCity] = useState('')
  const [roles, setRoles] = useState<string[]>([])
  const [other, setOther] = useState('')
  const [note, setNote] = useState('')
  const [error, setError] = useState<{ field: string | null; text: string } | null>(null)
  const [sending, setSending] = useState(false)
  const [sent, setSent] = useState<'new' | 'again' | null>(null)

  useEffect(() => {
    callApi(`/public/team-join/${encodeURIComponent(token)}`, { responseSchema: look })
      .then(setStudio)
      .catch(() => setMissing(true))
  }, [token])

  async function send(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (name.trim().length < 2) return setError({ field: 'name', text: 'Type your full name.' })
    if (phone.replace(/\D/g, '').length < 10) return setError({ field: 'phone', text: 'Enter a valid 10-digit mobile number.' })
    if (!roles.length && !other.trim()) return setError({ field: 'roles', text: 'Pick what you do, or type it.' })
    setSending(true)
    try {
      const r = await callApi(`/public/team-join/${encodeURIComponent(token)}`, {
        method: 'POST',
        body: { name, phone, email: email || null, city: city || null, role_ids: roles, other_roles: other || null, note: note || null },
        responseSchema: z.object({ ok: z.boolean(), again: z.boolean() }),
      })
      setSent(r.again ? 'again' : 'new')
    } catch (err) {
      const field = err instanceof ApiError ? ((err.body as { field?: string } | undefined)?.field ?? null) : null
      setError({ field, text: err instanceof ApiError ? err.message : 'We could not send it. Please try again.' })
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="min-h-dvh bg-muted/40 px-4 py-8">
      <div className="mx-auto w-full max-w-md">
        {missing ? (
          <div className="rounded-2xl border border-border bg-card p-6 text-center">
            <p className="text-lg font-semibold">This join link is not working any more.</p>
            <p className="mt-1 text-sm text-muted-foreground">Ask the studio to send you a new one.</p>
          </div>
        ) : !studio ? (
          <Loader2 className="mx-auto size-6 animate-spin text-muted-foreground" aria-label="Loading" />
        ) : sent ? (
          <div className="rounded-2xl border border-border bg-card p-6 text-center">
            <CheckCircle2 className="mx-auto size-12 text-success" aria-hidden />
            <p className="mt-3 text-xl font-bold">{sent === 'again' ? 'Your details are updated' : 'Sent to ' + studio.studio}</p>
            <p className="mt-1 text-sm text-muted-foreground">They will add you to their team. You can close this page.</p>
          </div>
        ) : (
          <form onSubmit={send} className="flex flex-col gap-4 rounded-2xl border border-border bg-card p-5 shadow-sm" noValidate>
            <div>
              <p className="text-sm text-muted-foreground">Join the team of</p>
              <h1 className="text-2xl font-extrabold tracking-tight">{studio.studio}</h1>
            </div>
            <Field id="j-name" label="Your full name" error={error?.field === 'name' ? error.text : null}>
              <Input id="j-name" autoComplete="name" className="h-12" value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field id="j-phone" label="Mobile number" error={error?.field === 'phone' ? error.text : null}>
              <Input id="j-phone" type="tel" inputMode="tel" autoComplete="tel" className="h-12" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="98765 43210" />
            </Field>
            <div className="flex flex-col gap-1.5">
              <Label>What do you do?</Label>
              {studio.roles.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {studio.roles.map((r) => {
                    const on = roles.includes(r.id)
                    return (
                      <button
                        key={r.id}
                        type="button"
                        aria-pressed={on}
                        onClick={() => setRoles((x) => (on ? x.filter((y) => y !== r.id) : [...x, r.id]))}
                        className={cn(
                          'rounded-full border px-3 py-1.5 text-sm font-medium transition-colors',
                          on ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card hover:bg-muted',
                        )}
                      >
                        {r.name}
                      </button>
                    )
                  })}
                </div>
              )}
              <Input value={other} onChange={(e) => setOther(e.target.value)} placeholder={studio.roles.length ? 'Something else? Type it' : 'e.g. Candid photographer, Editor'} maxLength={200} />
              {error?.field === 'roles' && <p className="text-xs text-destructive">{error.text}</p>}
            </div>
            <Field id="j-email" label="Email (optional)" error={error?.field === 'email' ? error.text : null}>
              <Input id="j-email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            </Field>
            <Field id="j-city" label="City (optional)" error={null}>
              <Input id="j-city" autoComplete="address-level2" value={city} onChange={(e) => setCity(e.target.value)} maxLength={120} />
            </Field>
            <Field id="j-note" label="Anything else? (optional)" error={null}>
              <Textarea id="j-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="Your rate, equipment, Instagram…" />
            </Field>
            {error && !['name', 'phone', 'roles', 'email'].includes(error.field ?? '') && <p className="text-sm text-destructive">{error.text}</p>}
            <Button type="submit" size="lg" disabled={sending}>
              {sending ? <Loader2 className="animate-spin" /> : null} Send my details
            </Button>
          </form>
        )}
        <div className="mt-6 flex justify-center opacity-70">
          <Wordmark className="text-sm" />
        </div>
      </div>
    </div>
  )
}

function Field({ id, label, error, children }: { id: string; label: string; error: string | null; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  )
}

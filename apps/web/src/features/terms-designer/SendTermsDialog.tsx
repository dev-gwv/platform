import { useEffect, useState } from 'react'
import { Check, Copy, ExternalLink, Loader2, Mail, MessageCircle, PenLine } from 'lucide-react'
import { toast } from 'sonner'
import { waLinkOrShare, waNumber } from '@ipc/domain'
import type { TermsSend } from '@ipc/contracts'
import { useProject } from '@/features/projects/api'
import { ProjectPicker } from '@/features/projects/ProjectPicker'
import { sendBox } from '@/features/studio-whatsapp/send-box'
import { Button } from '@/shared/ui/button'
import { Dialog, DialogContent, DialogFooter } from '@/shared/ui/dialog'
import { Input, Label, Textarea } from '@/shared/ui/input'
import { cn } from '@/shared/ui/cn'
import { termsLinkUrl, useAddSigner, useEmailTerms, useRenewTerms, useSendTerms } from './api'
import { sendWords, type Sending } from './plan'

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const EMAIL_SAID = {
  provider_missing: 'Email is not switched on. Use WhatsApp or Copy link.',
  failed: 'The email did not go. Use WhatsApp or Copy link.',
}

export type SendJob =
  /** From the document: a new client, or a newer version in place of what one client has. */
  | { kind: 'new'; design: string; words: Sending; event: string; total: number | null; flush: () => Promise<boolean>; replaces?: TermsSend | undefined }
  /** One more person signs the same words. */
  | { kind: 'signer'; of: TermsSend }
  /** The link they already have, once more. */
  | { kind: 'again'; send: TermsSend }

const TITLE = { new: 'Send to client', signer: 'Another person signs', again: 'Send again' }

/**
 * Who it is for, then WhatsApp, Email, Copy link or Sign here. The first
 * press makes that person's copy; the others use the same one, so nobody
 * ever holds two.
 */
export function SendTermsDialog({ job, onClose, onSignHere }: { job: SendJob; onClose: () => void; onSignHere: (s: TermsSend) => void }) {
  const before = job.kind === 'new' ? job.replaces : job.kind === 'again' ? job.send : undefined
  const words: Sending = job.kind === 'new' ? job.words : { lang: (job.kind === 'again' ? job.send : job.of).lang, studio: (job.kind === 'again' ? job.send : job.of).studio ?? '', sign: (job.kind === 'again' ? job.send : job.of).sign ?? true }
  const [project, setProject] = useState(before?.project_id ?? '')
  const [name, setName] = useState(before?.client_name ?? '')
  const [phone, setPhone] = useState(before?.client_phone ?? '')
  const [email, setEmail] = useState(before?.client_email ?? '')
  const [event, setEvent] = useState(before?.event || (job.kind === 'new' ? job.event : ''))
  const [total, setTotal] = useState<number | null>(before?.total ?? (job.kind === 'new' ? job.total : null))
  const [typed, setTyped] = useState<string | null>(null)
  const [made, setMade] = useState<TermsSend | null>(job.kind === 'again' ? job.send : null)
  const [busy, setBusy] = useState<'wa' | 'mail' | 'copy' | 'sign' | null>(null)
  const [emailed, setEmailed] = useState(false)
  const send = useSendTerms(job.kind === 'new' ? job.design : '')
  const signer = useAddSigner()
  const renew = useRenewTerms()
  const mail = useEmailTerms()

  // A picked project fills in its client, price and name; everything stays open to change.
  const [filled, setFilled] = useState(before?.project_id ?? '')
  const picked = useProject(project).data
  useEffect(() => {
    if (!picked || picked.id !== project || filled === project) return
    setFilled(project)
    setName(picked.client_name ?? '')
    setPhone(picked.client_phone ?? '')
    setEmail(picked.client_email ?? '')
    setEvent(picked.name.slice(0, 160))
    if (picked.total_cost > 0) setTotal(picked.total_cost)
  }, [picked, project, filled])

  const locked = !!made
  const message = typed ?? sendWords(words, name)
  const badPhone = !!phone.trim() && !waNumber(phone)
  const goodEmail = EMAIL.test(email.trim())
  const ready = !!name.trim() && !badPhone && !busy

  /** This person's copy, made once, from what is saved. */
  async function theirs(): Promise<TermsSend | null> {
    try {
      if (made) {
        if (!made.signed_at) await renew.mutateAsync(made.id)
        return made
      }
      if (job.kind === 'new' && !(await job.flush())) {
        toast.error('Your last change is not saved yet. Please try again.')
        return null
      }
      const who = { client_name: name.trim(), client_phone: phone.trim(), client_email: goodEmail ? email.trim() : '' }
      const s =
        job.kind === 'new'
          ? await send.mutateAsync({ ...who, event: event.trim(), total, project_id: project || null, replaces: job.replaces?.id ?? null })
          : await signer.mutateAsync({ ...who, of: (job as Extract<SendJob, { kind: 'signer' }>).of.id })
      setMade(s)
      return s
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'We could not make the link.')
      return null
    }
  }

  async function whatsapp() {
    const own = sendBox.direct('terms') && !!waNumber(phone)
    // Opened now, inside the tap: a phone blocks a window opened after waiting.
    const tab = own ? null : window.open('', '_blank')
    setBusy('wa')
    const s = await theirs()
    setBusy(null)
    if (!s) return tab?.close()
    const text = `${message.trim()}\n${termsLinkUrl(s.token)}`
    if (own) {
      sendBox.open({ kind: 'terms', id: s.id, name: s.client_name, phone: s.client_phone, text })
      onClose()
    } else {
      const link = waLinkOrShare(phone, text)
      if (tab) tab.location.href = link
      else window.location.href = link
    }
  }

  async function byEmail() {
    setBusy('mail')
    const s = await theirs()
    if (s) {
      try {
        const r = await mail.mutateAsync({ id: s.id, to: email.trim(), message: message.trim() })
        if (r.email_status === 'sent') {
          setEmailed(true)
          toast.success(`Emailed to ${email.trim()}`)
        } else toast.error(r.email_error ?? EMAIL_SAID[r.email_status])
      } catch (e) {
        toast.error(e instanceof Error ? e.message : EMAIL_SAID.failed)
      }
    }
    setBusy(null)
  }

  async function copy() {
    setBusy('copy')
    const s = await theirs()
    setBusy(null)
    if (!s) return
    await navigator.clipboard.writeText(termsLinkUrl(s.token)).then(
      () => toast.success('Link copied'),
      () => toast.error('Could not copy. Select the link and copy it.'),
    )
  }

  async function here() {
    setBusy('sign')
    const s = await theirs()
    setBusy(null)
    if (s) onSignHere(s)
  }

  const spin = (k: typeof busy, icon: React.ReactNode) => (busy === k ? <Loader2 className="animate-spin" /> : icon)
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={job.kind === 'new' && job.replaces ? `New version for ${job.replaces.client_name}` : TITLE[job.kind]}>
        <div className="grid gap-3 sm:grid-cols-2">
          {job.kind === 'new' && (
            <div className="flex flex-col gap-1.5 sm:col-span-2">
              <Label>Project (optional)</Label>
              <ProjectPicker value={project} label={before?.project_name} onChange={(id) => setProject(id)} noneLabel="No project" disabled={locked} aria-label="Project" />
            </div>
          )}
          <div className="flex flex-col gap-1.5 sm:col-span-2">
            <Label htmlFor="ts-name">{job.kind === 'signer' ? 'Who signs?' : 'Client’s name'}</Label>
            <Input id="ts-name" maxLength={120} disabled={locked} className={cn(!name.trim() && 'border-amber-400 bg-amber-50/60 dark:bg-amber-950/20')} value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="ts-phone">WhatsApp number</Label>
            <Input id="ts-phone" type="tel" maxLength={20} disabled={locked} value={phone} onChange={(e) => setPhone(e.target.value)} />
            {badPhone && <p className="text-xs text-destructive">Check this number.</p>}
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="ts-email">Email</Label>
            <Input id="ts-email" type="email" maxLength={200} value={email} onChange={(e) => { setEmail(e.target.value); setEmailed(false) }} />
          </div>
          {job.kind === 'new' && (
            <>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="ts-event">Event</Label>
                <Input id="ts-event" maxLength={160} disabled={locked} value={event} placeholder="Wedding · 12 Feb" onChange={(e) => setEvent(e.target.value)} />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="ts-total">Total ₹</Label>
                <Input id="ts-total" inputMode="numeric" disabled={locked} value={total ? total.toLocaleString('en-IN') : ''} onChange={(e) => setTotal(Math.min(1_000_000_000, Number(e.target.value.replace(/\D/g, '')) || 0) || null)} />
              </div>
            </>
          )}
          <div className="flex flex-col gap-1.5 sm:col-span-2">
            <Label htmlFor="ts-message">Message</Label>
            <Textarea id="ts-message" rows={3} maxLength={2000} lang={words.lang} value={message} onChange={(e) => setTyped(e.target.value)} />
          </div>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-2">
          <Button className="bg-[#128C4B] text-white hover:bg-[#0f7a41]" disabled={!ready} onClick={() => void whatsapp()}>{spin('wa', <MessageCircle />)} WhatsApp</Button>
          <Button disabled={!ready || !goodEmail || emailed} onClick={() => void byEmail()}>{spin('mail', emailed ? <Check /> : <Mail />)} {emailed ? 'Emailed' : 'Email'}</Button>
          <Button variant="outline" disabled={!ready} onClick={() => void copy()}>{spin('copy', <Copy />)} Copy link</Button>
          {words.sign && <Button variant="outline" disabled={!ready} onClick={() => void here()}>{spin('sign', <PenLine />)} Sign here now</Button>}
        </div>
        {made && (
          <div className="mt-3 flex gap-2">
            <Input readOnly value={termsLinkUrl(made.token)} aria-label="Link for the client" onFocus={(e) => e.currentTarget.select()} />
            <Button variant="outline" asChild><a href={termsLinkUrl(made.token)} target="_blank" rel="noreferrer"><ExternalLink /> Open</a></Button>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{made ? 'Done' : 'Cancel'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

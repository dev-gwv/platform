import { useEffect, useRef, useState, type ClipboardEvent } from 'react'
import { useMutation } from '@tanstack/react-query'
import { CheckCircle2, Headphones, ImagePlus, Loader2, X } from 'lucide-react'
import { toast } from 'sonner'
import {
  SUPPORT_REQUEST_TOPICS,
  SUPPORT_REQUEST_TOPIC_LABEL,
  SUPPORT_REQUEST_URGENCIES,
  SUPPORT_REQUEST_URGENCY_LABEL,
  z,
  type SupportRequest,
  type SupportRequestTopic,
  type SupportRequestUrgency,
} from '@ipc/contracts'
import { callApi, uploadFile } from '@/shared/api/client'
import { Button } from '@/shared/ui/button'
import { cn } from '@/shared/ui/cn'
import { Dialog, DialogContent } from '@/shared/ui/dialog'
import { Input, Label, Textarea } from '@/shared/ui/input'
import { shrinkPhoto } from '@/features/designer/shrink'
import { SUPPORT_CALL_CLASS, type CallLink } from './BookCall'
import { useHelpLang } from './lang'

/**
 * Book a support call asks about the problem first (owner, 30 Nov: "it should
 * open a modal or form where it asks the users about their problem"). Sending
 * it opens a ticket at once (`POST /support/request`, 0318); then the booking
 * pages show, and the Google Calendar booking joins that ticket by itself.
 * Taps first: the topic and urgency are chips, only the problem is typed.
 */

const chip = (on: boolean, tone: 'teal' | 'rose' | 'amber' = 'teal') =>
  cn(
    'rounded-full border px-3 py-1.5 text-sm transition-colors',
    on
      ? tone === 'rose'
        ? 'border-tone-rose bg-tone-rose text-white shadow-sm'
        : tone === 'amber'
          ? 'border-tone-amber bg-tone-amber text-white shadow-sm'
          : 'border-tone-teal bg-tone-teal text-white shadow-sm'
      : 'border-border bg-background hover:border-tone-teal',
  )

/** The page they were on, in words: the tab's title and its address. */
function currentPage(): string {
  if (typeof window === 'undefined') return ''
  const title = document.title.replace(/\s*[·|–-]\s*Studio AutoPilot\s*$/i, '').trim()
  const path = window.location.pathname
  return title && title.toLowerCase() !== 'studio autopilot' ? `${title} (${path})` : path
}

export function SupportCallForm({ links, open, onClose }: { links: CallLink[]; open: boolean; onClose: () => void }) {
  const [helpLang] = useHelpLang()
  const [topic, setTopic] = useState<SupportRequestTopic | null>(null)
  const [problem, setProblem] = useState('')
  const [page, setPage] = useState('')
  const [urgency, setUrgency] = useState<SupportRequestUrgency>('today')
  const [phone, setPhone] = useState('')
  const [language, setLanguage] = useState<'en' | 'hi'>(helpLang)
  const [shot, setShot] = useState<{ id: string; name: string } | null>(null)
  const [uploading, setUploading] = useState(false)
  const [sent, setSent] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  // Each opening starts on the page they are on now; what they typed stays until it is sent.
  useEffect(() => {
    if (open) setPage(currentPage())
  }, [open])

  const send = useMutation({
    mutationFn: (body: SupportRequest) =>
      callApi('/support/request', { method: 'POST', body, responseSchema: z.object({ id: z.string() }) }),
    onSuccess: () => setSent(true),
    onError: (e: Error) => toast.error(e.message),
  })

  async function addShot(file: File | undefined) {
    if (!file || uploading) return
    // A picture only (the server takes PNG, JPG or WEBP): never an SVG or a GIF.
    if (!/^image\/(png|jpe?g|webp)$/.test(file.type)) {
      toast.error('Add a picture (a screenshot, JPG or PNG).')
      return
    }
    setUploading(true)
    try {
      const small = await shrinkPhoto(file)
      const stored = await uploadFile(small.file)
      setShot({ id: stored.id, name: file.name || 'Screenshot' })
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'We could not add that screenshot.')
    } finally {
      setUploading(false)
      if (input.current) input.current.value = ''
    }
  }

  // A screenshot pasted anywhere in the form (Ctrl+V after Print Screen) is added.
  function onPaste(e: ClipboardEvent) {
    const file = Array.from(e.clipboardData.files).find((f) => f.type.startsWith('image/'))
    // One at a time: a second paste while the first uploads would race it.
    if (file && !uploading) {
      e.preventDefault()
      void addShot(file)
    }
  }

  function close() {
    onClose()
    if (sent) {
      // A sent form starts fresh next time.
      setSent(false)
      setTopic(null)
      setProblem('')
      setShot(null)
      setUrgency('today')
    }
  }

  const problemOk = problem.trim().length >= 5
  const ready = !!topic && problemOk && !uploading

  function submit() {
    if (!topic || !problemOk) return
    send.mutate({
      topic,
      problem: problem.trim(),
      page: page.trim() || null,
      urgency,
      phone: phone.trim() || null,
      language,
      screenshot_file_id: shot?.id ?? null,
    })
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !v && close()}>
      <DialogContent
        className="sm:max-w-lg"
        title="Book a support call"
        description={sent ? undefined : 'Tell us what is wrong, then pick a time.'}
        onPaste={onPaste}
      >
        {sent ? (
          <div className="space-y-4">
            <div className="flex items-start gap-3 rounded-lg border border-tone-green/40 bg-tone-green/10 p-3">
              <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-tone-green" aria-hidden />
              <p className="text-sm">
                <span className="font-semibold">Got it.</span> We will read this before the call
                {urgency === 'blocking' || topic === 'broken' ? ', and the team has been told it is urgent' : ''}.
              </p>
            </div>
            <p className="text-sm font-semibold">Now pick a time on Google Calendar{links.length > 1 ? ' with:' : ''}</p>
            <div className="flex flex-col gap-2">
              {links.map((l) => (
                <Button key={l.url} asChild className={cn('justify-start', SUPPORT_CALL_CLASS)}>
                  <a href={l.url} target="_blank" rel="noreferrer noopener" onClick={close}>
                    <Headphones /> {links.length > 1 ? l.name : 'Pick a time'}
                  </a>
                </Button>
              ))}
            </div>
          </div>
        ) : (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault()
              submit()
            }}
          >
            <fieldset className="space-y-2">
              <legend className="text-sm font-semibold">What is it about?</legend>
              <div className="flex flex-wrap gap-2">
                {SUPPORT_REQUEST_TOPICS.map((t) => (
                  <button
                    key={t}
                    type="button"
                    aria-pressed={topic === t}
                    className={chip(topic === t, t === 'broken' ? 'rose' : 'teal')}
                    onClick={() => setTopic(t)}
                  >
                    {SUPPORT_REQUEST_TOPIC_LABEL[t]}
                  </button>
                ))}
              </div>
            </fieldset>

            <div className="space-y-1.5">
              <Label htmlFor="support-problem" className="font-semibold">
                Tell us the problem
              </Label>
              <Textarea
                id="support-problem"
                rows={4}
                maxLength={2000}
                value={problem}
                onChange={(e) => setProblem(e.target.value)}
                placeholder="e.g. I added the advance but the invoice still shows the full amount due."
                className={cn(problemOk ? 'border-tone-green/60' : 'border-dashed border-tone-amber')}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="support-page" className="font-semibold">
                Where does it happen?
              </Label>
              <Input id="support-page" maxLength={300} value={page} onChange={(e) => setPage(e.target.value)} />
            </div>

            <fieldset className="space-y-2">
              <legend className="text-sm font-semibold">How urgent?</legend>
              <div className="flex flex-wrap gap-2">
                {SUPPORT_REQUEST_URGENCIES.map((u) => (
                  <button
                    key={u}
                    type="button"
                    aria-pressed={urgency === u}
                    className={chip(urgency === u, u === 'blocking' ? 'amber' : 'teal')}
                    onClick={() => setUrgency(u)}
                  >
                    {SUPPORT_REQUEST_URGENCY_LABEL[u]}
                  </button>
                ))}
              </div>
            </fieldset>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="support-phone" className="font-semibold">
                  Your WhatsApp number
                </Label>
                <Input
                  id="support-phone"
                  type="tel"
                  inputMode="tel"
                  maxLength={20}
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="Blank = the one on your profile"
                />
              </div>
              <fieldset className="space-y-1.5">
                <legend className="text-sm font-semibold">Call in</legend>
                <div className="flex gap-2 pt-0.5">
                  {(['en', 'hi'] as const).map((l) => (
                    <button key={l} type="button" aria-pressed={language === l} className={chip(language === l)} onClick={() => setLanguage(l)}>
                      {l === 'en' ? 'English' : 'हिन्दी'}
                    </button>
                  ))}
                </div>
              </fieldset>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input ref={input} type="file" accept="image/*" className="hidden" onChange={(e) => void addShot(e.target.files?.[0])} />
              {shot ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-tone-green/60 bg-tone-green/10 px-3 py-1.5 text-sm">
                  <CheckCircle2 className="size-4 text-tone-green" aria-hidden />
                  <span className="max-w-48 truncate">{shot.name}</span>
                  <button type="button" aria-label="Remove the screenshot" className="rounded-full p-0.5 hover:bg-tone-rose/15" onClick={() => setShot(null)}>
                    <X className="size-3.5" />
                  </button>
                </span>
              ) : (
                <Button type="button" variant="outline" size="sm" disabled={uploading} onClick={() => input.current?.click()}>
                  {uploading ? <Loader2 className="animate-spin" /> : <ImagePlus />} Add a screenshot (optional)
                </Button>
              )}
            </div>

            <Button type="submit" disabled={!ready || send.isPending} className={cn('w-full', SUPPORT_CALL_CLASS)}>
              {send.isPending ? <Loader2 className="animate-spin" /> : <Headphones />} Next: pick a time
            </Button>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}

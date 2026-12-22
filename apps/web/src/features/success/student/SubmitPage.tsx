import { useEffect, useRef, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { Camera, Check, CheckCircle2, ChevronLeft, ClipboardPaste, FileText, Images, Loader2, Send, WifiOff, X } from 'lucide-react'
import { videoLink } from '@ipc/domain'
import type { StStudentAssignment, StStudentState } from '@ipc/contracts'
import { ApiError } from '@/shared/api/client'
import { cn } from '@/shared/ui/cn'
import { fetchStudentFile, SendStalled, useSendAssignment } from '../student-api'
import { heldCertificate, journeyOf, serverIsOld } from './journey'
import { clearDraft, MAX_FILE_BYTES, newSendId, readDraft, roomFor, sendHint, writeDraft } from './send-check'
import { kindOfFile, smallPhoto } from './shrink'
import { CheckBlock, proofWords, SentFiles, SentLink } from './WorkCards'
import { CARD, EYEBROW, OUTLINE, PRIMARY, QUIET, useNow } from './ui'
import { isOver } from './when'
import { W } from './words'

/**
 * Sending an assignment from the phone (0326, reworked 0344): photos or
 * screenshots made small before they go, or a PDF; a link; a note. One big
 * Send that says how far it has got, is never cut off while bytes are moving,
 * and can always be tried again without sending twice. Then "Sent".
 */

interface Picked {
  key: string
  file: File
  url: string
}

/** What the Sent screen draws from: the files as they are on this phone, never downloaded again. */
interface SentInfo {
  sendId: string
  photos: Picked[]
  links: string[]
  note: string
}

export function StudentSubmit({ s, id }: { s: StStudentState; id: string }) {
  const now = useNow()
  const a = s.assignments.find((x) => x.id === id)
  const [sent, setSent] = useState<SentInfo | null>(null)
  // "Change what I sent": the form opens again with what this phone still holds.
  const [start, setStart] = useState<SentInfo | null>(null)
  // The previews live as long as this page, across the form and the Sent screen.
  const urls = useRef<string[]>([])
  useEffect(() => {
    const made = urls.current
    return () => {
      for (const u of made) URL.revokeObjectURL(u)
    }
  }, [])
  const preview = (file: File): string => {
    const url = URL.createObjectURL(file)
    urls.current.push(url)
    return url
  }

  if (!a) {
    return (
      <div className="space-y-4">
        <Back to={null} />
        <p className="text-[16px]">{W.work.notHere}</p>
      </div>
    )
  }
  if (sent)
    return (
      <SentScreen
        s={s}
        a={a}
        sent={sent}
        now={now}
        onChange={() => {
          setStart(sent)
          setSent(null)
        }}
      />
    )
  if (a.submission?.status === 'passed' || !a.open) {
    const opens = !a.open && a.opens_at && !isOver(a.opens_at, now) ? W.work.opensOn(a.opens_at, now) : null
    return (
      <div className="space-y-4">
        <Back to={a} />
        <section className={cn(CARD, 'space-y-1.5')}>
          <p className="text-[17px] font-semibold">{a.title}</p>
          <p className="text-[15px] text-muted-foreground">{a.submission?.status === 'passed' ? W.send.passedAlready : (opens ?? W.send.notOpenYet)}</p>
        </section>
        <BackButton to={a} />
      </div>
    )
  }
  return <SubmitForm key={a.id} s={s} a={a} now={now} start={start} preview={preview} onSent={setSent} />
}

const backTarget = (to: StStudentAssignment | null) =>
  to?.mission_number
    ? ({ to: '/success/app/missions/$n', params: { n: String(to.mission_number) } } as const)
    : to
      ? ({ to: '/success/app/work/$id', params: { id: to.id } } as const)
      : ({ to: '/success/app' } as const)

function Back({ to }: { to: StStudentAssignment | null }) {
  return (
    <Link {...backTarget(to)} className="-ml-1 inline-flex h-[44px] items-center gap-0.5 pr-3 text-[16px] font-medium text-muted-foreground">
      <ChevronLeft className="size-5" aria-hidden /> {to ? W.send.backTo(to.mission_number) : W.tabs.home}
    </Link>
  )
}

function BackButton({ to }: { to: StStudentAssignment }) {
  return (
    <Link {...backTarget(to)} className={OUTLINE}>
      {W.common.done}
    </Link>
  )
}

function SubmitForm({
  s,
  a,
  now,
  start,
  preview,
  onSent,
}: {
  s: StStudentState
  a: StStudentAssignment
  now: number
  /** What was just sent from this phone, when the student comes back to change it. */
  start: SentInfo | null
  preview: (file: File) => string
  onSent: (info: SentInfo) => void
}) {
  const send = useSendAssignment()
  const earlier = a.submission
  const again = earlier?.status === 'needs_redo'
  const [photos, setPhotos] = useState<Picked[]>(start?.photos ?? [])
  const [shrinking, setShrinking] = useState(0)
  // What was typed last time on this phone, else what was sent before.
  const [draft] = useState(() => (start ? null : readDraft(a.id)))
  const [link, setLink] = useState(start ? (start.links[0] ?? '') : (draft?.link ?? earlier?.links[0] ?? ''))
  const [note, setNote] = useState(start ? start.note : (draft?.note ?? earlier?.note ?? ''))
  const [error, setError] = useState<{ text: string; retry: boolean } | null>(null)
  const [keep, setKeep] = useState<'ask' | 'getting' | 'kept' | 'replace'>(
    start ? (start.photos.length > 0 ? 'kept' : 'replace') : earlier && earlier.files.length > 0 && !earlier.files_removed ? 'ask' : 'replace',
  )
  const [got, setGot] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  // One id per send; the same one again on a retry; a new one as soon as anything changes.
  const sendId = useRef<string | null>(null)
  const changed = () => {
    sendId.current = null
    setError(null)
  }

  useEffect(() => {
    writeDraft(a.id, { link, note })
  }, [a.id, link, note])

  const linkCheck = link.trim() ? videoLink(link) : null
  const linkState = !link.trim() ? 'none' : linkCheck ? 'ok' : 'bad'
  const picks = { files: photos.length, bytes: photos.reduce((n, p) => n + p.file.size, 0), busy: shrinking, link: linkState, note: !!note.trim() } as const
  const room = roomFor(a, picks)
  // The earlier photos are never dropped by accident: keep them or replace them, then send.
  const hint = keep === 'ask' ? W.send.chooseEarlier : sendHint(a, picks)
  const enough = photos.length >= a.photos_min && photos.length > 0
  const busy = send.isPending || keep === 'getting'

  function push(file: File) {
    setPhotos((p) => [...p, { key: `${Date.now()}-${Math.random()}`, file, url: preview(file) }])
  }

  async function add(list: FileList | null) {
    if (!list?.length) return
    changed()
    // Picking new photos is the answer to "keep or replace".
    if (keep === 'ask') setKeep('replace')
    const files = [...list].slice(0, room)
    if (list.length > files.length) setError({ text: files.length ? W.send.tooMany(a.photos_max, files.length) : W.send.full(a.photos_max), retry: false })
    if (!files.length) return
    setShrinking((n) => n + files.length)
    for (const f of files) {
      try {
        const isPdf = f.type === 'application/pdf' || /\.pdf$/i.test(f.name)
        const ready = isPdf ? f : await smallPhoto(f).catch(() => null)
        if (!ready) {
          setError({ text: f.type.startsWith('image/') ? W.send.cannotOpen : W.send.wrongType(f.name), retry: false })
          continue
        }
        // The same test the server makes on the first bytes: a wrong file is refused here, not after the upload.
        if (!(await kindOfFile(ready))) {
          setError({ text: W.send.wrongType(f.name), retry: false })
          continue
        }
        if (ready.size > MAX_FILE_BYTES) {
          setError({ text: isPdf ? W.send.pdfTooBig : W.send.photoTooBig, retry: false })
          continue
        }
        push(ready)
      } finally {
        setShrinking((n) => n - 1)
      }
    }
  }

  /** "Keep these": the earlier files are brought back into the form, so one can be swapped and the rest go again. */
  async function keepEarlier() {
    if (!earlier) return
    changed()
    setKeep('getting')
    setGot(0)
    try {
      const files: File[] = []
      for (const f of earlier.files.slice(0, a.photos_max)) {
        const blob = await fetchStudentFile(f.id)
        files.push(new File([blob], f.name || 'photo', { type: f.mime || blob.type }))
        setGot(files.length)
      }
      for (const f of files) push(f)
      setKeep('kept')
    } catch {
      setKeep('replace')
      setError({ text: W.send.keepFailed, retry: false })
    }
  }

  async function paste() {
    try {
      const text = await navigator.clipboard.readText()
      if (text) {
        setLink(text.trim())
        changed()
      }
    } catch {
      setError({ text: W.send.pasteBlocked, retry: false })
    }
  }

  function submit() {
    if (hint || busy) return
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setError({ text: W.send.noInternet, retry: true })
      return
    }
    setError(null)
    const id = (sendId.current ??= newSendId())
    const links = linkCheck ? [linkCheck.url] : []
    send.mutate(
      { assignmentId: a.id, photos: photos.map((p) => p.file), links, note, sendId: id },
      {
        onSuccess: () => {
          clearDraft(a.id)
          onSent({ sendId: id, photos, links, note: note.trim() })
        },
        onError: (e) => {
          const offline = e instanceof ApiError && e.status === 0
          setError({
            text: e instanceof SendStalled ? W.send.slow : offline ? W.send.noInternet : e instanceof ApiError ? e.message : W.send.failed,
            retry: offline || !(e instanceof ApiError) || e.status >= 500,
          })
        },
      },
    )
  }

  const late = isOver(a.due_at, now)
  const change = again ? (earlier.review_note ?? earlier.ai_summary) : null
  const progress = send.progress
  return (
    <div className="space-y-4 pb-4">
      <Back to={a} />
      <div>
        {/* A send-again keeps the day of the first send: its deadline is not the news here. */}
        {a.due_at && !earlier && <p className="text-[14px] font-medium text-muted-foreground">{late ? W.work.wasDue(a.due_at) : W.work.due(a.due_at, now)}</p>}
        <h1 className="mt-1 break-words text-[24px] font-bold leading-tight tracking-tight">{a.title}</h1>
        {a.instructions && <p className="mt-1.5 whitespace-pre-line break-words text-[15px] leading-relaxed text-muted-foreground">{a.instructions}</p>}
        <p className="mt-1.5 text-[14px] text-muted-foreground">{W.work.whatToSend(proofWords(a))}</p>
      </div>

      {change && (
        <p className="whitespace-pre-line break-words rounded-2xl border border-tone-amber/40 bg-tone-amber-soft/60 px-4 py-3 text-[15px]">
          <span className="font-semibold">{earlier?.review_note ? W.check.coachSaid(earlier.reviewed_by_name) : W.check.whatToChange}: </span>
          {change}
        </p>
      )}

      {earlier && (earlier.files.length > 0 || earlier.files_removed) && keep !== 'replace' && (
        <section className={cn(CARD, 'space-y-3')}>
          <h2 className={EYEBROW}>{W.send.earlier}</h2>
          {keep === 'kept' ? (
            <p className="flex items-center gap-2 text-[15px] font-medium text-tone-green">
              <Check className="size-4 shrink-0" strokeWidth={3} aria-hidden /> {W.send.kept}
            </p>
          ) : (
            <>
              <div className="-mt-3">
                <SentFiles sub={earlier} />
              </div>
              {keep === 'getting' ? (
                <p className="flex items-center gap-2 text-[15px]" role="status">
                  <Loader2 className="size-4 shrink-0 animate-spin" aria-hidden /> {W.send.keeping(got, Math.min(earlier.files.length, a.photos_max))}
                </p>
              ) : (
                <div className="grid grid-cols-2 gap-2.5">
                  <button type="button" className={OUTLINE} onClick={() => void keepEarlier()}>
                    {W.send.keepThese}
                  </button>
                  <button type="button" className={OUTLINE} onClick={() => setKeep('replace')}>
                    {W.send.replace}
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      )}
      {earlier?.files_removed && keep === 'replace' && !start && (
        <p className="flex items-start gap-2 rounded-2xl bg-muted px-4 py-3 text-[15px]">
          <Images className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden /> {W.send.earlierRemoved}
        </p>
      )}

      {a.photos_max > 0 && (
        <section className="space-y-3">
          <input
            ref={input}
            type="file"
            accept="image/*,application/pdf"
            multiple
            className="sr-only"
            tabIndex={-1}
            aria-hidden
            onChange={(e) => {
              void add(e.target.files)
              e.target.value = ''
            }}
          />
          <button
            type="button"
            disabled={room <= 0 || busy || shrinking > 0}
            onClick={() => input.current?.click()}
            className={cn(
              'flex min-h-[88px] w-full flex-col items-center justify-center gap-1 rounded-2xl border-2 border-dashed px-4 py-3 text-[17px] font-semibold disabled:opacity-60',
              enough ? 'border-tone-green/60 bg-tone-green-soft/50 text-tone-green' : a.photos_min > 0 ? 'border-tone-amber/70 bg-tone-amber-soft/50 text-tone-amber' : 'border-tone-blue/50 bg-tone-blue-soft/50 text-tone-blue',
            )}
          >
            <span className="inline-flex items-center gap-2 text-center leading-tight">
              <Camera className="size-6 shrink-0" aria-hidden /> {W.send.addPhotos}
            </span>
            <span className="text-[14px] font-medium">
              {shrinking > 0 ? (
                <span className="inline-flex items-center gap-1.5">
                  <Loader2 className="size-4 animate-spin" aria-hidden /> {W.send.gettingReady(shrinking)}
                </span>
              ) : (
                W.send.added(photos.length, a.photos_min, a.photos_max)
              )}
            </span>
          </button>
          {photos.length > 0 && (
            <ul className="grid grid-cols-3 gap-2">
              {photos.map((p, i) => (
                <li key={p.key} className="relative">
                  <Preview p={p} index={i} />
                  <button
                    type="button"
                    aria-label={W.send.removePhoto(i + 1)}
                    disabled={busy}
                    onClick={() => {
                      changed()
                      setPhotos((list) => list.filter((x) => x.key !== p.key))
                    }}
                    className="absolute right-0 top-0 flex size-[44px] items-start justify-end p-1.5"
                  >
                    <span className="flex size-7 items-center justify-center rounded-full bg-foreground/75 text-background">
                      <X className="size-4" aria-hidden />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {a.link_rule !== 'none' && (
        <section className="space-y-1.5">
          <label htmlFor="st-link" className="block text-[15px] font-semibold">
            {W.send.linkLabel}
            {a.link_rule === 'optional' ? W.send.linkIfAny : ''}
          </label>
          <div className="flex gap-2">
            <input
              id="st-link"
              inputMode="url"
              autoComplete="off"
              autoCapitalize="none"
              value={link}
              disabled={busy}
              onChange={(e) => {
                setLink(e.target.value)
                changed()
              }}
              placeholder={W.send.linkPlaceholder}
              className={cn(
                'h-[52px] min-w-0 flex-1 rounded-xl border-2 bg-card px-3.5 text-[16px] outline-none focus:border-tone-blue',
                linkState === 'ok' ? 'border-tone-green' : a.link_rule === 'required' && linkState === 'none' ? 'border-tone-amber/70' : 'border-border',
              )}
            />
            <button type="button" disabled={busy} onClick={() => void paste()} className="flex h-[52px] shrink-0 items-center gap-1.5 rounded-xl border border-border bg-muted px-3.5 text-[15px] font-medium">
              <ClipboardPaste className="size-4" aria-hidden /> {W.send.paste}
            </button>
          </div>
          {linkState === 'bad' && <p className="text-[14px] text-muted-foreground">{W.send.linkBad}</p>}
          {linkCheck && (
            <p className="flex items-start gap-1.5 text-[14px] text-tone-green">
              <Check className="mt-0.5 size-4 shrink-0" aria-hidden />
              {linkCheck.kind === 'youtube' ? W.send.linkYoutube : linkCheck.kind === 'drive' ? W.send.linkDrive : W.send.linkWeb}
            </p>
          )}
        </section>
      )}

      {a.text_rule !== 'none' && (
        <section className="space-y-1.5">
          <label htmlFor="st-note" className="block text-[15px] font-semibold">
            {a.text_rule === 'required' ? W.send.answerLabel : W.send.noteLabel}
          </label>
          <textarea
            id="st-note"
            rows={3}
            maxLength={2000}
            value={note}
            disabled={busy}
            onChange={(e) => {
              setNote(e.target.value)
              changed()
            }}
            placeholder={a.text_rule === 'required' ? W.send.answerPlaceholder : W.send.notePlaceholder}
            className={cn(
              'w-full rounded-xl border-2 bg-card px-3.5 py-3 text-[16px] outline-none focus:border-tone-blue',
              a.text_rule === 'required' && !note.trim() ? 'border-tone-amber/70' : 'border-border',
            )}
          />
        </section>
      )}

      {s.keep_files_days > 0 && a.photos_max > 0 && !serverIsOld(s) && <p className="text-[14px] text-muted-foreground">{W.work.keep(s.keep_files_days)}</p>}

      {error && (
        <p role="alert" className="flex items-start gap-2.5 rounded-2xl border border-border bg-muted px-4 py-3 text-[15px] font-medium">
          {error.retry && <WifiOff className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden />}
          <span className="min-w-0 break-words">{error.text}</span>
        </p>
      )}

      {send.isPending ? (
        <div className="relative overflow-hidden rounded-2xl bg-tone-blue px-4 py-3 text-center text-white" role="status" aria-live="polite">
          <span
            className="absolute inset-y-0 left-0 bg-white/20 transition-[width] duration-300"
            style={{ width: `${progress && progress.total > 0 ? Math.round((progress.loaded / progress.total) * 100) : progress?.uploaded ? 100 : 0}%` }}
            aria-hidden
          />
          <span className="relative flex items-center justify-center gap-2 text-[17px] font-semibold">
            <Loader2 className="size-5 shrink-0 animate-spin" aria-hidden />
            {progress?.uploaded ? W.send.saving : W.send.sending(progress?.loaded ?? 0, progress?.total ?? 0)}
          </span>
          <span className="relative mt-0.5 block text-[14px] text-white/85">{W.send.keepOpen}</span>
        </div>
      ) : (
        <button type="button" disabled={!!hint || busy} onClick={submit} className={cn(PRIMARY, 'min-h-[60px] rounded-2xl text-[18px]')}>
          <Send className="size-5" aria-hidden /> {error?.retry ? W.send.tryAgain : W.send.button}
        </button>
      )}
      {hint && !send.isPending && <p className="text-center text-[14.5px] text-muted-foreground">{hint}</p>}
    </div>
  )
}

function Preview({ p, index }: { p: Picked; index: number }) {
  return p.file.type === 'application/pdf' ? (
    <span className="flex aspect-square w-full flex-col items-center justify-center gap-1 rounded-xl border border-border bg-muted px-2 text-center">
      <FileText className="size-8 text-tone-blue" aria-hidden />
      <span className="line-clamp-2 break-all text-[12px] text-muted-foreground">{p.file.name || `PDF ${index + 1}`}</span>
    </span>
  ) : (
    <img src={p.url} alt="" className="aspect-square w-full rounded-xl object-cover" />
  )
}

/**
 * "Sent ✓ · 8 of 12 · 4 to go": what was sent (from the phone's own copies),
 * the check's status, one Done, and a quiet way to change it. For the last
 * assignment it says the certificate comes right after -- and once the
 * certificate is there, Done becomes "View my certificate".
 */
function SentScreen({ s, a, sent, now, onChange }: { s: StStudentState; a: StStudentAssignment; sent: SentInfo; now: number; onChange: () => void }) {
  const sub = a.submission
  // Read back from the server, not only written here: the counts are then true.
  const fresh = !!sub && sub.id !== sent.sendId
  const g = s.graduation
  const counts = fresh && !serverIsOld(s) && g.needed > 0
  const stillMissing = g.missing.some((m) => m.assignment_id === a.id)
  const j = journeyOf(s)
  const certificate = fresh ? heldCertificate(s) : null
  const line = !counts
    ? null
    : stillMissing
      ? W.sent.countsOncePassed
      : g.left > 0
        ? W.sent.count(g.done, g.needed, g.left)
        : g.blocked === 'checking'
          ? W.sent.last(g.done, g.needed)
          : `${W.sent.count(g.done, g.needed, 0)}. ${j.line ?? ''}`.trim()
  return (
    <div className="space-y-4 pb-4">
      <section className="rounded-2xl border border-tone-green/40 bg-tone-green-soft/60 p-5 text-center">
        <CheckCircle2 className="mx-auto size-10 text-tone-green" aria-hidden />
        <p className="mt-2 text-[24px] font-bold leading-tight tracking-tight">{W.sent.title}</p>
        <p className="mt-0.5 truncate text-[15px] text-muted-foreground">{a.title}</p>
        {line && <p className="mt-2 text-[16px] font-semibold leading-snug">{line}</p>}
      </section>

      <section className={CARD}>
        {sent.photos.length > 0 && (
          <ul className="grid grid-cols-3 gap-2">
            {sent.photos.map((p, i) => (
              <li key={p.key}>
                <Preview p={p} index={i} />
              </li>
            ))}
          </ul>
        )}
        {sent.links.length > 0 && (
          <div className={cn('space-y-2', sent.photos.length > 0 && 'mt-2.5')}>
            {sent.links.map((l) => (
              <SentLink key={l} url={l} check={sub?.link_checks.find((c) => c.url === l)} />
            ))}
          </div>
        )}
        {sent.note && <p className={cn('whitespace-pre-line break-words rounded-xl bg-muted px-3.5 py-2.5 text-[14.5px]', (sent.photos.length > 0 || sent.links.length > 0) && 'mt-2.5')}>{sent.note}</p>}
        {sub && <CheckBlock sub={sub} now={now} />}
      </section>

      {s.keep_files_days > 0 && sent.photos.length > 0 && !serverIsOld(s) && <p className="px-1 text-[14px] text-muted-foreground">{W.work.keep(s.keep_files_days)}</p>}

      {certificate ? (
        <Link to="/success/app/certificate" className={PRIMARY}>
          {W.sent.viewCertificate}
        </Link>
      ) : (
        <Link to="/success/app" className={PRIMARY}>
          {W.common.done}
        </Link>
      )}
      {sub?.status !== 'passed' && (
        <div className="flex justify-center">
          <button type="button" onClick={onChange} className={QUIET}>
            {W.work.change}
          </button>
        </div>
      )}
    </div>
  )
}

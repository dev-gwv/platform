import { useEffect, useRef, useState } from 'react'
import { Link } from '@tanstack/react-router'
import {
  Camera,
  Check,
  ChevronLeft,
  ClipboardPaste,
  Loader2,
  PartyPopper,
  Send,
  X,
  FileText,
} from 'lucide-react'
import { videoLink } from '@ipc/domain'
import type { StStudentAssignment, StStudentState } from '@ipc/contracts'
import { ApiError } from '@/shared/api/client'
import { cn } from '@/shared/ui/cn'
import { shrinkPhoto } from '@/features/designer/shrink'
import { useSendAssignment } from '../api-work'
import { dueWords, istWhen } from '../format'
import { AiCheckCard, AssignmentCard, proofWords } from './WorkCards'

/**
 * Sending an assignment from the phone (0326): add photos or screenshots
 * (camera or gallery, several at once, made small before they go) or a PDF,
 * paste a link -- YouTube, Google Drive or any page (0332) -- an optional note,
 * and one big Send with its progress. Then: "Sent! The AI is checking it".
 */

interface Picked {
  key: string
  file: File
  url: string
}

const MAX_BYTES = 8 * 1024 * 1024

export function StudentSubmit({ s, id }: { s: StStudentState; id: string }) {
  const a = s.assignments.find((x) => x.id === id)
  if (!a) {
    return (
      <div className="space-y-4">
        <Back to={null} />
        <p className="text-base">This assignment is not in your batch.</p>
      </div>
    )
  }
  return <SubmitForm a={a} />
}

function Back({ to }: { to: StStudentAssignment | null }) {
  const label = to?.mission_number ? `Mission ${to.mission_number}` : 'Home'
  return to?.mission_number ? (
    <Link
      to="/success/app/missions/$n"
      params={{ n: String(to.mission_number) }}
      className="-ml-1 inline-flex h-[44px] items-center gap-0.5 text-[16px] text-muted-foreground"
    >
      <ChevronLeft className="size-5" aria-hidden /> {label}
    </Link>
  ) : (
    <Link
      to="/success/app"
      className="-ml-1 inline-flex h-[44px] items-center gap-0.5 text-[16px] text-muted-foreground"
    >
      <ChevronLeft className="size-5" aria-hidden /> {label}
    </Link>
  )
}

function SubmitForm({ a }: { a: StStudentAssignment }) {
  const send = useSendAssignment()
  const [photos, setPhotos] = useState<Picked[]>([])
  const [shrinking, setShrinking] = useState(0)
  const [link, setLink] = useState('')
  const [note, setNote] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const urls = useRef<string[]>([])
  useEffect(() => {
    return () => {
      for (const u of urls.current) URL.revokeObjectURL(u)
    }
  }, [])

  if (done) {
    return (
      <div className="space-y-4">
        <Back to={a} />
        <section className="rounded-2xl border border-tone-green/40 bg-tone-green-soft/60 p-5 text-center">
          <PartyPopper className="mx-auto size-9 text-tone-green" aria-hidden />
          <p className="mt-2 text-[22px] font-bold">Sent!</p>
          <p className="text-[15px] text-muted-foreground">
            {a.submission?.status === 'needs_review'
              ? 'Your mentor will check it and confirm.'
              : 'The AI is checking it — usually under a minute.'}
          </p>
        </section>
        {a.submission && <AiCheckCard sub={a.submission} criteria={a.criteria} />}
        <AssignmentCard a={a} />
        <Link
          to="/success/app"
          className="flex h-[52px] items-center justify-center rounded-xl border border-border bg-card text-[16px] font-semibold"
        >
          Back to Home
        </Link>
      </div>
    )
  }

  const linkCheck = link.trim() ? videoLink(link) : null
  const linkBad = !!link.trim() && !linkCheck
  const room = a.photos_max - photos.length
  const enoughPhotos = photos.length >= a.photos_min
  const ready =
    enoughPhotos &&
    !linkBad &&
    !shrinking &&
    (a.link_rule !== 'required' || !!linkCheck) &&
    (a.text_rule !== 'required' || !!note.trim()) &&
    (photos.length > 0 || !!linkCheck || !!note.trim())

  async function add(list: FileList | null) {
    if (!list?.length) return
    setError(null)
    const files = [...list].slice(0, Math.max(0, room))
    if (list.length > files.length)
      setError(`At most ${a.photos_max} files — the first ${files.length} were added.`)
    setShrinking((n) => n + files.length)
    for (const f of files) {
      try {
        const small = f.type.startsWith('image/') ? (await shrinkPhoto(f)).file : f
        if (small.size > MAX_BYTES) {
          setError(
            f.type === 'application/pdf'
              ? 'That PDF is larger than 8 MB. Put it on Google Drive and paste the link below.'
              : 'One photo is larger than 8 MB even after making it smaller. Pick another.',
          )
          continue
        }
        const url = URL.createObjectURL(small)
        urls.current.push(url)
        setPhotos((p) => [...p, { key: `${Date.now()}-${Math.random()}`, file: small, url }])
      } catch (e) {
        setError(e instanceof Error ? e.message : 'This photo could not be opened.')
      } finally {
        setShrinking((n) => n - 1)
      }
    }
  }

  async function paste() {
    try {
      const text = await navigator.clipboard.readText()
      if (text) setLink(text.trim())
    } catch {
      setError('Your phone did not let us read the clipboard. Long-press the box and Paste.')
    }
  }

  function submit() {
    setError(null)
    send.mutate(
      {
        assignmentId: a.id,
        photos: photos.map((p) => p.file),
        links: linkCheck ? [linkCheck.url] : [],
        note,
      },
      {
        onSuccess: () => setDone(true),
        onError: (e) =>
          setError(e instanceof ApiError ? e.message : 'We could not send it. Please try again.'),
      },
    )
  }

  const late = !!a.due_at && new Date(a.due_at).getTime() < Date.now()
  return (
    <div className="space-y-4 pb-4">
      <Back to={a} />
      <div>
        <p className={cn('text-[14px] font-semibold', late ? 'text-tone-rose' : 'text-tone-amber')}>
          {dueWords(a.due_at)} · {istWhen(a.due_at)}
        </p>
        <h1 className="mt-1 text-[24px] font-bold leading-tight tracking-tight">{a.title}</h1>
        {a.instructions && (
          <p className="mt-1.5 whitespace-pre-line text-[15px] leading-relaxed text-muted-foreground">
            {a.instructions}
          </p>
        )}
        <p className="mt-1.5 text-[14px] text-muted-foreground">Send: {proofWords(a)}</p>
      </div>

      {a.submission?.status === 'needs_redo' &&
        (a.submission.review_note || a.submission.ai_summary) && (
          <p className="rounded-xl border border-tone-rose/30 bg-tone-rose-soft px-4 py-3 text-[15px]">
            <span className="font-semibold text-tone-rose">What to change: </span>
            {a.submission.review_note ?? a.submission.ai_summary}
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
            disabled={room <= 0 || send.isPending || shrinking > 0}
            onClick={() => input.current?.click()}
            className={cn(
              'flex min-h-[88px] w-full flex-col items-center justify-center gap-1 rounded-2xl border-2 border-dashed px-4 text-[17px] font-semibold disabled:opacity-60',
              enoughPhotos && photos.length > 0
                ? 'border-tone-green/60 bg-tone-green-soft/50 text-tone-green'
                : 'border-tone-amber/70 bg-tone-amber-soft/50 text-tone-amber',
            )}
          >
            <span className="inline-flex items-center gap-2">
              <Camera className="size-6" aria-hidden /> Add photos, screenshots or a PDF
            </span>
            <span className="text-[14px] font-medium">
              {shrinking > 0 ? (
                <span className="inline-flex items-center gap-1.5">
                  <Loader2 className="size-4 animate-spin" aria-hidden /> Getting {shrinking} ready…
                </span>
              ) : (
                `${photos.length} of ${a.photos_min > 0 ? a.photos_min : a.photos_max} added${a.photos_max > a.photos_min && a.photos_min > 0 ? ` · up to ${a.photos_max}` : ''} · camera or gallery`
              )}
            </span>
          </button>
          {photos.length > 0 && (
            <ul className="grid grid-cols-3 gap-2">
              {photos.map((p, i) => (
                <li key={p.key} className="relative">
                  {p.file.type === 'application/pdf' ? (
                    <span className="flex aspect-square w-full flex-col items-center justify-center gap-1 rounded-xl border border-border bg-muted px-2 text-center">
                      <FileText className="size-8 text-tone-rose" aria-hidden />
                      <span className="line-clamp-2 break-all text-[12px] text-muted-foreground">
                        {p.file.name || `File ${i + 1}`}
                      </span>
                    </span>
                  ) : (
                    <img
                      src={p.url}
                      alt={`Photo ${i + 1}`}
                      className="aspect-square w-full rounded-xl object-cover"
                    />
                  )}
                  <button
                    type="button"
                    aria-label={`Remove photo ${i + 1}`}
                    disabled={send.isPending}
                    onClick={() => setPhotos((list) => list.filter((x) => x.key !== p.key))}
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
          <label htmlFor="st-link" className="text-[15px] font-semibold">
            Add a link (YouTube, Google Drive or any page)
            {a.link_rule === 'optional' ? ' (if you have one)' : ''}
          </label>
          <div className="flex gap-2">
            <input
              id="st-link"
              inputMode="url"
              autoComplete="off"
              value={link}
              onChange={(e) => setLink(e.target.value)}
              placeholder="Paste any link"
              className={cn(
                'h-[52px] min-w-0 flex-1 rounded-xl border-2 bg-card px-3.5 text-[16px] outline-none focus:border-tone-blue',
                linkBad
                  ? 'border-tone-rose'
                  : linkCheck
                    ? 'border-tone-green'
                    : a.link_rule === 'required'
                      ? 'border-tone-amber/70'
                      : 'border-border',
              )}
            />
            <button
              type="button"
              onClick={() => void paste()}
              className="flex h-[52px] shrink-0 items-center gap-1.5 rounded-xl border border-border bg-muted px-3.5 text-[15px] font-medium"
            >
              <ClipboardPaste className="size-4" aria-hidden /> Paste
            </button>
          </div>
          {linkBad && (
            <p className="text-[14px] text-tone-rose">
              That does not look like a web link. Copy it from the Share button or the address bar.
            </p>
          )}
          {linkCheck && (
            <p className="inline-flex items-center gap-1.5 text-[14px] text-tone-green">
              <Check className="size-4" aria-hidden />{' '}
              {linkCheck.kind === 'youtube'
                ? 'YouTube link'
                : linkCheck.kind === 'drive'
                  ? 'Google Drive link — share it as “Anyone with the link”'
                  : 'Web link — make sure anyone can open it'}
            </p>
          )}
        </section>
      )}

      {a.text_rule !== 'none' && (
        <section className="space-y-1.5">
          <label htmlFor="st-note" className="text-[15px] font-semibold">
            {a.text_rule === 'required' ? 'Your answer' : 'A note (optional)'}
          </label>
          <textarea
            id="st-note"
            rows={3}
            maxLength={2000}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={
              a.text_rule === 'required'
                ? 'Write your answer here'
                : 'Anything your mentor should know'
            }
            className={cn(
              'w-full rounded-xl border-2 bg-card px-3.5 py-3 text-[16px] outline-none focus:border-tone-blue',
              a.text_rule === 'required' && !note.trim() ? 'border-tone-amber/70' : 'border-border',
            )}
          />
        </section>
      )}

      {error && (
        <p
          role="alert"
          className="rounded-xl bg-tone-rose-soft px-4 py-3 text-[15px] text-tone-rose"
        >
          {error}
        </p>
      )}

      <button
        type="button"
        disabled={!ready || send.isPending}
        onClick={submit}
        className="relative flex h-[60px] w-full items-center justify-center gap-2 overflow-hidden rounded-2xl bg-tone-blue text-[18px] font-semibold text-white disabled:opacity-50"
      >
        {send.isPending && (
          <span
            className="absolute inset-y-0 left-0 bg-white/20 transition-[width]"
            style={{ width: `${send.progress}%` }}
            aria-hidden
          />
        )}
        <span className="relative inline-flex items-center gap-2">
          {send.isPending ? (
            <Loader2 className="size-5 animate-spin" aria-hidden />
          ) : (
            <Send className="size-5" aria-hidden />
          )}
          {send.isPending
            ? send.progress < 100
              ? `Sending… ${send.progress}%`
              : 'Saving…'
            : 'Send'}
        </span>
      </button>
      {!ready && !send.isPending && (
        <p className="text-center text-[14px] text-muted-foreground">
          {!enoughPhotos
            ? `Add ${a.photos_min - photos.length} more photo${a.photos_min - photos.length === 1 ? '' : 's'} to send.`
            : a.link_rule === 'required' && !linkCheck
              ? 'Add your link to send.'
              : a.text_rule === 'required' && !note.trim()
                ? 'Write your answer to send.'
                : shrinking
                  ? 'Getting your photos ready…'
                  : ''}
        </p>
      )}
    </div>
  )
}

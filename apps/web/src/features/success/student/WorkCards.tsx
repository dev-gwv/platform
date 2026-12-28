import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { Check, CheckCircle2, Circle, Clock3, FileText, HardDrive, ImageOff, Images, Link2, Loader2, Play, RotateCcw, Upload, UserCheck } from 'lucide-react'
import { shortLink, videoLink } from '@ipc/domain'
import type { StLinkCheck, StStudentAssignment, StStudentState, StStudentSubmission } from '@ipc/contracts'
import { cn } from '@/shared/ui/cn'
import { CHECK_WATCH_MS } from '../student-api'
import { usePhotoUrl } from '../photo'
import { checkSaid, whatToChange } from './check-note'
import { ProofChips } from './MissionVisuals'
import { workTitle } from './journey'
import { CARD, CoachButton, EYEBROW, PRIMARY, QUIET } from './ui'
import { isOver } from './when'
import { W } from './words'

/**
 * The student's assignment card (0326, reworked 0344): what to send and by
 * when, what they sent, and the check's answer inside the same card.
 */

const sendLink = (a: StStudentAssignment) => ({ to: '/success/app/work/$id/send', params: { id: a.id } }) as const

/** A photo the student sent: fetched with their own token. */
export function SentPhoto({
  id,
  who = 'student',
  mime,
  className,
}: {
  id: string
  who?: 'student' | 'studio'
  /** A PDF (0332) shows as a tile that opens it. */
  mime?: string
  className?: string
}) {
  const { url, failed } = usePhotoUrl(id, who)
  if (url && mime === 'application/pdf')
    return (
      <a
        href={url}
        target="_blank"
        rel="noreferrer"
        className={cn('flex aspect-[4/3] w-full flex-col items-center justify-center gap-1 rounded-xl border border-border bg-muted text-[13px] text-muted-foreground', className)}
      >
        <FileText className="size-7 text-tone-blue" aria-hidden /> {W.work.openPdf}
      </a>
    )
  if (url) return <img src={url} alt="" className={cn('aspect-[4/3] w-full rounded-xl object-cover', className)} />
  return (
    <span className={cn('flex aspect-[4/3] w-full items-center justify-center rounded-xl bg-muted text-muted-foreground', className)}>
      {failed ? <ImageOff className="size-5" aria-label={W.work.couldNotLoad} /> : <Loader2 className="size-5 animate-spin" aria-label={W.common.loading} />}
    </span>
  )
}

/** A link the student sent, with what the server found there. */
export function SentLink({ url, check }: { url: string; check?: StLinkCheck | undefined }) {
  const kind = videoLink(url)?.kind ?? 'youtube'
  return (
    <a href={url} target="_blank" rel="noreferrer" className="flex min-h-[52px] items-center gap-3 rounded-xl border border-border bg-card px-3.5">
      {kind === 'youtube' ? (
        <Play className="size-5 shrink-0 fill-tone-rose text-tone-rose" aria-hidden />
      ) : kind === 'drive' ? (
        <HardDrive className="size-5 shrink-0 text-tone-blue" aria-hidden />
      ) : (
        <Link2 className="size-5 shrink-0 text-tone-teal" aria-hidden />
      )}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px]">{shortLink(url)}</span>
        {check?.opens === false && <span className="block text-[13px] text-tone-rose">{check.note}</span>}
      </span>
      <span className="shrink-0 rounded-full bg-muted px-2.5 py-1 text-[13px] text-muted-foreground">{kind === 'youtube' ? 'YouTube' : kind === 'drive' ? 'Drive' : 'Link'}</span>
    </a>
  )
}

/** "3 photos, screenshots or PDFs · a link (YouTube, Google Drive or any page)". */
export function proofWords(a: Pick<StStudentAssignment, 'photos_min' | 'photos_max' | 'link_rule' | 'text_rule'>): string {
  const parts: string[] = []
  if (a.photos_max > 0) parts.push(W.work.proof.photos(a.photos_min, a.photos_max))
  if (a.link_rule !== 'none') parts.push(a.link_rule === 'optional' ? W.work.proof.linkIfAny : W.work.proof.link)
  if (a.text_rule === 'required') parts.push(W.work.proof.answer)
  const s = parts.join(' · ')
  return s ? s[0]!.toUpperCase() + s.slice(1) : ''
}

/**
 * What was sent. The photos are fetched only when asked for: each is the
 * whole file, and on weak data ten of them for a row of thumbnails is a
 * minute of waiting nobody chose.
 */
export function SentFiles({ sub }: { sub: StStudentSubmission }) {
  const [show, setShow] = useState(false)
  if (sub.files_removed)
    return (
      <p className="mt-3 flex items-center gap-2 rounded-xl bg-muted px-3.5 py-2.5 text-[14px] text-muted-foreground">
        <Images className="size-4 shrink-0" aria-hidden /> {W.work.removed(sub.files_removed.count, sub.files_removed.at)}
      </p>
    )
  if (!sub.files.length) return null
  const photosOnly = sub.files.every((f) => f.mime.startsWith('image/'))
  return show ? (
    <div className="mt-3 grid grid-cols-3 gap-2">
      {sub.files.map((f) => (
        <SentPhoto key={f.id} id={f.id} mime={f.mime} />
      ))}
    </div>
  ) : (
    <div className="mt-3 flex items-center gap-3 rounded-xl bg-muted px-3.5 py-2">
      <Images className="size-5 shrink-0 text-muted-foreground" aria-hidden />
      <span className="min-w-0 flex-1 text-[15px]">{W.work.sentFiles(sub.files.length, photosOnly)}</span>
      <button type="button" onClick={() => setShow(true)} className="min-h-[44px] shrink-0 rounded-lg border border-border bg-card px-4 text-[15px] font-semibold">
        {W.work.showPhotos}
      </button>
    </div>
  )
}

/** What the coach wrote. Two lines of it at most stand open: the video and the pictures come first. */
export function Details({ text }: { text: string }) {
  // The automatic ask says in words what the pictures above it show.
  if (/^Send your work for this mission:/.test(text)) return null
  return <Words text={text} />
}
function Words({ text }: { text: string }) {
  const long = text.length > 110 || text.trim().split('\n').length > 2
  const [open, setOpen] = useState(!long)
  return (
    <div className="mt-3">
      <p className={cn('whitespace-pre-line break-words text-[15px] leading-relaxed text-muted-foreground', !open && 'line-clamp-2')}>{text}</p>
      {long && (
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={cn(QUIET, 'mt-2')}>
          <FileText className="size-4" aria-hidden /> {open ? W.work.readLess : W.work.readMore}
        </button>
      )}
    </div>
  )
}

/** The work card on a mission (or a monthly assignment's page), with its check inside. */
export function AssignmentCard({ a, s, now }: { a: StStudentAssignment; s: StStudentState; now: number }) {
  const sub = a.submission
  const again = sub?.status === 'needs_redo'
  const canSend = a.open && (!sub || again)
  const canChange = a.open && !!sub && !again && sub.status !== 'passed'
  const late = isOver(a.due_at, now)
  const opensLater = !a.open && !sub
  return (
    <section className={CARD}>
      <h2 className={cn(EYEBROW, 'mb-1.5')}>{a.kind === 'monthly' ? (a.due_at ? W.missions.monthlyOf(a.due_at) : W.missions.monthly) : W.work.heading}</h2>
      {workTitle(a) !== `Mission ${a.mission_number}` && <p className="text-[18px] font-bold leading-snug">{a.title}</p>}
      {!sub && <ProofChips a={a} />}
      {a.instructions && <Details text={a.instructions} />}

      {!sub && (
        <p className="mt-3 flex items-center gap-2 text-[14.5px] font-medium">
          <Clock3 className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          {opensLater
            ? a.opens_at && !isOver(a.opens_at, now)
              ? W.work.opensOn(a.opens_at, now)
              : W.work.opensAfterLive
            : !a.due_at
              ? W.next.noDue
              : late
                ? W.work.wasDue(a.due_at)
                : W.work.due(a.due_at, now)}
        </p>
      )}

      {sub && (
        <>
          <SentFiles sub={sub} />
          {sub.links.length > 0 && (
            <div className="mt-2.5 space-y-2">
              {sub.links.map((l) => (
                <SentLink key={l} url={l} check={sub.link_checks.find((c) => c.url === l)} />
              ))}
            </div>
          )}
          {sub.note && <p className="mt-2.5 whitespace-pre-line break-words rounded-xl bg-muted px-3.5 py-2.5 text-[14.5px]">{sub.note}</p>}
          <p className="mt-2.5 text-[14px] text-muted-foreground">
            {W.work.sentOn(sub.submitted_at)}
            {sub.attempts > 1 ? ` · ${W.work.sentTimes(sub.attempts)}` : ''}
          </p>
          <CheckBlock sub={sub} now={now} />
        </>
      )}

      {canSend && (
        <Link {...sendLink(a)} className={cn(PRIMARY, 'mt-3.5')}>
          {again ? <RotateCcw className="size-5" aria-hidden /> : <Upload className="size-5" aria-hidden />} {again ? W.work.sendAgain : W.work.sendThis}
        </Link>
      )}
      {(canChange || a.how_to_url || canSend) && (
        <div className="mt-2.5 flex flex-wrap gap-2">
          {canChange && (
            <Link {...sendLink(a)} className={QUIET}>
              {W.work.change}
            </Link>
          )}
          {a.how_to_url && (
            <a href={a.how_to_url} target="_blank" rel="noreferrer" className={QUIET}>
              <Play className="size-4" aria-hidden /> {W.work.howTo}
            </a>
          )}
          {canSend && <CoachButton s={s} about={W.toCoach.work(a)} label={W.work.stuck} fallbackEmail={a.help_email} />}
        </div>
      )}
    </section>
  )
}

/** The check's answer: one status line with an icon, then what was found, in the order it was checked. */
export function CheckBlock({ sub, now, className }: { sub: StStudentSubmission; now: number; className?: string }) {
  const checking = sub.status === 'ai_checking' || sub.status === 'submitted'
  const waitingLong = checking && now - new Date(sub.submitted_at).getTime() > CHECK_WATCH_MS
  const again = sub.status === 'needs_redo'
  const passed = sub.status === 'passed'
  const aiRan = !!sub.ai_checked_at && sub.ai_checks.length > 0
  const said = checkSaid(sub)
  const change = again ? whatToChange(sub) : null
  return (
    <div className={cn('mt-3.5 border-t border-border pt-3.5', className)} aria-live="polite">
      <div className="flex items-center gap-2.5">
        {checking ? (
          <Loader2 className={cn('size-5 shrink-0 text-tone-violet', !waitingLong && 'animate-spin')} aria-hidden />
        ) : passed ? (
          <CheckCircle2 className="size-6 shrink-0 text-tone-green" aria-hidden />
        ) : again ? (
          <RotateCcw className="size-5 shrink-0 text-tone-amber" aria-hidden />
        ) : (
          <UserCheck className="size-5 shrink-0 text-tone-violet" aria-hidden />
        )}
        <p className={cn('min-w-0 flex-1 text-[16px] font-semibold leading-snug', passed && 'text-tone-green')}>
          {checking ? (waitingLong ? W.check.stillChecking : W.check.checking) : passed ? W.check.passed : again ? W.check.again : W.check.withCoach}
        </p>
        {sub.ai_score !== null && !checking && !again && (
          <span className="shrink-0 rounded-full border border-border bg-muted px-2.5 py-1 text-[14px] font-semibold">{W.check.score(sub.ai_score)}</span>
        )}
      </div>

      {change && (
        <p className="mt-2.5 whitespace-pre-line break-words rounded-xl border border-tone-amber/40 bg-tone-amber-soft/60 px-3.5 py-2.5 text-[15px]">
          <span className="font-semibold">{sub.review_note ? W.check.coachSaid(sub.reviewed_by_name) : W.check.whatToChange}: </span>
          {change}
        </p>
      )}

      {!checking && sub.ai_checks.length > 0 && (
        <ul className="mt-3 space-y-2">
          {sub.ai_checks.map((r, i) => (
            <li key={`${i}-${r.criterion}`} className="flex items-start gap-2.5 text-[15px]">
              {r.ok ? (
                <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-tone-green-soft text-tone-green">
                  <Check className="size-3.5" strokeWidth={3} aria-label={W.check.yes} />
                </span>
              ) : (
                <Circle className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-label={W.check.notYet} />
              )}
              <span className="min-w-0 break-words">
                {r.criterion}
                {r.note && <span className="text-muted-foreground"> · {r.note}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
      {/* Only what a check really said: never the server's line for a send no check looked at. */}
      {!checking && !again && said && (aiRan || passed) && <p className="mt-3 break-words text-[15px] leading-relaxed">{said}</p>}
      {!again && sub.review_note && (
        <p className="mt-3 whitespace-pre-line break-words rounded-xl bg-muted px-3.5 py-2.5 text-[15px]">
          <span className="font-medium">{W.check.coachSaid(sub.reviewed_by_name)}:</span> {sub.review_note}
        </p>
      )}
      {sub.links.length > 0 && aiRan && !checking && <p className="mt-3 text-[13px] text-muted-foreground">{W.check.video}</p>}
      {sub.reviewed_at && passed && (
        <p className="mt-2 flex items-center gap-1.5 text-[14px] text-muted-foreground">
          <UserCheck className="size-4 shrink-0" aria-hidden /> {W.check.confirmed(sub.reviewed_by_name, sub.reviewed_at)}
        </p>
      )}
    </div>
  )
}

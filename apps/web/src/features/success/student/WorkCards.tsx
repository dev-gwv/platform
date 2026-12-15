import { Link } from '@tanstack/react-router'
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock3,
  FileText,
  HardDrive,
  ImageOff,
  Link2,
  Loader2,
  Mail,
  Play,
  Sparkles,
  Upload,
  UserCheck,
} from 'lucide-react'
import { shortLink, videoLink } from '@ipc/domain'
import type { StLinkCheck, StStudentAssignment, StStudentSubmission } from '@ipc/contracts'
import { cn } from '@/shared/ui/cn'
import { istDay, istWhen, dueWords, sentWords } from '../format'
import { usePhotoUrl } from '../api-work'

/**
 * The student's assignment cards (0326), as approved: the Assignment card
 * (what to send, the deadline, what they sent), the violet AI check card
 * (verdict, score, a tick per criterion, the summary, "Mentor X confirmed"),
 * and Home's "Due in N days" card.
 */

const sendLink = (a: StStudentAssignment) =>
  ({ to: '/success/app/work/$id/send', params: { id: a.id } }) as const

/** A photo the student sent: fetched with their own token. */
export function SentPhoto({
  id,
  who = 'student',
  mime,
  className,
}: {
  id: string
  who?: 'student' | 'studio'
  /** A PDF (0330) shows as a tile that opens it. */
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
        className={cn(
          'flex aspect-[4/3] w-full flex-col items-center justify-center gap-1 rounded-xl border border-border bg-muted text-[13px] text-muted-foreground',
          className,
        )}
      >
        <FileText className="size-7 text-tone-rose" aria-hidden /> Open PDF
      </a>
    )
  if (url)
    return (
      <img
        src={url}
        alt=""
        className={cn('aspect-[4/3] w-full rounded-xl object-cover', className)}
      />
    )
  return (
    <span
      className={cn(
        'flex aspect-[4/3] w-full items-center justify-center rounded-xl bg-muted text-muted-foreground',
        className,
      )}
    >
      {failed ? (
        <ImageOff className="size-5" aria-label="Could not load" />
      ) : (
        <Loader2 className="size-5 animate-spin" aria-label="Loading" />
      )}
    </span>
  )
}

/** A link the student sent, with what the server found there. */
export function SentLink({ url, check }: { url: string; check?: StLinkCheck | undefined }) {
  const kind = videoLink(url)?.kind ?? 'youtube'
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      className="flex min-h-[52px] items-center gap-3 rounded-xl border border-border bg-card px-3.5"
    >
      {kind === 'youtube' ? (
        <Play className="size-5 shrink-0 fill-tone-rose text-tone-rose" aria-hidden />
      ) : kind === 'drive' ? (
        <HardDrive className="size-5 shrink-0 text-tone-blue" aria-hidden />
      ) : (
        <Link2 className="size-5 shrink-0 text-tone-teal" aria-hidden />
      )}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px]">{shortLink(url)}</span>
        {check?.opens === false && (
          <span className="block text-[13px] text-tone-rose">{check.note}</span>
        )}
      </span>
      <span className="shrink-0 rounded-full bg-muted px-2.5 py-1 text-[13px] text-muted-foreground">
        {kind === 'youtube' ? 'YouTube' : kind === 'drive' ? 'Drive' : 'Link'}
      </span>
    </a>
  )
}

/** "3 photos or screenshots · a YouTube or Google Drive link". */
export function proofWords(
  a: Pick<StStudentAssignment, 'photos_min' | 'photos_max' | 'link_rule' | 'text_rule'>,
): string {
  const parts: string[] = []
  if (a.photos_max > 0) {
    const n =
      a.photos_min === a.photos_max
        ? `${a.photos_max}`
        : a.photos_min > 0
          ? `${a.photos_min} to ${a.photos_max}`
          : `Up to ${a.photos_max}`
    parts.push(`${n} photo${a.photos_max === 1 ? '' : 's'}, screenshots or PDFs`)
  }
  if (a.link_rule !== 'none')
    parts.push(
      `${a.link_rule === 'optional' ? 'a link if you have one' : 'a link'} (YouTube, Google Drive or any page)`,
    )
  if (a.text_rule === 'required') parts.push('a short written answer')
  const s = parts.join(' · ')
  return s ? s[0]!.toUpperCase() + s.slice(1) : ''
}

/** The Assignment card on a mission (or a monthly assignment's page). */
export function AssignmentCard({ a }: { a: StStudentAssignment }) {
  const sub = a.submission
  const canSend = a.open && sub?.status !== 'passed'
  return (
    <section className="rounded-2xl border border-border bg-card p-4 shadow-sm">
      <h2 className="mb-1.5 text-[13px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
        {a.kind === 'monthly' ? 'This month’s assignment' : 'Assignment'}
      </h2>
      <p className="text-[17px] font-semibold leading-snug">{a.title}</p>
      {a.instructions && (
        <p className="mt-1.5 whitespace-pre-line text-[15px] leading-relaxed text-muted-foreground">
          {a.instructions}
        </p>
      )}
      {!sub && <p className="mt-2 text-[14px] text-muted-foreground">Send: {proofWords(a)}</p>}

      {sub && sub.files.length > 0 && (
        <div className="mt-3 grid grid-cols-3 gap-2">
          {sub.files.map((f) => (
            <SentPhoto key={f.id} id={f.id} mime={f.mime} />
          ))}
        </div>
      )}
      {sub && sub.links.length > 0 && (
        <div className="mt-2.5 space-y-2">
          {sub.links.map((l) => (
            <SentLink key={l} url={l} check={sub.link_checks.find((c) => c.url === l)} />
          ))}
        </div>
      )}
      {sub?.note && (
        <p className="mt-2.5 rounded-xl bg-muted px-3.5 py-2.5 text-[14px]">{sub.note}</p>
      )}

      <p
        className={cn(
          'mt-3 text-[14px]',
          !sub && a.due_at && new Date(a.due_at).getTime() < Date.now()
            ? 'text-tone-rose'
            : 'text-muted-foreground',
        )}
      >
        {sub
          ? sentWords(sub.submitted_at, a.due_at) +
            (sub.attempts > 1 ? ` · sent ${sub.attempts} times` : '')
          : !a.open
            ? `Opens after the live · due ${istWhen(a.due_at)}`
            : `${dueWords(a.due_at)} · ${istWhen(a.due_at)}`}
      </p>

      {(canSend || a.how_to_url) && (
        <div className="mt-3 flex gap-2.5">
          {canSend && (
            <Link
              {...sendLink(a)}
              className="flex h-[52px] flex-1 items-center justify-center gap-2 rounded-xl bg-tone-blue text-[16px] font-semibold text-white"
            >
              <Upload className="size-5" aria-hidden />{' '}
              {sub ? (sub.status === 'needs_redo' ? 'Redo' : 'Send again') : 'Submit'}
            </Link>
          )}
          {a.how_to_url && <HowTo href={a.how_to_url} wide={!canSend} />}
        </div>
      )}
      {a.help_email && (
        <a
          href={`mailto:${a.help_email}`}
          className="mt-2 inline-flex min-h-[44px] items-center gap-1.5 text-[14px] text-muted-foreground"
        >
          <Mail className="size-4" aria-hidden /> Stuck? Write to {a.help_email}
        </a>
      )}
    </section>
  )
}

function HowTo({ href, wide }: { href: string; wide?: boolean }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className={cn(
        'flex h-[52px] items-center justify-center gap-2 rounded-xl border border-border bg-card px-5 text-[16px] font-medium',
        wide && 'flex-1',
      )}
    >
      <Play className="size-4" aria-hidden /> How to
    </a>
  )
}

const VERDICT: Record<StStudentSubmission['status'], string> = {
  passed: 'Passed',
  needs_redo: 'Please redo',
  needs_review: 'With your mentor',
  ai_checking: 'Checking…',
  submitted: 'Checking…',
}

/** The violet AI check card: verdict, score, a tick per criterion, the summary, and who confirmed it. */
export function AiCheckCard({ sub, criteria }: { sub: StStudentSubmission; criteria: string[] }) {
  const checking = sub.status === 'ai_checking' || sub.status === 'submitted'
  const mentor = !!sub.reviewed_at
  const aiRan = !!sub.ai_checked_at && sub.ai_checks.length > 0
  // "AI check: …" only when the AI did check it; a mentor's own decision says just what it is.
  const title = aiRan || checking ? `AI check: ${VERDICT[sub.status]}` : VERDICT[sub.status]
  return (
    <section
      className="rounded-2xl border border-tone-violet/30 bg-tone-violet-soft p-4"
      aria-live="polite"
    >
      <div className="flex items-center gap-2">
        {checking ? (
          <Loader2 className="size-5 animate-spin text-tone-violet" aria-hidden />
        ) : (
          <Sparkles className="size-5 text-tone-violet" aria-hidden />
        )}
        <h2
          className={cn(
            'flex-1 text-[17px] font-semibold',
            sub.status === 'needs_redo' ? 'text-tone-rose' : 'text-tone-violet',
          )}
        >
          {title}
        </h2>
        {sub.ai_score !== null && !checking && (
          <span className="rounded-full bg-card px-2.5 py-1 text-[14px] font-semibold text-tone-violet">
            {sub.ai_score}/10
          </span>
        )}
      </div>
      {checking && (
        <p className="mt-2 text-[15px]">The AI is checking it — usually under a minute.</p>
      )}
      {sub.status === 'needs_review' && !mentor && (
        <p className="mt-2 text-[15px]">
          Your mentor will look at this one and confirm it. Nothing more to do for now.
        </p>
      )}
      {!checking && sub.ai_checks.length > 0 && (
        <ul className="mt-3 space-y-2">
          {criteria.map((c) => {
            const r = sub.ai_checks.find((x) => x.criterion === c)
            if (!r) return null
            return (
              <li key={c} className="flex items-start gap-2.5 text-[15px]">
                {r.ok ? (
                  <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-card text-tone-green">
                    <Check className="size-3.5" strokeWidth={3} aria-label="Yes" />
                  </span>
                ) : (
                  <AlertTriangle
                    className="mt-0.5 size-5 shrink-0 text-tone-amber"
                    aria-label="Not yet"
                  />
                )}
                <span>
                  {c}
                  {r.note && <span className="text-muted-foreground"> · {r.note}</span>}
                </span>
              </li>
            )
          })}
        </ul>
      )}
      {!checking && sub.ai_summary && (
        <p className="mt-3 text-[15px] leading-relaxed">{sub.ai_summary}</p>
      )}
      {sub.review_note && (
        <p className="mt-3 rounded-xl bg-card px-3.5 py-2.5 text-[15px]">
          <span className="font-medium">{sub.reviewed_by_name}:</span> {sub.review_note}
        </p>
      )}
      {sub.links.length > 0 && aiRan && (
        <p className="mt-3 text-[13px] text-muted-foreground">
          For a video, the AI checks the link and its title — not the video itself.
        </p>
      )}
      {mentor && (
        <p className="mt-2 inline-flex items-center gap-1.5 text-[14px] text-muted-foreground">
          <UserCheck className="size-4" aria-hidden /> Mentor {sub.reviewed_by_name} confirmed ·{' '}
          {istDay(sub.reviewed_at)}
        </p>
      )}
    </section>
  )
}

/** Which assignment Home shows: the next one to send (or redo), else the latest send still being checked or just passed. */
export function homeAssignment(
  list: StStudentAssignment[],
  now = Date.now(),
): StStudentAssignment | null {
  const due = (a: StStudentAssignment) =>
    a.due_at ? new Date(a.due_at).getTime() : Number.MAX_SAFE_INTEGER
  const todo = list.filter((a) => a.open && (!a.submission || a.submission.status === 'needs_redo'))
  // The next deadline still ahead first; else the latest one that has passed (late still earns a share).
  const ahead = todo.filter((a) => due(a) >= now).sort((a, b) => due(a) - due(b))
  if (ahead[0]) return ahead[0]
  const behind = todo.filter((a) => due(a) < now).sort((a, b) => due(b) - due(a))
  if (behind[0]) return behind[0]
  const recent = list
    .filter(
      (a) =>
        a.submission &&
        (a.submission.status !== 'passed' ||
          now - new Date(a.submission.submitted_at).getTime() < 7 * 86_400_000),
    )
    .sort((a, b) => b.submission!.submitted_at.localeCompare(a.submission!.submitted_at))
  return recent[0] ?? null
}

/** Home's card: amber while due, rose when late, green once sent. */
export function DueCard({ a }: { a: StStudentAssignment }) {
  const sub = a.submission
  const late = !!a.due_at && new Date(a.due_at).getTime() < Date.now()
  const sent = !!sub && sub.status !== 'needs_redo'
  const tone = sent ? 'green' : late ? 'rose' : 'amber'
  const BOX = {
    green: 'border-tone-green/40 bg-tone-green-soft/60',
    rose: 'border-tone-rose/40 bg-tone-rose-soft/60',
    amber: 'border-tone-amber/40 bg-tone-amber-soft/60',
  }
  const PILL = {
    green: 'bg-tone-green-soft text-tone-green',
    rose: 'bg-tone-rose-soft text-tone-rose',
    amber: 'bg-tone-amber-soft text-tone-amber',
  }
  const label = !sub
    ? dueWords(a.due_at)
    : sub.status === 'needs_redo'
      ? late
        ? `Redo · ${dueWords(a.due_at)}`
        : 'Redo asked'
      : sub.status === 'passed'
        ? 'Passed'
        : sub.status === 'needs_review'
          ? 'Sent · with your mentor'
          : 'Sent · AI checking…'
  const Icon = sent
    ? sub!.status === 'passed'
      ? CheckCircle2
      : sub!.status === 'needs_review'
        ? UserCheck
        : Loader2
    : Clock3
  return (
    <section className={cn('rounded-2xl border-2 p-4', BOX[tone])}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span
          className={cn(
            'inline-flex h-[30px] items-center gap-1.5 rounded-full px-3 text-[14px] font-semibold',
            PILL[tone],
          )}
        >
          <Icon className={cn('size-4', Icon === Loader2 && 'animate-spin')} aria-hidden /> {label}
        </span>
        {a.due_at && <span className="text-[14px] text-muted-foreground">{istWhen(a.due_at)}</span>}
      </div>
      <Link
        to={a.mission_number ? '/success/app/missions/$n' : '/success/app/work/$id'}
        params={a.mission_number ? { n: String(a.mission_number) } : { id: a.id }}
        className="mt-2.5 block text-[18px] font-semibold leading-snug"
      >
        {a.kind === 'monthly' ? 'This month' : `Week ${a.mission_number}`}: {a.title}
      </Link>
      {sent && sub?.ai_summary && (
        <p className="mt-1.5 line-clamp-2 text-[14px] text-muted-foreground">{sub.ai_summary}</p>
      )}
      <div className="mt-3.5 flex gap-2.5">
        {!sent ? (
          <Link
            {...sendLink(a)}
            className="flex h-[52px] flex-1 items-center justify-center gap-2 rounded-xl bg-tone-blue text-[16px] font-semibold text-white"
          >
            <Upload className="size-5" aria-hidden /> {sub ? 'Redo' : 'Submit'}
          </Link>
        ) : (
          <Link
            to={a.mission_number ? '/success/app/missions/$n' : '/success/app/work/$id'}
            params={a.mission_number ? { n: String(a.mission_number) } : { id: a.id }}
            className="flex h-[52px] flex-1 items-center justify-center rounded-xl border border-border bg-card text-[16px] font-semibold"
          >
            See the check
          </Link>
        )}
        {a.how_to_url && <HowTo href={a.how_to_url} />}
      </div>
    </section>
  )
}

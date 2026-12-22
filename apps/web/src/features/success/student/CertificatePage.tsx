import { useEffect, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useQueryClient } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight, Clock3, Download, Loader2, Printer, RotateCcw, Share2, Upload } from 'lucide-react'
import { printedName, validPrintedName, waShare } from '@ipc/domain'
import type { StCertificateBrief, StCertificateDoc, StStudentState } from '@ipc/contracts'
import { ApiError } from '@/shared/api/client'
import { cn } from '@/shared/ui/cn'
import { Skeleton } from '@/shared/ui/skeleton'
import { CertificateCanvas } from '../certificate/CertificateCanvas'
import { canShareFile, isIos, saveFile, shareFile, shareWords } from '../certificate/render'
import { useCertificateFiles } from '../certificate/useCertificateFiles'
import { studentKeys, useFixCertificateName, useStudentCertificate } from '../student-api'
import { heldCertificate, journeyOf } from './journey'
import { JourneyCard } from './JourneyCard'
import { markMomentSeen, markNameConfirmed, nameConfirmed } from './moment'
import { tidyName } from './sign-in'
import { Ask, CARD, CoachButton, OUTLINE, PRIMARY, QUIET, Tile, useNow } from './ui'
import { W, missionShort } from './words'

/**
 * The student's certificate (0344): the first time, "is your name right?";
 * then the picture, Save to phone, Share and a PDF for printing. Before they
 * have one: the same journey card as Home, with what is still to send.
 */
export function StudentCertificate({ s }: { s: StStudentState }) {
  const held = heldCertificate(s)
  return (
    <div className="space-y-4">
      <Link to="/success/app" className="-ml-1 inline-flex h-[44px] items-center gap-0.5 pr-3 text-[16px] font-medium text-muted-foreground">
        <ChevronLeft className="size-5" aria-hidden /> {W.tabs.home}
      </Link>
      <h1 className="text-[26px] font-bold leading-tight tracking-tight">{held ? W.certificate.yours : W.certificate.title}</h1>
      {held ? <Held s={s} brief={held} /> : <NotYet s={s} />}
    </div>
  )
}

/** No certificate yet: where they stand, and the list of what is still to send. */
function NotYet({ s }: { s: StStudentState }) {
  const now = useNow()
  const j = journeyOf(s)
  const missing = s.graduation.missing
  const shown = missing.slice(0, 4)
  if (j.kind === 'plain') return <p className={cn(CARD, 'text-[16px]')}>{W.certificate.notYet}</p>
  return (
    <>
      <JourneyCard s={s} now={now} greet={false} />
      {j.kind === 'going' && shown.length > 0 && (
        <section>
          <h2 className="mb-2 px-1 text-[17px] font-semibold leading-snug">{W.certificate.need(s.graduation.left)}</h2>
          <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
            {shown.map((m) => {
              const name = m.mission_number !== null ? missionShort(m.mission_number) : m.title
              const line = !m.open ? W.work.opensAfterLive : m.state === 'redo' ? W.home.rowAgain : m.mission_number !== null ? m.title : W.missions.monthly
              const inner = (
                <>
                  <Tile icon={!m.open ? Clock3 : m.state === 'redo' ? RotateCcw : Upload} tone={m.open ? 'blue' : 'muted'} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[16px] font-semibold">{name}</span>
                    <span className="block truncate text-[14px] text-muted-foreground">{line}</span>
                  </span>
                  {m.open && <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />}
                </>
              )
              return (
                <li key={m.assignment_id}>
                  {m.open ? (
                    <Link to="/success/app/work/$id/send" params={{ id: m.assignment_id }} className="flex min-h-[64px] items-center gap-3 px-3.5 py-2.5">
                      {inner}
                    </Link>
                  ) : (
                    <div className="flex min-h-[64px] items-center gap-3 px-3.5 py-2.5">{inner}</div>
                  )}
                </li>
              )
            })}
          </ul>
          {missing.length > shown.length && (
            <Link to="/success/app/missions" className={cn(QUIET, 'mt-2')}>
              {W.home.andMore(missing.length - shown.length)} <ChevronRight className="size-4" aria-hidden />
            </Link>
          )}
        </section>
      )}
    </>
  )
}

function Held({ s, brief }: { s: StStudentState; brief: StCertificateBrief }) {
  const qc = useQueryClient()
  const q = useStudentCertificate(true)
  const [confirmed, setConfirmed] = useState(() => nameConfirmed(brief.code))
  const [editing, setEditing] = useState(false)
  // Looking at it here is having seen it: the graduation moment does not open over it afterwards.
  useEffect(() => {
    markMomentSeen(brief.code)
  }, [brief.code])
  const gone = q.error instanceof ApiError && (q.error.status === 410 || q.error.status === 404)
  useEffect(() => {
    // The certificate was taken back (or is not there) since the state was read: read the state again.
    if (gone) void qc.invalidateQueries({ queryKey: studentKeys.me })
  }, [gone, qc])

  if (q.isPending) return <Drawing />
  if (q.isError || !q.data) {
    return (
      <section className={cn(CARD, 'space-y-3 text-center')} role="alert">
        <p className="text-[16px] font-semibold">{gone ? (q.error instanceof ApiError && q.error.status === 410 ? W.waiting.takenBack : W.certificate.notYet) : W.common.didNotLoad}</p>
        {!gone && <p className="text-[15px] text-muted-foreground">{q.error instanceof ApiError ? q.error.message : W.common.wrong}</p>}
        {gone ? (
          <CoachButton s={s} about={W.toCoach.takenBack} className={OUTLINE} />
        ) : (
          <button type="button" className={PRIMARY} onClick={() => void q.refetch()}>
            {W.common.tryAgain}
          </button>
        )}
      </section>
    )
  }
  const doc = q.data
  const canFix = s.graduation.name_fix_left

  if (editing)
    return (
      <NameEdit
        doc={doc}
        onCancel={() => setEditing(false)}
        onSaved={() => {
          markNameConfirmed(brief.code)
          setConfirmed(true)
          setEditing(false)
        }}
      />
    )

  if (!confirmed)
    return (
      <section className={cn(CARD, 'space-y-4')}>
        <div>
          <p className="text-[16px] text-muted-foreground">{W.certificate.nameIs}</p>
          <p className="mt-1 break-words text-[28px] font-bold leading-tight tracking-tight">{doc.certificate.name}</p>
        </div>
        <button
          type="button"
          className={PRIMARY}
          onClick={() => {
            markNameConfirmed(brief.code)
            setConfirmed(true)
          }}
        >
          {W.certificate.nameRight}
        </button>
        {canFix ? (
          <button type="button" className={OUTLINE} onClick={() => setEditing(true)}>
            {W.certificate.nameChange}
          </button>
        ) : (
          <CoachButton s={s} about={W.toCoach.name} label={W.certificate.nameWrong} className={OUTLINE} />
        )}
      </section>
    )

  return (
    <>
      <Picture doc={doc} />
      <p className="px-1 text-center text-[14px] text-muted-foreground">{W.certificate.number(doc.certificate.number, doc.certificate.issued_at)}</p>
      <div className="flex justify-center">
        {canFix ? (
          <button type="button" className={QUIET} onClick={() => setEditing(true)}>
            {W.certificate.nameFix}
          </button>
        ) : (
          <CoachButton s={s} about={W.toCoach.name} label={W.certificate.nameWrong} />
        )}
      </div>
    </>
  )
}

function Drawing() {
  return (
    <div role="status" className="space-y-3">
      <Skeleton className="aspect-[2000/1414] w-full rounded-lg" />
      <p className="flex items-center justify-center gap-2 text-[15px] text-muted-foreground">
        <Loader2 className="size-4 animate-spin" aria-hidden /> {W.certificate.drawing}
      </p>
    </div>
  )
}

/**
 * The certificate as a picture, with Save to phone, Share and the PDF. The
 * files are made when the page opens, so every button acts straight from the
 * tap (a phone only shares or saves a file from the tap itself).
 */
export function Picture({ doc, saveOnly }: { doc: StCertificateDoc; saveOnly?: boolean }) {
  const made = useCertificateFiles(doc)
  if (made.status === 'failed')
    return (
      <section className={cn(CARD, 'space-y-3 text-center')} role="alert">
        <p className="text-[16px] font-semibold leading-snug">{W.certificate.failed}</p>
        <button type="button" className={PRIMARY} onClick={made.retry}>
          {W.common.tryAgain}
        </button>
      </section>
    )
  if (made.status !== 'ready' || !made.files || !made.pictureUrl) return <Drawing />
  const { picture, pdf } = made.files
  const sharable = canShareFile(picture)
  const whatsapp = waShare(shareWords(doc))
  const save = () => {
    // An iPhone saves a picture through its share sheet (Save Image); everything else downloads it.
    if (isIos() && sharable) void shareFile(picture)
    else saveFile(picture)
  }
  const share = () => {
    void shareFile(picture).then((r) => {
      if (r === 'unsupported') window.location.assign(whatsapp)
    })
  }
  return (
    <>
      <img src={made.pictureUrl} alt={W.certificate.alt(doc.certificate.name)} className="block h-auto w-full rounded-lg border border-border bg-white shadow-md" />
      <p className="text-center text-[14px] text-muted-foreground">{W.certificate.hold}</p>
      <div className={cn('grid gap-2.5', saveOnly ? 'grid-cols-1' : 'grid-cols-2')}>
        <button type="button" className={PRIMARY} onClick={save}>
          <Download className="size-5" aria-hidden /> {saveOnly ? W.check_page.save : W.certificate.save}
        </button>
        {!saveOnly &&
          (sharable ? (
            <button type="button" className={OUTLINE} onClick={share}>
              <Share2 className="size-5" aria-hidden /> {W.certificate.share}
            </button>
          ) : (
            <a href={whatsapp} target="_blank" rel="noreferrer" className={OUTLINE}>
              <Share2 className="size-5" aria-hidden /> {W.certificate.share}
            </a>
          ))}
      </div>
      {!saveOnly && (
        <div className="flex justify-center">
          <button type="button" className={QUIET} onClick={() => saveFile(pdf)}>
            <Printer className="size-4" aria-hidden /> {W.certificate.pdf}
          </button>
        </div>
      )}
    </>
  )
}

/** One box; the certificate is redrawn as they type; then "one time only" is asked before it is saved. */
function NameEdit({ doc, onCancel, onSaved }: { doc: StCertificateDoc; onCancel: () => void; onSaved: () => void }) {
  const fix = useFixCertificateName()
  const [typed, setTyped] = useState(doc.certificate.name)
  const [asking, setAsking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // As it will be printed: spaces tidied, and a name typed all in one case given its capitals.
  const name = printedName(tidyName(typed))
  const valid = validPrintedName(name)
  const same = name === doc.certificate.name
  const preview: StCertificateDoc = { ...doc, certificate: { ...doc.certificate, name: valid ? name : doc.certificate.name } }

  function save() {
    setAsking(false)
    setError(null)
    fix.mutate(name, {
      onSuccess: onSaved,
      onError: (e) => setError(e instanceof ApiError ? e.message : W.common.wrong),
    })
  }

  return (
    <section className={cn(CARD, 'space-y-3')}>
      <label htmlFor="st-cert-name" className="block text-[16px] font-semibold">
        {W.certificate.nameLabel}
      </label>
      <input
        id="st-cert-name"
        autoComplete="name"
        autoCapitalize="words"
        value={typed}
        maxLength={60}
        onChange={(e) => setTyped(e.target.value)}
        className={cn(
          'h-[56px] w-full rounded-xl border-2 bg-card px-3.5 text-[19px] font-semibold outline-none',
          valid ? 'border-tone-green/60 focus:border-tone-green' : 'border-dashed border-tone-amber focus:border-tone-amber',
        )}
      />
      {!valid && typed.trim() !== '' && <p className="text-[14px] text-muted-foreground">{W.certificate.nameBad}</p>}
      {valid && same && <p className="text-[14px] text-muted-foreground">{W.certificate.nameSame}</p>}
      <CertificateCanvas doc={preview} label={W.certificate.alt(preview.certificate.name)} />
      {error && (
        <p role="alert" className="rounded-xl bg-muted px-3.5 py-2.5 text-[15px] font-medium">
          {error}
        </p>
      )}
      <button type="button" className={PRIMARY} disabled={!valid || same || fix.isPending} onClick={() => setAsking(true)}>
        {fix.isPending && <Loader2 className="size-5 animate-spin" aria-hidden />} {W.certificate.nameSave}
      </button>
      <Ask open={asking} title={W.certificate.nameOnce(name)} yes={W.certificate.nameSaveShort} onYes={save} onNo={() => setAsking(false)} />
      <button type="button" className={OUTLINE} disabled={fix.isPending} onClick={onCancel}>
        {W.common.cancel}
      </button>
    </section>
  )
}

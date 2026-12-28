import { useState } from 'react'
import { Check, ImagePlus, Link2, PenLine, Play, Trophy, Upload, Video, type LucideIcon } from 'lucide-react'
import type { StStudentAssignment, StStudentMission, StStudentState } from '@ipc/contracts'
import { LANG_LABEL, useHelpLang } from '@/features/help/lang'
import type { HelpLang } from '@/features/help/tutorials'
import { cn } from '@/shared/ui/cn'
import { Dialog, DialogContent } from '@/shared/ui/dialog'
import { coverIcon, coverTone } from './cover'
import { missionStage, type StepState } from './missions'
import { clockOf, missionVideo, studentPoster, studentVideoSrc, youtubeOf, type StudentVideo } from './videos'
import { W } from './words'

/** The viewfinder's four corners, over a mission's colours. */
function Frame({ className }: { className?: string }) {
  const c = 'absolute size-4 border-white/70'
  return (
    <span className={cn('pointer-events-none absolute inset-2.5', className)} aria-hidden>
      <span className={cn(c, 'left-0 top-0 rounded-tl-md border-l-2 border-t-2')} />
      <span className={cn(c, 'right-0 top-0 rounded-tr-md border-r-2 border-t-2')} />
      <span className={cn(c, 'bottom-0 left-0 rounded-bl-md border-b-2 border-l-2')} />
      <span className={cn(c, 'bottom-0 right-0 rounded-br-md border-b-2 border-r-2')} />
    </span>
  )
}

/** A mission's picture. `big` on its own page, small on the list. */
export function MissionCover({ n, title, big = false, dim = false, className }: { n: number; title: string; big?: boolean; dim?: boolean; className?: string }) {
  const Icon = coverIcon(title)
  return (
    <span className={cn('relative flex items-center justify-center overflow-hidden bg-gradient-to-br text-white', coverTone(n), dim && 'opacity-55 saturate-50', className)} aria-hidden>
      <span className="absolute -right-6 -top-10 size-32 rounded-full bg-white/15 blur-xl" />
      <span className={cn('absolute font-black leading-none tracking-tighter text-white/20', big ? '-bottom-5 right-3 text-[130px]' : '-bottom-2 right-1.5 text-[62px]')}>{n}</span>
      <Frame />
      <Icon className={cn('relative drop-shadow-md', big ? 'size-16' : 'size-9')} strokeWidth={1.6} />
    </span>
  )
}

const STEP_LOOK: Record<StepState, string> = {
  done: 'bg-tone-green text-white',
  now: 'bg-tone-blue text-white ring-4 ring-tone-blue/20',
  later: 'border-2 border-border bg-card text-muted-foreground',
}

/** Live class → Submit → Complete: where this mission stands, without a sentence. */
export function MissionPath({ s, m, a }: { s: Pick<StStudentState, 'graduation'>; m: StStudentMission; a: StStudentAssignment | undefined }) {
  // Complete here is what the ring on Home counts, by the batch's own rule (sent, or passed).
  const sent = !!a?.submission && a.submission.status !== 'needs_redo'
  const counts = sent && (a.submission!.status === 'passed' || !(s.graduation?.missing ?? []).some((x) => x.assignment_id === a.id))
  const st = missionStage(m, a, counts)
  const steps: { key: string; icon: LucideIcon; label: string; state: StepState }[] = [
    { key: 'live', icon: Video, label: W.work.steps.live, state: st.live },
    { key: 'work', icon: Upload, label: W.work.steps.work, state: st.work },
    { key: 'done', icon: Trophy, label: W.work.steps.done, state: st.done },
  ]
  return (
    <ol className="flex items-start justify-between px-2">
      {steps.map((x, i) => {
        const Icon = x.state === 'done' && x.key !== 'done' ? Check : x.icon
        return (
          <li key={x.key} className="relative flex flex-1 flex-col items-center gap-1.5" aria-current={x.state === 'now' ? 'step' : undefined}>
            {i > 0 && <span className={cn('absolute right-1/2 top-[25px] h-[3px] w-full -translate-y-1/2', steps[i - 1]!.state === 'done' ? 'bg-tone-green' : 'bg-border')} aria-hidden />}
            <span className={cn('relative z-10 flex size-[50px] items-center justify-center rounded-full', STEP_LOOK[x.state])}>
              <Icon className="size-6" aria-hidden />
            </span>
            <span className={cn('text-[13px] font-semibold', x.state === 'later' && 'text-muted-foreground')}>{x.label}</span>
          </li>
        )
      })}
    </ol>
  )
}

/** What to submit, as pictures with a word each. */
export function ProofChips({ a }: { a: StStudentAssignment }) {
  const chips: { icon: LucideIcon; label: string }[] = []
  if (a.photos_max > 0) chips.push({ icon: ImagePlus, label: W.work.chips.photos(a.photos_min, a.photos_max) })
  if (a.link_rule !== 'none') chips.push({ icon: Link2, label: W.work.chips.link })
  if (a.text_rule === 'required') chips.push({ icon: PenLine, label: W.work.chips.answer })
  return (
    <ul className="mt-3 flex flex-wrap gap-2">
      {chips.map((c) => (
        <li key={c.label} className="flex min-w-[88px] flex-1 flex-col items-center gap-1.5 rounded-xl bg-tone-blue-soft px-2 py-3 text-center text-[14px] font-semibold text-tone-blue">
          <c.icon className="size-7" aria-hidden /> {c.label}
        </li>
      ))}
    </ul>
  )
}

export function LangChips({ lang, onChange, className }: { lang: HelpLang; onChange: (l: HelpLang) => void; className?: string }) {
  return (
    <div role="radiogroup" aria-label="Language" className={cn('inline-flex rounded-full border border-border bg-card p-1', className)}>
      {(['en', 'hi'] as const).map((l) => (
        <button
          key={l}
          type="button"
          role="radio"
          aria-checked={lang === l}
          onClick={() => onChange(l)}
          className={cn('min-h-[40px] rounded-full px-4 text-[15px] font-semibold', lang === l ? 'bg-tone-blue text-white' : 'text-muted-foreground')}
        >
          {LANG_LABEL[l]}
        </button>
      ))}
    </div>
  )
}

/** One of the app's own videos, full on the phone, English or हिन्दी. */
export function StudentPlayer({ video, onClose }: { video: StudentVideo | null; onClose: () => void }) {
  const [lang, setLang] = useHelpLang()
  return (
    <Dialog open={!!video} onOpenChange={(o) => !o && onClose()}>
      {video && (
        <DialogContent title={video.title[lang]} className="max-w-[420px]">
          <div className="flex flex-col items-center gap-3">
            <video
              key={`${video.key}-${lang}`}
              className="max-h-[68vh] w-auto max-w-full rounded-xl bg-black"
              style={{ aspectRatio: '390 / 760' }}
              src={studentVideoSrc(video, lang)}
              poster={studentPoster(video, lang)}
              controls
              autoPlay
              playsInline
            />
            <LangChips lang={lang} onChange={setLang} />
          </div>
        </DialogContent>
      )}
    </Dialog>
  )
}

/** A row of the app's videos to swipe through, each a picture with Play on it. */
export function VideoRow({ videos, title }: { videos: readonly StudentVideo[]; title: string }) {
  const [lang] = useHelpLang()
  const [open, setOpen] = useState<StudentVideo | null>(null)
  return (
    <section>
      <h2 className="mb-2 px-1 text-[17px] font-semibold">{title}</h2>
      <ul className="-mx-4 flex snap-x scroll-px-4 gap-3 overflow-x-auto px-4 pb-1 [scrollbar-width:none]">
        {videos.map((v) => (
          <li key={v.key} className="w-[132px] shrink-0 snap-start">
            <button type="button" onClick={() => setOpen(v)} className="block w-full text-left">
              <span className="relative block aspect-[3/4] overflow-hidden rounded-2xl border border-border bg-muted shadow-sm">
                <img src={studentPoster(v, lang)} alt="" loading="lazy" className="size-full object-cover object-top" />
                <span className="absolute inset-0 bg-gradient-to-t from-black/45 to-transparent" />
                <span className="absolute left-1/2 top-1/2 flex size-12 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-white/95 text-tone-blue shadow-lg">
                  <Play className="ml-0.5 size-6 fill-current" aria-hidden />
                </span>
                <span className="absolute bottom-2 right-2 rounded-md bg-black/65 px-1.5 py-0.5 text-[12px] font-semibold text-white">{clockOf(v.seconds[lang])}</span>
              </span>
              <span className="mt-1.5 block text-[14px] font-semibold leading-tight">{v.title[lang]}</span>
            </button>
          </li>
        ))}
      </ul>
      <StudentPlayer video={open} onClose={() => setOpen(null)} />
    </section>
  )
}

/**
 * The top of a mission: its picture, and Play on it. The coach's own video
 * for this mission when there is one (YouTube plays here), else the app's
 * "Complete a mission".
 */
export function MissionHero({ m, fallback }: { m: StStudentMission; fallback: StudentVideo }) {
  const [lang, setLang] = useHelpLang()
  const [playing, setPlaying] = useState(false)
  const [open, setOpen] = useState(false)
  const own = missionVideo(m, lang)
  const yt = own ? youtubeOf(own.url) : null
  const play = 'absolute bottom-3 left-3 inline-flex min-h-[44px] items-center gap-2 rounded-full bg-white px-4 text-[15px] font-bold text-[#1b2a4a] shadow-lg'
  const label = (
    <>
      <Play className="size-5 fill-current" aria-hidden /> {own ? W.live.watch : fallback.title[lang]}
    </>
  )
  return (
    <div className="space-y-2.5">
      <div className="relative aspect-video overflow-hidden rounded-3xl shadow-md">
        {playing && yt ? (
          <iframe key={yt.embed} src={yt.embed} title={m.title} allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen className="size-full border-0 bg-black" />
        ) : (
          <>
            <MissionCover n={m.number} title={m.title} big className="size-full" />
            {own && !yt ? (
              <a href={own.url} target="_blank" rel="noreferrer" className={play}>
                {label}
              </a>
            ) : (
              <button type="button" onClick={() => (yt ? setPlaying(true) : setOpen(true))} className={play}>
                {label}
              </button>
            )}
          </>
        )}
      </div>
      {own?.both && <LangChips lang={lang} onChange={setLang} />}
      <StudentPlayer video={open ? fallback : null} onClose={() => setOpen(false)} />
    </div>
  )
}

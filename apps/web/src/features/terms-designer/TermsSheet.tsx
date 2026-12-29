import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import {
  Ban, BookImage, CalendarCheck, CalendarClock, Camera, Clapperboard, Clock, CloudRain, FileText, HardDriveDownload, Heart, Instagram, ListChecks, MapPin, Plane, Wallet, type LucideIcon,
} from 'lucide-react'
import type { TermsDesignDoc, TermsLang } from '@ipc/contracts'
import { cn } from '@/shared/ui/cn'
import { formatINR } from '@/shared/ui/format'
import { lookFor } from './looks'
import { planLines, say, termsNumber } from './plan'

/** A clause's picture, by the ready clause's id; the studio's own get the plain one. */
const ICONS: Record<string, LucideIcon> = {
  booking: CalendarCheck, payment: Wallet, photos: Camera, film: Clapperboard, album: BookImage, portrait: Heart, hours: Clock, travel: Plane,
  cancel: Ban, dates: CalendarClock, social: Instagram, backup: HardDriveDownload, weather: CloudRain, location: MapPin, scope: ListChecks,
}
export const clauseIcon = (id: string): LucideIcon => ICONS[id] ?? FileText

const WORDS = {
  en: { for: 'For', plan: 'Payment plan', total: 'Total', pay: 'How to pay', signed: 'Signed by', here: 'Signed in person', proof: 'Proof' },
  hi: { for: 'क्लाइंट', plan: 'पेमेंट प्लान', total: 'कुल राशि', pay: 'पेमेंट कैसे करें', signed: 'हस्ताक्षर', here: 'स्टूडियो में साइन किया', proof: 'प्रमाण' },
} as const

const day = (iso: string, lang: TermsLang) =>
  new Date(iso).toLocaleDateString(lang === 'hi' ? 'hi-IN' : 'en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' })

export interface Signed {
  name: string
  at: string
  signature: string | null
  here?: boolean
  /** sha-256 of the words as signed. */
  hash?: string | null
}

/**
 * The terms on the studio's letterhead (0354), drawn the same for the studio's
 * preview, the client's page and the PDF: logo, the payment plan as a picture,
 * then each clause with its own icon.
 */
export function TermsSheet({ doc, lang, client, date, signed, number, className }: { doc: TermsDesignDoc; lang: TermsLang; client?: string | undefined; date?: string | undefined; signed?: Signed | null | undefined; number?: number | undefined; className?: string }) {
  const look = lookFor(doc)
  const w = WORDS[lang]
  const lines = planLines(doc.plan, doc.total)
  const shares = lines.every((l) => l.share !== null && l.share > 0) ? lines.map((l) => l.share as number) : null
  const clauses = doc.clauses.filter((x) => x.on && (say(x.title, lang) || say(x.body, lang)))
  const body = lang === 'hi' ? "'Mukta', 'Nirmala UI', sans-serif" : "'Mukta', system-ui, sans-serif"
  const contact = [doc.studio.phone, doc.studio.email, doc.studio.website, doc.studio.gstin && `GSTIN ${doc.studio.gstin}`].filter(Boolean).join('  ·  ')
  return (
    <article lang={lang} className={cn('terms-sheet @container overflow-hidden rounded-xl', className)} style={{ background: look.paper, color: look.ink, fontFamily: body }}>
      {/* A div: printing hides every <header> (styles.css). */}
      <div
        className={cn('flex gap-4 px-6 py-7 @xl:px-10 @xl:py-9', look.centred ? 'flex-col items-center text-center' : 'flex-col @xl:flex-row @xl:items-center')}
        style={{ background: look.band, color: look.onBand }}
      >
        {doc.studio.logo && (
          <span className="flex h-20 min-w-20 max-w-48 shrink-0 items-center justify-center rounded-2xl bg-white p-2 shadow-sm">
            <img src={doc.studio.logo} alt={doc.studio.name || 'Logo'} className="max-h-full max-w-full object-contain" />
          </span>
        )}
        <div className="min-w-0">
          {doc.studio.name && <p className="text-[15px] font-semibold tracking-wide opacity-90">{doc.studio.name}</p>}
          <h1 className="text-[30px] font-bold leading-tight @xl:text-[38px]" style={{ fontFamily: look.heading }}>
            {say(doc.heading, lang) || (lang === 'hi' ? 'नियम और शर्तें' : 'Terms & Conditions')}
          </h1>
        </div>
      </div>

      <div className="flex flex-col gap-7 px-5 py-6 @xl:px-10 @xl:py-8">
        {(client || doc.event || date || number) && (
          <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 text-[15px]">
            <p className="min-w-0">
              {client && <><span className="opacity-60">{w.for} </span><strong className="text-[17px]">{client}</strong></>}
              {doc.event && <span className="opacity-75">{client ? '  ·  ' : ''}{doc.event}</span>}
            </p>
            {(date || number) && <p className="opacity-60">{[number && termsNumber(number), date && day(date, lang)].filter(Boolean).join('  ·  ')}</p>}
          </div>
        )}

        {lines.length > 0 && (
          <section className="terms-keep rounded-2xl p-4 @xl:p-6" style={{ background: look.soft }}>
            <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-[22px] font-bold" style={{ fontFamily: look.heading, color: look.accent }}>{w.plan}</h2>
              {!!doc.total && (
                <p className="text-[15px]"><span className="opacity-65">{w.total} </span><strong className="text-[20px] tabular-nums">{formatINR(doc.total)}</strong></p>
              )}
            </div>
            {shares && (
              <div className="mb-4 flex h-3 gap-0.5 overflow-hidden rounded-full" aria-hidden>
                {shares.map((s, i) => (
                  <span key={lines[i]!.row.id} style={{ flexGrow: s, flexBasis: 0, background: look.accent, opacity: 1 - (i / shares.length) * 0.65 }} />
                ))}
              </div>
            )}
            <ol className="grid gap-2.5 @xl:grid-cols-2">
              {lines.map(({ row, amount }, i) => (
                <li key={row.id} className="flex items-center gap-3 rounded-xl bg-white/85 p-3">
                  <span
                    className="flex size-14 shrink-0 items-center justify-center rounded-full text-[17px] font-bold tabular-nums text-white"
                    style={{ background: look.accent }}
                  >
                    {row.mode === 'percent' ? `${row.value}%` : i + 1}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[16px] font-semibold leading-snug">{say(row.label, lang)}</span>
                    {amount !== null && <span className="block text-[16px] font-bold tabular-nums" style={{ color: look.accent }}>{formatINR(amount)}</span>}
                    <span className="block text-[14px] leading-snug opacity-70">{say(row.when, lang)}</span>
                  </span>
                </li>
              ))}
            </ol>
            {doc.pay_to.trim() && (
              <div className="mt-4 rounded-xl border border-dashed p-3 text-[15px]" style={{ borderColor: look.accent }}>
                <p className="font-semibold" style={{ color: look.accent }}>{w.pay}</p>
                <p className="whitespace-pre-wrap break-words">{doc.pay_to.trim()}</p>
              </div>
            )}
          </section>
        )}

        {clauses.length > 0 && (
          <ul className="flex flex-col gap-5">
            {clauses.map((x) => {
              const Icon = clauseIcon(x.id)
              return (
                <li key={x.id} className="terms-keep flex gap-3.5">
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-xl" style={{ background: look.soft, color: look.accent }}>
                    <Icon className="size-5" aria-hidden />
                  </span>
                  <div className="min-w-0">
                    <h3 className="text-[17px] font-bold leading-snug">{say(x.title, lang)}</h3>
                    <p className="whitespace-pre-wrap break-words text-[15.5px] leading-relaxed opacity-85">{say(x.body, lang)}</p>
                  </div>
                </li>
              )
            })}
          </ul>
        )}

        {signed && (
          <section className="terms-keep relative flex flex-wrap items-center gap-x-6 gap-y-3 overflow-hidden rounded-2xl border-2 p-5" style={{ borderColor: look.accent, background: look.soft }}>
            {signed.signature && <img src={signed.signature} alt={`Signature of ${signed.name}`} className="h-24 max-w-[60%] rounded-lg bg-white object-contain p-1" />}
            <div className="min-w-0 flex-1 text-[15px]">
              <p><span className="opacity-65">{w.signed} </span><strong className="text-[18px]">{signed.name}</strong></p>
              <p className="opacity-75">{new Date(signed.at).toLocaleString(lang === 'hi' ? 'hi-IN' : 'en-IN', { day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })}</p>
              {signed.here && <p className="opacity-75">{w.here}</p>}
              {signed.hash && <p className="mt-1 font-mono text-[11px] opacity-60">{w.proof} {(signed.hash.slice(0, 16).toUpperCase().match(/.{4}/g) ?? []).join(' ')}</p>}
            </div>
            <Seal colour={look.accent} />
          </section>
        )}

        {say(doc.note, lang) && <p className="whitespace-pre-wrap text-center text-[14px] opacity-75">{say(doc.note, lang)}</p>}

        {(contact || doc.studio.address) && (
          <footer className="border-t pt-4 text-center text-[13.5px] opacity-70" style={{ borderColor: `${look.accent}40` }}>
            {contact && <p>{contact}</p>}
            {doc.studio.address && <p className="whitespace-pre-line">{doc.studio.address}</p>}
          </footer>
        )}
      </div>
    </article>
  )
}

/** The stamp on a signed copy. */
export function Seal({ colour, className }: { colour: string; className?: string }) {
  return (
    <svg viewBox="0 0 100 100" className={cn('terms-seal size-20 shrink-0 -rotate-12', className)} role="img" aria-label="Signed">
      <circle cx="50" cy="50" r="47" fill="none" stroke={colour} strokeWidth="3" />
      <circle cx="50" cy="50" r="40" fill="none" stroke={colour} strokeWidth="1.5" strokeDasharray="2 3" />
      <path d="M36 44l10 10 19-21" fill="none" stroke={colour} strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
      <text x="50" y="74" textAnchor="middle" fontSize="13" fontWeight="700" letterSpacing="2" fill={colour}>SIGNED</text>
    </svg>
  )
}

/** A real sheet, small: how a document looks on its card. */
export function MiniSheet({ doc, lang, className }: { doc: TermsDesignDoc; lang: TermsLang; className?: string }) {
  return (
    <div className={cn('pointer-events-none relative select-none overflow-hidden', className)} aria-hidden>
      <div className="absolute left-0 top-0 w-[250%] origin-top-left scale-[0.4]">
        <TermsSheet doc={doc} lang={lang} className="rounded-none" />
      </div>
    </div>
  )
}

/** What printing gives: only the sheet, on A4 (`.terms-print` in styles.css). */
export function TermsPrint({ children }: { children: ReactNode }) {
  return createPortal(<div className="terms-print" aria-hidden>{children}</div>, document.body)
}

/** English | हिन्दी. */
export function LangSwitch({ value, onChange, label }: { value: TermsLang; onChange: (l: TermsLang) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="inline-flex rounded-lg border border-border bg-card p-1 shadow-sm">
      {(['en', 'hi'] as const).map((l) => (
        <button
          key={l}
          type="button"
          aria-pressed={value === l}
          onClick={() => onChange(l)}
          className={cn('min-h-9 rounded-md px-4 text-sm font-semibold transition-colors', value === l ? 'bg-violet-600 text-white' : 'text-foreground hover:bg-muted')}
        >
          {l === 'en' ? 'English' : 'हिन्दी'}
        </button>
      ))}
    </div>
  )
}

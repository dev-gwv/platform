import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { TermsDesignDoc, TermsLang } from '@ipc/contracts'
import { cn } from '@/shared/ui/cn'
import { formatINR } from '@/shared/ui/format'
import { lookFor } from './looks'
import { fillWords, planLines, say, termsNumber } from './plan'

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
 * preview, the client's page and the PDF: logo, the opening paragraph, then
 * numbered terms with the payment schedule inside the payment one.
 */
export function TermsSheet({ doc, lang, client, date, signed, number, className }: { doc: TermsDesignDoc; lang: TermsLang; client?: string | undefined; date?: string | undefined; signed?: Signed | null | undefined; number?: number | undefined; className?: string }) {
  const look = lookFor(doc)
  const w = WORDS[lang]
  const lines = planLines(doc.plan, doc.total)
  const intro = fillWords(say(doc.intro, lang), doc, lang, client)
  // The opening paragraph already names the client and the event.
  const named = !!intro && /\{\{\s*client_name\s*\}\}/.test(say(doc.intro, lang))
  const clauses = doc.clauses.filter((x) => x.on && (say(x.title, lang) || say(x.body, lang)))
  const inside = doc.plan_at === 'clause' && lines.length > 0 ? clauses.find((x) => x.id === 'payment') : undefined
  const schedule = (
    <>
      <table className="w-full border-collapse text-[15.5px]">
        <tbody>
          {lines.map(({ row, amount }, i) => (
            <tr key={row.id} className="border-b align-baseline" style={{ borderColor: `${look.accent}33` }}>
              <td className="w-px whitespace-nowrap py-2 pr-4 text-[19px] font-bold tabular-nums" style={{ color: look.accent }}>{row.mode === 'percent' ? `${row.value}%` : i + 1}</td>
              <td className="py-2 leading-snug">
                {say(row.label, lang)}
                {say(row.when, lang) && <span className="opacity-65">{say(row.label, lang) ? ' · ' : ''}{say(row.when, lang)}</span>}
              </td>
              {amount !== null && <td className="w-px whitespace-nowrap py-2 pl-3 text-right font-bold tabular-nums">{formatINR(amount)}</td>}
            </tr>
          ))}
          {!!doc.total && (
            <tr>
              <td colSpan={2} className="pt-2 font-bold">{w.total}</td>
              <td className="whitespace-nowrap pl-3 pt-2 text-right text-[18px] font-bold tabular-nums" style={{ color: look.accent }}>{formatINR(doc.total)}</td>
            </tr>
          )}
        </tbody>
      </table>
      {doc.pay_to.trim() && <p className="mt-2.5 whitespace-pre-wrap break-words text-[15px]"><span className="font-semibold" style={{ color: look.accent }}>{w.pay}: </span>{doc.pay_to.trim()}</p>}
    </>
  )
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
        {(date || number) && <p className="-mb-3 text-right text-[13.5px] opacity-60">{[number && termsNumber(number), date && day(date, lang)].filter(Boolean).join('  ·  ')}</p>}
        {!named && (client || doc.event) && (
          <p className="text-[15px]">
            {client && <><span className="opacity-60">{w.for} </span><strong className="text-[17px]">{client}</strong></>}
            {doc.event && <span className="opacity-75">{client ? '  ·  ' : ''}{doc.event}</span>}
          </p>
        )}
        {intro && <p className="whitespace-pre-wrap break-words text-[16.5px] leading-relaxed">{intro}</p>}

        {lines.length > 0 && !inside && (
          <section className="terms-keep">
            <h2 className="mb-2 text-[20px] font-bold" style={{ fontFamily: look.heading, color: look.accent }}>{w.plan}</h2>
            {schedule}
          </section>
        )}

        {clauses.length > 0 && (
          <ol className="flex flex-col gap-5">
            {clauses.map((x, i) => (
              <li key={x.id} className="terms-keep flex gap-3 @xl:gap-4">
                <span className="w-7 shrink-0 text-right text-[18px] font-bold leading-snug tabular-nums" style={{ color: look.accent }}>{i + 1}.</span>
                <div className="min-w-0 flex-1">
                  {say(x.title, lang) && <h3 className="text-[17px] font-bold leading-snug">{say(x.title, lang)}</h3>}
                  {x === inside && <div className="my-2.5">{schedule}</div>}
                  <p className="whitespace-pre-wrap break-words text-[15.5px] leading-relaxed opacity-85">{fillWords(say(x.body, lang), doc, lang, client)}</p>
                </div>
              </li>
            ))}
          </ol>
        )}

        {signed && (
          <section className="terms-keep relative flex flex-wrap items-center gap-x-6 gap-y-3 overflow-hidden rounded-2xl border-2 p-5" style={{ borderColor: look.accent, background: look.soft }}>
            {signed.signature && <img src={signed.signature} alt={`Signature of ${signed.name}`} className="h-24 max-w-[60%] rounded-lg bg-white object-contain p-1" />}
            <div className="min-w-0 flex-1 basis-52 text-[15px]">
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

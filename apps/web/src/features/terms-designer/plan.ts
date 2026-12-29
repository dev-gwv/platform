import type { TermsDesignDoc, TermsLang, TermsPlanRow } from '@ipc/contracts'

/** The words in the reader's language, or in the other one when the studio wrote only that. */
export const say = (t: { en: string; hi: string }, lang: TermsLang): string => t[lang].trim() || t[lang === 'en' ? 'hi' : 'en'].trim()

export interface PlanLine {
  row: TermsPlanRow
  /** Rupees, or null when there is no total to take a share of. */
  amount: number | null
  /** Share of the whole, 0–100, for the bar; null when it cannot be known. */
  share: number | null
}

/**
 * The plan with its rupees. Whole rupees; when the shares make exactly 100%
 * the last one takes the rounding, so the rows always add up to the total.
 */
export function planLines(rows: readonly TermsPlanRow[], total: number | null): PlanLine[] {
  const t = total && total > 0 ? total : null
  const lines = rows.map((row) => ({
    row,
    amount: row.mode === 'amount' ? row.value : t === null ? null : Math.round((t * row.value) / 100),
    share: row.mode === 'percent' ? row.value : t === null ? null : (row.value / t) * 100,
  }))
  if (t !== null && rows.length > 0 && rows.every((r) => r.mode === 'percent') && Math.abs(rows.reduce((n, r) => n + r.value, 0) - 100) < 0.001) {
    const last = lines[lines.length - 1]!
    last.amount = t - lines.slice(0, -1).reduce((n, l) => n + (l.amount ?? 0), 0)
  }
  return lines
}

const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`

/** What is wrong with a plan, in words; null when it adds up. */
export function planProblem(rows: readonly TermsPlanRow[], total: number | null): string | null {
  if (rows.length === 0) return null
  const percent = Math.round(rows.filter((r) => r.mode === 'percent').reduce((n, r) => n + r.value, 0) * 100) / 100
  const fixed = rows.filter((r) => r.mode === 'amount').reduce((n, r) => n + r.value, 0)
  if (fixed === 0) return percent === 100 ? null : `The payments make ${percent}%, not 100%.`
  if (!total) return percent > 0 ? 'Write the total, so the shares and the amounts can add up.' : null
  const sum = fixed + (total * percent) / 100
  return Math.abs(sum - total) < 1 ? null : `The payments make ${inr(sum)}, and the total is ${inr(total)}.`
}

/** Where a language has nothing written, so its reader would see the other one. */
export function missingIn(doc: TermsDesignDoc, lang: TermsLang): number {
  const other = lang === 'en' ? 'hi' : 'en'
  const gap = (t: { en: string; hi: string }) => !t[lang].trim() && !!t[other].trim()
  return (
    doc.plan.filter((r) => gap(r.label) || gap(r.when)).length + doc.clauses.filter((x) => x.on && (gap(x.title) || gap(x.body))).length + (gap(doc.heading) ? 1 : 0)
  )
}

export interface Sending {
  lang: TermsLang
  studio: string
  sign: boolean
}
/** The message that goes above the link, in the language the client sees first. */
export function sendWords(doc: Sending, client: string): string {
  const who = client.trim()
  if (doc.lang === 'hi')
    return `नमस्ते${who ? ` ${who}` : ''},\n${doc.studio ? `${doc.studio} की ओर से ` : ''}हमारे नियम, शर्तें और पेमेंट प्लान यहाँ हैं। कृपया पढ़ें${doc.sign ? ' और आख़िर में साइन करें' : ''}।`
  return `Hi${who ? ` ${who}` : ''},\nHere are the terms and payment plan${doc.studio ? ` from ${doc.studio}` : ''}. Please read them${doc.sign ? ' and sign at the end' : ''}.`
}

/** TC-0007. */
export const termsNumber = (n: number) => `TC-${String(n).padStart(4, '0')}`

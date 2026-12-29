import type { TermsClause, TermsDesignDoc, TermsPlanRow } from '@ipc/contracts'

/**
 * The ready words of the Terms Designer (0354), in English and हिन्दी. The
 * wedding terms are the owner's own, word for word and in their order
 * (features/terms/templates.ts, "Mulberry Weddings"): never shorten or reword
 * them; ready.test in terms-designer.test.ts compares the two. The shares of
 * the payment schedule come from the plan, drawn inside the payment term.
 */
type Both = { en: string; hi: string }
const c = (id: string, en: [string, string], hi: [string, string]): TermsClause => ({
  id,
  on: true,
  title: { en: en[0], hi: hi[0] },
  body: { en: en[1], hi: hi[1] },
})

const CLAUSES = {
  photos: c('photos', ['Delivery of photographs', 'Raw photographs will be shared within 7–10 days after settlement of outstanding dues. A selection of best-edited photos may be shared within 5–7 days after the final function.'], ['फ़ोटो की डिलीवरी', 'बकाया राशि चुकाने के बाद 7–10 दिनों के अंदर रॉ फ़ोटो दिए जाएँगे। आख़िरी फ़ंक्शन के बाद 5–7 दिनों के अंदर चुनिंदा एडिट किए हुए फ़ोटो दिए जा सकते हैं।']),
  album: c('album', ['Album delivery', 'If an album is included in the quotation, the custom album will be delivered within 15 days of design approval and payment completion.'], ['एल्बम की डिलीवरी', 'अगर कोटेशन में एल्बम शामिल है, तो डिज़ाइन मंज़ूर होने और पेमेंट पूरा होने के 15 दिनों के अंदर कस्टम एल्बम दिया जाएगा।']),
  payment: c('payment', ['Payment schedule', 'Payments may be accepted via bank transfer or cash.'], ['पेमेंट शेड्यूल', 'पेमेंट बैंक ट्रांसफ़र या नकद से किया जा सकता है।']),
  selection: c('selection', ['Album photo selection', 'The client should select preferred photos for the album within one month of receiving the event photos. A delay in selection may delay album delivery.'], ['एल्बम के लिए फ़ोटो चुनना', 'इवेंट के फ़ोटो मिलने के एक महीने के अंदर क्लाइंट एल्बम के लिए अपनी पसंद के फ़ोटो चुन लें। चुनने में देरी होने पर एल्बम की डिलीवरी में भी देरी हो सकती है।']),
  film: c('film', ['Wedding film delivery', 'The first wedding film will be delivered within 35 days after soundtrack approval. The editing timeline starts from the date of song approval.'], ['वेडिंग फ़िल्म की डिलीवरी', 'गाने मंज़ूर होने के 35 दिनों के अंदर पहली वेडिंग फ़िल्म दी जाएगी। एडिटिंग का समय गाने मंज़ूर होने की तारीख़ से शुरू होता है।']),
  social: c('social', ['Rights and social media', 'The studio reserves the right to use selected event photos and films for its portfolio and social media unless agreed otherwise in writing.'], ['अधिकार और सोशल मीडिया', 'जब तक लिखित में कुछ और तय न हो, स्टूडियो को इवेंट के चुनिंदा फ़ोटो और फ़िल्में अपने पोर्टफ़ोलियो और सोशल मीडिया पर इस्तेमाल करने का अधिकार है।']),
  sharing: c('sharing', ['Photo sharing', 'Edited photos may be shared via an online gallery, Google Drive, or another suitable delivery method.'], ['फ़ोटो शेयर करना', 'एडिट किए हुए फ़ोटो ऑनलाइन गैलरी, Google Drive या किसी और सही तरीके से शेयर किए जा सकते हैं।']),
  backup: c('backup', ['Data backup', 'After final delivery, the responsibility of backing up photos and videos rests with the client. The studio is not responsible for lost data after delivery.'], ['डेटा बैकअप', 'फ़ाइनल डिलीवरी के बाद फ़ोटो और वीडियो का बैकअप रखने की ज़िम्मेदारी क्लाइंट की है। डिलीवरी के बाद डेटा खोने पर स्टूडियो ज़िम्मेदार नहीं होगा।']),
  cancel: c('cancel', ['Cancellation', 'In case of cancellation due to unforeseen reasons, the advance payment is non-refundable and the quotation may not be revised.'], ['कैंसिलेशन', 'किसी अनदेखे कारण से कैंसिल होने पर एडवांस पेमेंट वापस नहीं होगा और कोटेशन में बदलाव नहीं किया जा सकेगा।']),
  portrait: c('portrait', ['Portfolio shoot time', 'A minimum of 40–45 minutes should be allocated for the bride and groom portfolio shoot.'], ['पोर्टफ़ोलियो शूट का समय', 'दूल्हा-दुल्हन के पोर्टफ़ोलियो शूट के लिए कम से कम 40–45 मिनट का समय रखें।']),
  vidaai: c('vidaai', ['After the vidaai', 'The team will leave after the vidaai unless post-vidaai home entry coverage is discussed and agreed in advance.'], ['विदाई के बाद', 'विदाई के बाद टीम चली जाएगी, जब तक गृह प्रवेश की कवरेज पहले से बात करके तय न हो।']),
  hours: c('hours', ['Small function shoot duration', 'For smaller functions like haldi, mehendi and engagement, the shoot duration is generally 5–6 hours unless agreed otherwise.'], ['छोटे फ़ंक्शन में शूट का समय', 'हल्दी, मेहंदी और सगाई जैसे छोटे फ़ंक्शन में शूट आम तौर पर 5–6 घंटे का होता है, जब तक कुछ और तय न हो।']),
  agree: c('agree', ['Acknowledgement', 'By accepting these terms, the client confirms that they have read, understood, and agreed to the terms and conditions.'], ['स्वीकृति', 'इन शर्तों को स्वीकार करके क्लाइंट पुष्टि करते हैं कि उन्होंने नियम और शर्तें पढ़ ली हैं, समझ ली हैं और उनसे सहमत हैं।']),
  booking: c('booking', ['Booking', 'Your date is confirmed only after the first payment is received.'], ['बुकिंग', 'पहला पेमेंट मिलने के बाद ही आपकी तारीख़ पक्की मानी जाएगी।']),
  travel: c('travel', ['Travel and stay', 'Travel, food and stay for the team outside the city are paid by the client unless they are part of the package.'], ['यात्रा और ठहरना', 'शहर के बाहर टीम की यात्रा, खाने और ठहरने का खर्च क्लाइंट देंगे, जब तक यह पैकेज में शामिल न हो।']),
  dates: c('dates', ['Date change', 'If your date changes, we will do our best to move to the new date, subject to our team being free.'], ['तारीख़ में बदलाव', 'अगर आपकी तारीख़ बदलती है, तो टीम के ख़ाली होने पर हम नई तारीख़ पर काम करने की पूरी कोशिश करेंगे।']),
  weather: c('weather', ['Weather', 'If the shoot cannot happen because of the weather, we will fix a new date at no extra cost.'], ['मौसम', 'अगर मौसम की वजह से शूट नहीं हो पाता, तो हम बिना अतिरिक्त चार्ज के नई तारीख़ तय करेंगे।']),
  location: c('location', ['Location and permits', 'Entry fees and permits for the location are paid by the client unless they are part of the package.'], ['लोकेशन और परमिशन', 'लोकेशन की एंट्री फ़ीस और परमिशन का खर्च क्लाइंट देंगे, जब तक यह पैकेज में शामिल न हो।']),
  shootfiles: c('photos', ['Delivery', 'Edited photos are delivered within 21 days and the film, if any, within 30 days of the shoot.'], ['डिलीवरी', 'शूट के 21 दिनों के अंदर एडिट किए हुए फ़ोटो और 30 दिनों के अंदर फ़िल्म (अगर शामिल है) दी जाएगी।']),
  eventfiles: c('photos', ['Delivery', 'Edited photos are delivered within 7 working days and videos within 15 working days.'], ['डिलीवरी', 'एडिट किए हुए फ़ोटो 7 कार्य दिवसों में और वीडियो 15 कार्य दिवसों में दिए जाएँगे।']),
  scope: c('scope', ['What is covered', 'The coverage is as agreed in the quotation. Anything extra asked for on the day is charged separately.'], ['क्या शामिल है', 'कवरेज कोटेशन में तय अनुसार होगी। उस दिन कुछ अतिरिक्त माँगने पर उसका चार्ज अलग होगा।']),
} satisfies Record<string, TermsClause>

type PlanParts = ReadonlyArray<{ label: Both; percent: number; when: Both }>
const NONE: Both = { en: '', hi: '' }
const SIGNING: Both = { en: 'At booking', hi: 'बुकिंग के समय' }
export interface ReadyPlan {
  key: string
  name: string
  parts: PlanParts
}
/** The plans studios use, one tap each. */
export const READY_PLANS: readonly ReadyPlan[] = [
  {
    key: '30-30-30-10',
    name: '30 · 30 · 30 · 10',
    parts: [
      { label: { en: 'Retainer fee is required to secure the dates', hi: 'तारीख़ें पक्की करने के लिए रिटेनर फ़ीस' }, percent: 30, when: NONE },
      { label: { en: 'Payable on the day of the first event', hi: 'पहले इवेंट के दिन देय' }, percent: 30, when: NONE },
      { label: { en: 'Payable on the final day of shooting', hi: 'शूटिंग के आख़िरी दिन देय' }, percent: 30, when: NONE },
      { label: { en: 'Remaining, payable at the time of data delivery', hi: 'बाकी राशि, डेटा डिलीवरी के समय देय' }, percent: 10, when: NONE },
    ],
  },
  {
    key: '30-40-30',
    name: '30 · 40 · 30',
    parts: [
      { label: { en: 'Booking amount', hi: 'बुकिंग राशि' }, percent: 30, when: SIGNING },
      { label: { en: 'Before the event', hi: 'इवेंट से पहले' }, percent: 40, when: { en: 'Before the first shoot', hi: 'पहले शूट से पहले' } },
      { label: { en: 'Balance', hi: 'बाकी राशि' }, percent: 30, when: { en: 'Before delivery', hi: 'डिलीवरी से पहले' } },
    ],
  },
  {
    key: '50-50',
    name: '50 · 50',
    parts: [
      { label: { en: 'Advance', hi: 'एडवांस' }, percent: 50, when: SIGNING },
      { label: { en: 'Balance', hi: 'बाकी राशि' }, percent: 50, when: { en: 'Before delivery', hi: 'डिलीवरी से पहले' } },
    ],
  },
  {
    key: '100',
    name: 'Full advance',
    parts: [{ label: { en: 'Full payment', hi: 'पूरा पेमेंट' }, percent: 100, when: SIGNING }],
  },
]

export const newId = () => `x${Math.random().toString(36).slice(2, 10)}`

export const planRows = (p: ReadyPlan): TermsPlanRow[] =>
  p.parts.map((r) => ({ id: newId(), label: { ...r.label }, mode: 'percent', value: r.percent, when: { ...r.when } }))

/** Which ready plan these rows are, by their shares and names; none once the studio changed them. */
export const planKey = (rows: readonly TermsPlanRow[]): string | null =>
  READY_PLANS.find(
    (p) => p.parts.length === rows.length && p.parts.every((r, i) => rows[i]!.mode === 'percent' && rows[i]!.value === r.percent && rows[i]!.label.en === r.label.en),
  )?.key ?? null

export interface Starter {
  key: 'wedding' | 'prewedding' | 'event'
  name: string
  title: string
  plan: string
  look: TermsDesignDoc['look']
  clauses: readonly TermsClause[]
}
const C = CLAUSES
/** The opening paragraph, as on the owner's own terms. */
export const INTRO: Both = {
  en: 'These terms are between {{studio_name}} and {{client_name}} for {{event}}. The total agreed amount is {{total}}.',
  hi: 'ये शर्तें {{studio_name}} और {{client_name}} के बीच {{event}} के लिए हैं। कुल तय राशि {{total}} है।',
}
export const WEDDING: readonly TermsClause[] = [C.photos, C.album, C.payment, C.selection, C.film, C.social, C.sharing, C.backup, C.cancel, C.portrait, C.vidaai, C.hours, C.agree]
export const STARTERS: readonly Starter[] = [
  { key: 'wedding', name: 'Mulberry Weddings', title: 'Wedding terms', plan: '30-30-30-10', look: 'maroon', clauses: WEDDING },
  { key: 'prewedding', name: 'Pre-wedding or one shoot', title: 'Pre-wedding terms', plan: '50-50', look: 'blush', clauses: [C.booking, C.payment, C.location, C.weather, C.shootfiles, C.cancel, C.dates, C.social, C.backup, C.agree] },
  { key: 'event', name: 'Business or event', title: 'Event terms', plan: '100', look: 'navy', clauses: [C.booking, C.payment, C.scope, C.eventfiles, C.travel, C.cancel, C.dates, C.backup, C.agree] },
]

/** Every ready clause a document does not have yet, for "+ Add". */
export function clausesToAdd(have: readonly TermsClause[]): TermsClause[] {
  const ids = new Set(have.map((x) => x.id))
  const out = new Map<string, TermsClause>()
  for (const x of Object.values(CLAUSES) as TermsClause[]) if (!ids.has(x.id) && !out.has(x.id)) out.set(x.id, x)
  return [...out.values()]
}

export function starterDoc(s: Starter, studio: TermsDesignDoc['studio'], payTo: string, note = ''): TermsDesignDoc {
  return {
    studio,
    look: s.look,
    colour: null,
    lang: 'en',
    heading: { en: 'Terms & Conditions', hi: 'नियम और शर्तें' },
    intro: { ...INTRO },
    plan_at: 'clause',
    event: '',
    total: null,
    plan: planRows(READY_PLANS.find((p) => p.key === s.plan)!),
    pay_to: payTo,
    clauses: s.clauses.map((x) => structuredClone(x)),
    note: { en: note, hi: '' },
    sign: true,
  }
}

/**
 * The studio's saved terms from a project's Terms tab, as clauses. "1. Album
 * delivery" and a "Booking: ..." line start a clause; anything else is a
 * clause of its own words. Nothing is left out.
 */
export function clausesFromText(text: string): TermsClause[] {
  const out: Array<{ title: string; body: string[] }> = []
  let headed = false
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    const row = raw.trim()
    if (!row) {
      if (!headed) out.push({ title: '', body: [] })
      continue
    }
    const numbered = /^\d{1,2}[.)]\s*(\S.*)$/.exec(row)
    const named = /^([^:.]{2,45}):\s+(\S.*)$/.exec(row)
    if (numbered && numbered[1]!.length <= 60) {
      out.push({ title: numbered[1]!.replace(/:$/, ''), body: [] })
      headed = true
    } else if (named && !headed) out.push({ title: named[1]!, body: [named[2]!] })
    else {
      if (!out.length) out.push({ title: '', body: [] })
      out[out.length - 1]!.body.push(row)
    }
  }
  const kept = out.filter((x) => x.title || x.body.length)
  // Forty at most: the rest join the last one, so no words are lost.
  const first = kept.slice(0, 40)
  if (kept.length > 40) first[39] = { title: first[39]!.title, body: kept.slice(39).flatMap((x, i) => (i && x.title ? [x.title, ...x.body] : x.body)) }
  return first.map((x) => ({ id: newId(), on: true, title: { en: x.title.slice(0, 120), hi: '' }, body: { en: x.body.join('\n').slice(0, 3000), hi: '' } }))
}

/**
 * A studio's saved terms as a document: the words before the first heading are
 * the opening paragraph, and "30% is payable on ..." lines of its payment term
 * become the plan, in its own words. When those lines do not make 100% they
 * stay as written and no plan is drawn, so the paper never says two things.
 */
export function docFromText(text: string, base: TermsDesignDoc): TermsDesignDoc {
  const all = clausesFromText(text)
  const intro = all.length > 1 && !all[0]!.title.en ? all.shift()!.body.en.slice(0, 1500) : ''
  const at = all.findIndex((x) => /payment/i.test(x.title.en))
  const pay = all[at]
  if (!pay) return { ...base, intro: { en: intro, hi: '' }, clauses: all }
  const rows: TermsPlanRow[] = []
  const rest: string[] = []
  for (const line of pay.body.en.split('\n')) {
    const m = /^(remaining\s+)?(\d{1,3})\s*%\s+(.+)$/i.exec(line.trim())
    if (!m) {
      rest.push(line)
      continue
    }
    const words = m[3]!.replace(/\s*\(\{\{\s*(advance|balance)\s*\}\}\)/g, '').replace(/^is\s+/i, '').replace(/\.$/, '')
    const label = m[1] ? `Remaining, ${words}` : words.charAt(0).toUpperCase() + words.slice(1)
    rows.push({ id: newId(), label: { en: label.slice(0, 80), hi: '' }, mode: 'percent', value: Number(m[2]), when: { en: label.slice(80, 200), hi: '' } })
  }
  const whole = rows.length <= 12 && rows.reduce((n, r) => n + r.value, 0) === 100
  all[at] = { ...pay, id: 'payment', body: whole ? { en: rest.join('\n').trim(), hi: '' } : pay.body }
  return { ...base, intro: { en: intro, hi: '' }, clauses: all, plan: whole ? rows : /%/.test(pay.body.en) ? [] : base.plan }
}

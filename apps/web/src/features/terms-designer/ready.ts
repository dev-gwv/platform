import type { TermsClause, TermsDesignDoc, TermsPlanRow } from '@ipc/contracts'

/**
 * The ready words of the Terms Designer (0354), in English and हिन्दी: the
 * owner's own wedding terms (features/terms/templates.ts, "Mulberry
 * Weddings"), without the payment figures -- those come only from the plan,
 * so the words and the plan can never disagree.
 *
 * A clause's id is also its picture (icons.tsx), so keep the ids.
 */
type Both = { en: string; hi: string }
const c = (id: string, en: [string, string], hi: [string, string]): TermsClause => ({
  id,
  on: true,
  title: { en: en[0], hi: hi[0] },
  body: { en: en[1], hi: hi[1] },
})

const CLAUSES = {
  booking: c('booking', ['Booking', 'Your date is confirmed only after the first payment is received.'], ['बुकिंग', 'पहला पेमेंट मिलने के बाद ही आपकी तारीख़ पक्की मानी जाएगी।']),
  payment: c('payment', ['Payments', 'Please pay as per the payment plan above, by bank transfer, UPI or cash. Work moves ahead once each payment is received.'], ['पेमेंट', 'कृपया ऊपर दिए गए पेमेंट प्लान के अनुसार बैंक ट्रांसफ़र, UPI या नकद से पेमेंट करें। हर पेमेंट मिलने के बाद ही आगे का काम शुरू होगा।']),
  photos: c('photos', ['Photos', 'Raw photos are shared within 7–10 days after all dues are cleared. A selection of the best edited photos may be shared within 5–7 days after the last function.'], ['फ़ोटो', 'सभी बकाया पेमेंट पूरे होने के बाद 7–10 दिनों में रॉ फ़ोटो दिए जाएँगे। आख़िरी फ़ंक्शन के 5–7 दिनों के अंदर चुनिंदा एडिट किए हुए फ़ोटो दिए जा सकते हैं।']),
  film: c('film', ['Wedding film', 'The first wedding film is delivered within 35 days after you approve the songs. Editing time starts from the day the songs are approved.'], ['वेडिंग फ़िल्म', 'गाने फ़ाइनल होने के 35 दिनों के अंदर पहली वेडिंग फ़िल्म दी जाएगी। एडिटिंग का समय गाने फ़ाइनल होने के दिन से शुरू होता है।']),
  album: c('album', ['Album', 'If an album is included, please choose your photos within one month of receiving them. The album is delivered within 15 days after the design is approved and the payment is complete. A delay in choosing photos may delay the album.'], ['एल्बम', 'अगर एल्बम पैकेज में शामिल है, तो फ़ोटो मिलने के एक महीने के अंदर अपनी पसंद के फ़ोटो चुन लें। डिज़ाइन फ़ाइनल होने और पेमेंट पूरा होने के 15 दिनों में एल्बम दिया जाएगा। फ़ोटो चुनने में देरी होने पर एल्बम में भी देरी हो सकती है।']),
  portrait: c('portrait', ['Couple portraits', 'Please keep at least 40–45 minutes for the bride and groom portrait shoot.'], ['कपल पोर्ट्रेट', 'दूल्हा-दुल्हन के पोर्ट्रेट शूट के लिए कम से कम 40–45 मिनट का समय ज़रूर रखें।']),
  hours: c('hours', ['Hours of work', 'Smaller functions like haldi, mehendi and engagement are covered for 5–6 hours. The team leaves after the vidaai unless coverage after it is agreed in advance. Extra hours are charged separately.'], ['काम के घंटे', 'हल्दी, मेहंदी और सगाई जैसे छोटे फ़ंक्शन 5–6 घंटे कवर किए जाते हैं। विदाई के बाद टीम चली जाएगी, जब तक उसके बाद की कवरेज पहले से तय न हो। अतिरिक्त घंटों का चार्ज अलग होगा।']),
  travel: c('travel', ['Travel and stay', 'Travel, food and stay for the team outside the city are paid by the client unless they are part of the package.'], ['यात्रा और ठहरना', 'शहर के बाहर टीम की यात्रा, खाने और ठहरने का खर्च क्लाइंट देंगे, जब तक यह पैकेज में शामिल न हो।']),
  cancel: c('cancel', ['Cancellation', 'If the booking is cancelled for any reason, the first payment is not refundable.'], ['कैंसिलेशन', 'किसी भी कारण से बुकिंग कैंसिल होने पर पहला पेमेंट वापस नहीं किया जाएगा।']),
  dates: c('dates', ['Date change', 'If your date changes, we will do our best to move to the new date, subject to our team being free.'], ['तारीख़ में बदलाव', 'अगर आपकी तारीख़ बदलती है, तो टीम के ख़ाली होने पर हम नई तारीख़ पर काम करने की पूरी कोशिश करेंगे।']),
  social: c('social', ['Portfolio and social media', 'We may use selected photos and films in our portfolio and on social media. If you do not want this, please tell us in writing.'], ['पोर्टफ़ोलियो और सोशल मीडिया', 'हम चुनिंदा फ़ोटो और फ़िल्में अपने पोर्टफ़ोलियो और सोशल मीडिया पर इस्तेमाल कर सकते हैं। अगर आप यह नहीं चाहते, तो कृपया हमें लिखकर बताएँ।']),
  backup: c('backup', ['Your backup', 'After final delivery, please keep your own copy of all photos and videos. The studio is not responsible for data lost after delivery.'], ['आपका बैकअप', 'फ़ाइनल डिलीवरी के बाद सभी फ़ोटो और वीडियो की अपनी कॉपी ज़रूर रखें। डिलीवरी के बाद डेटा खोने पर स्टूडियो ज़िम्मेदार नहीं होगा।']),
  weather: c('weather', ['Weather', 'If the shoot cannot happen because of the weather, we will fix a new date at no extra cost.'], ['मौसम', 'अगर मौसम की वजह से शूट नहीं हो पाता, तो हम बिना अतिरिक्त चार्ज के नई तारीख़ तय करेंगे।']),
  location: c('location', ['Location and permits', 'Entry fees and permits for the location are paid by the client unless they are part of the package.'], ['लोकेशन और परमिशन', 'लोकेशन की एंट्री फ़ीस और परमिशन का खर्च क्लाइंट देंगे, जब तक यह पैकेज में शामिल न हो।']),
  shootfiles: c('photos', ['Delivery', 'Edited photos are delivered within 21 days and the film, if any, within 30 days of the shoot.'], ['डिलीवरी', 'शूट के 21 दिनों के अंदर एडिट किए हुए फ़ोटो और 30 दिनों के अंदर फ़िल्म (अगर शामिल है) दी जाएगी।']),
  eventfiles: c('photos', ['Delivery', 'Edited photos are delivered within 7 working days and videos within 15 working days.'], ['डिलीवरी', 'एडिट किए हुए फ़ोटो 7 कार्य दिवसों में और वीडियो 15 कार्य दिवसों में दिए जाएँगे।']),
  scope: c('scope', ['What is covered', 'The coverage is as agreed in the quotation. Anything extra asked for on the day is charged separately.'], ['क्या शामिल है', 'कवरेज कोटेशन में तय अनुसार होगी। उस दिन कुछ अतिरिक्त माँगने पर उसका चार्ज अलग होगा।']),
} satisfies Record<string, TermsClause>

type PlanParts = ReadonlyArray<{ label: Both; percent: number; when: Both }>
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
      { label: { en: 'Booking amount', hi: 'बुकिंग राशि' }, percent: 30, when: SIGNING },
      { label: { en: 'First function', hi: 'पहला फ़ंक्शन' }, percent: 30, when: { en: 'On the first day of shooting', hi: 'शूट के पहले दिन' } },
      { label: { en: 'Last function', hi: 'आख़िरी फ़ंक्शन' }, percent: 30, when: { en: 'On the last day of shooting', hi: 'शूट के आख़िरी दिन' } },
      { label: { en: 'Delivery', hi: 'डिलीवरी' }, percent: 10, when: { en: 'Before the data is handed over', hi: 'डेटा देने से पहले' } },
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
export const STARTERS: readonly Starter[] = [
  { key: 'wedding', name: 'Wedding', title: 'Wedding terms', plan: '30-30-30-10', look: 'maroon', clauses: [C.booking, C.payment, C.photos, C.film, C.album, C.portrait, C.hours, C.travel, C.cancel, C.dates, C.social, C.backup] },
  { key: 'prewedding', name: 'Pre-wedding or one shoot', title: 'Pre-wedding terms', plan: '50-50', look: 'blush', clauses: [C.booking, C.payment, C.location, C.weather, C.shootfiles, C.cancel, C.dates, C.social, C.backup] },
  { key: 'event', name: 'Business or event', title: 'Event terms', plan: '100', look: 'navy', clauses: [C.booking, C.payment, C.scope, C.eventfiles, C.travel, C.cancel, C.dates, C.backup] },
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

import { describe, expect, it } from 'vitest'
import type { TermsPlanRow, TermsSend } from '@ipc/contracts'
import { LOOKS, lookFor, onWhite, readable, strongest } from './looks'
import { BUILT_IN_TEMPLATES } from '@/features/terms/templates'
import { fillWords, missingIn, planLines, planProblem, sendWords, termsNumber } from './plan'
import { READY_PLANS, STARTERS, WEDDING, clausesFromText, docFromText, planKey, planRows, starterDoc } from './ready'
import { groupSends, inFilter, sendState } from './sent'

const STUDIO = { name: 'Asha', logo: null, phone: '', email: '', address: '', website: '', gstin: '' }
const pct = (...v: number[]): TermsPlanRow[] => v.map((value, i) => ({ id: String(i), label: { en: 'a', hi: '' }, mode: 'percent', value, when: { en: '', hi: '' } }))

describe('ready terms', () => {
  it.each(STARTERS.map((s) => [s.key, s] as const))('%s is complete in both languages and adds up', (_, s) => {
    const d = starterDoc(s, STUDIO, '')
    expect(missingIn(d, 'en')).toBe(0)
    expect(missingIn(d, 'hi')).toBe(0)
    expect(planProblem(d.plan, null)).toBeNull()
    // The plan is the only place a share is written.
    expect(JSON.stringify(d.clauses)).not.toMatch(/\d\s*%/)
  })
  it('knows a ready plan again after it is used', () => {
    for (const p of READY_PLANS) expect(planKey(planRows(p))).toBe(p.key)
  })
})

describe("the owner's own wedding terms", () => {
  const text = BUILT_IN_TEMPLATES.find((t) => t.key === 'mulberry')!.body
  const base = starterDoc(STARTERS[0]!, STUDIO, '')
  const made = docFromText(text, base)
  it('are word for word and in order', () => {
    expect(WEDDING.map((x) => [x.title.en, x.body.en])).toEqual(made.clauses.map((x) => [x.title.en, x.body.en]))
    expect(WEDDING).toHaveLength(13)
  })
  it('have the same payments, read inside the payment term', () => {
    expect(made.plan.map((r) => [r.value, r.label.en])).toEqual(base.plan.map((r) => [r.value, r.label.en]))
    expect(made.clauses[2]!.id).toBe('payment')
    expect(base.plan_at).toBe('clause')
  })
  it('open with the studio, the client, the event and the amount', () => {
    const d = { ...made, event: 'Wedding', total: 210000 }
    expect(fillWords(d.intro.en, d, 'en', 'Priya')).toBe('These terms are between Asha and Priya for Wedding. The total agreed amount is ₹2,10,000.')
    expect(fillWords(base.intro.en, d, 'en', 'Priya')).toBe(fillWords(d.intro.en, d, 'en', 'Priya'))
    expect(fillWords(base.intro.hi, base, 'hi')).not.toContain('{{')
  })
  it('a saved payment term that does not make 100% stays as written', () => {
    const d = docFromText('Hello.\n1. Payment\n40% now.\n40% later.', base)
    expect([d.plan, d.clauses[0]!.body.en]).toEqual([[], '40% now.\n40% later.'])
  })
})

describe('payment plan', () => {
  it('always adds up to the total, to the rupee', () => {
    const l = planLines(pct(33.33, 33.33, 33.34), 100001)
    expect(l.reduce((n, x) => n + (x.amount ?? 0), 0)).toBe(100001)
  })
  it('says when it does not', () => {
    expect(planProblem(pct(30, 30), null)).toMatch(/60%/)
    expect(planProblem([{ ...pct(1)[0]!, mode: 'amount', value: 500 }], 1000)).toMatch(/₹500.*₹1,000/)
  })
})

describe('saved terms become clauses', () => {
  it('keeps every word', () => {
    const c = clausesFromText('Between A and B.\n\n1. Album\nIn 15 days.\nExtra pages cost more.\n2) Travel\nPaid by the client.')
    expect(c.map((x) => [x.title.en, x.body.en])).toEqual([
      ['', 'Between A and B.'],
      ['Album', 'In 15 days.\nExtra pages cost more.'],
      ['Travel', 'Paid by the client.'],
    ])
  })
  it('puts what is past forty clauses into the last one', () => {
    const c = clausesFromText(Array.from({ length: 45 }, (_, i) => `${i + 1}. T${i + 1}\nbody${i + 1}`).join('\n'))
    expect(c).toHaveLength(40)
    for (const n of [40, 41, 45]) expect(c[39]!.title.en + c[39]!.body.en).toContain(`T${n}`)
  })
})

describe('colours', () => {
  it('white reads on any studio colour', () => {
    for (const x of ['#ffff00', '#ffffff', '#00ffcc', '#112233']) expect(onWhite(readable(x))).toBeGreaterThanOrEqual(4.5)
  })
  it('wears the studio colour only when one is picked', () => {
    expect(lookFor({ look: LOOKS[1]!.key, colour: null })).toBe(LOOKS[1])
    expect(lookFor({ look: LOOKS[1]!.key, colour: '#123456' }).accent).toBe('#123456')
  })
  it('finds a logo colour, and none in black and white', () => {
    const px = (c: number[], n: number) => Array.from({ length: n }, () => c).flat()
    expect(strongest([...px([255, 255, 255, 255], 100), ...px([200, 20, 40, 255], 20)])).toBe('#c81428')
    expect(strongest([...px([255, 255, 255, 255], 50), ...px([0, 0, 0, 255], 50)])).toBeNull()
  })
})

const send = (x: Partial<TermsSend>): TermsSend => ({
  id: 'a', design_id: 'd', project_id: null, project_name: null, copy_of: null, number: 7, title: 'T', token: 't', lang: 'en', studio: 'Asha', sign: true, event: '', total: null,
  client_name: 'Priya', client_phone: null, client_email: null, created_at: '2026-12-01T05:00:00Z', expires_at: '2026-12-15T05:00:00Z', emailed_at: null, email_error: null,
  views: 0, last_viewed_at: null, signed_at: null, signed_name: null, signed_here: false, stopped_at: null, ...x,
})
const now = Date.parse('2026-12-05T05:00:00Z')

describe('what was sent', () => {
  it('says where each copy stands', () => {
    expect(sendState(send({}), now).stage).toBe('waiting')
    expect(sendState(send({ views: 2, last_viewed_at: '2026-12-02T05:00:00Z' }), now).line).toMatch(/^Opened 2 times/)
    expect(sendState(send({}), now + 20 * 864e5).stage).toBe('lapsed')
    expect(sendState(send({ signed_at: '2026-12-02T05:00:00Z', signed_name: 'Priya S', signed_here: true }), now + 90 * 864e5).line).toMatch(/Signed by Priya S.*in person/)
  })
  it('keeps everyone signing the same words together, and nobody is lost', () => {
    const g = groupSends([send({ id: 'c', copy_of: 'gone' }), send({ id: 'b', copy_of: 'a' }), send({ id: 'a' })])
    expect(g.map((x) => [x.first.id, x.others.map((o) => o.id)])).toEqual([['c', []], ['a', ['b']]])
  })
  it('a stopped copy is not waiting to be signed', () => {
    expect(inFilter(send({ stopped_at: 'x' }), 'waiting')).toBe(false)
  })
  it('greets in the language the client sees', () => {
    expect(sendWords({ lang: 'hi', studio: 'Asha', sign: true }, 'Priya')).toMatch(/नमस्ते Priya.*\n.*Asha.*साइन/)
    expect(sendWords({ lang: 'en', studio: '', sign: false }, '')).toBe('Hi,\nHere are the terms and payment plan. Please read them.')
    expect(termsNumber(7)).toBe('TC-0007')
  })
})

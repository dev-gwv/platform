import { describe, expect, it } from 'vitest'
import { stReminderWords, stReminderWordsPatch } from '@ipc/contracts'
import { REMINDER_DEFAULTS, REMINDER_DETAILS } from '@ipc/domain'
import { atRiskWords, nudgeWords } from './sends'
import { DETAIL_LABELS, sampleOf, withText, wordsLine, wordsProblem } from './words-logic'

const OURS = stReminderWords.parse({})
const NOW = new Date('2026-12-28T06:00:00Z').getTime()

describe('editing what the reminders say (0352)', () => {
  it('keeps only what differs from ours, per language', () => {
    const own = withText(OURS, 'class', 'Class at {{time}}')
    expect(own.en).toEqual({ class: 'Class at {{time}}' })
    expect(own.hi).toEqual({})
    expect(withText(own, 'class', REMINDER_DEFAULTS.en.class).en).toEqual({})
    expect(withText(own, 'class', '  ').en).toEqual({})
    expect(withText({ ...own, language: 'hi' }, 'class', 'आइए')).toMatchObject({ en: { class: 'Class at {{time}}' }, hi: { class: 'आइए' } })
  })
  it('says what is in use', () => {
    expect(wordsLine(OURS)).toBe('English · our words')
    expect(wordsLine({ ...OURS, language: 'hi', hi: { redo: 'x' } })).toBe('हिन्दी · your own words')
  })
  it('finds words that cannot be saved, as the server does', () => {
    const bad = { ...OURS, hi: { redo: 'x {{zoom_link}}' } }
    expect(wordsProblem(bad)).toMatchObject({ language: 'hi', key: 'redo' })
    expect(stReminderWordsPatch.safeParse(bad).success).toBe(false)
    expect(stReminderWordsPatch.safeParse(OURS).success).toBe(true)
  })
  it('has a name for every detail, and a sample of every message', () => {
    for (const k of Object.keys(REMINDER_DETAILS) as (keyof typeof REMINDER_DETAILS)[]) {
      for (const d of REMINDER_DETAILS[k]) expect(DETAIL_LABELS[d], d).toBeTruthy()
      for (const language of ['en', 'hi'] as const) expect(sampleOf({ ...OURS, language }, k, 'Mastery', NOW)).toMatch(/Priya[\s\S]*https:/)
    }
    expect(sampleOf(OURS, 'class', 'M', NOW)).toContain('today at 8 pm')
  })
  it('the by-hand WhatsApp buttons change only once the studio changes the words', () => {
    const about = { what: 'Mission 9 assignment', dueAt: null, link: 'https://x.in/success' }
    const r = { name: 'Priya Shah', state: 'none' as const }
    expect(nudgeWords(r, about, NOW, OURS)).toBe(nudgeWords(r, about, NOW))
    expect(nudgeWords(r, about, NOW, { ...OURS, language: 'hi' })).toMatch(/^नमस्ते Priya, आपका Mission 9 असाइनमेंट/)
    const risk = { id: 'a', name: 'Priya', phone: null, reason: 'Missed missions 7 and 8' } as Parameters<typeof atRiskWords>[0]
    expect(atRiskWords(risk, 'Mastery', 'https://x.in', [], { ...OURS, en: { at_risk: 'Come back, {{first_name}}!' } })).toBe('Come back, Priya!')
  })
})

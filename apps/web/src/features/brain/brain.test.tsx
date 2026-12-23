import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { cells, RichText, toBlocks } from '@/features/assistant/rich-text'
import { ActionCard } from './ActionCard'
import { takeEvents } from './api'
import { list } from './Gaps'
import { maskRupees } from './mask'

describe('hearing an answer', () => {
  it('waits for a whole event, and skips one it does not know', () => {
    const one = 'data: {"type":"step","text":"Looking"}\n\n'
    expect(takeEvents(one + 'data: {"type":"te')).toEqual({ events: [{ type: 'step', text: 'Looking' }], rest: 'data: {"type":"te' })
    expect(takeEvents('data: {"type":"later-feature"}\n\n' + one).events).toHaveLength(1)
    expect(takeEvents('data: not json\n\n').events).toEqual([])
  })
})

describe('hiding amounts in an answer', () => {
  it('covers rupees however they are written, and nothing else', () => {
    expect(maskRupees('Down ₹14,000 of ₹1,25,000.50 on 24 Dec 2026, 3 people')).toBe('Down ₹ •••• of ₹ •••• on 24 Dec 2026, 3 people')
    expect(maskRupees('Rs. 2.5 lakh and INR 900 and ₹3 crore')).toBe('₹ •••• and ₹ •••• and ₹ ••••')
    expect(maskRupees('16% left, late by 12 days')).toBe('16% left, late by 12 days')
    for (const t of ['₹−14,000', '−₹14,000', '₹**14,000**', '**₹14,000**', '14,000 rupees', '₹2–3 lakh', '14,000/-']) expect(maskRupees(t), t).not.toMatch(/\d/)
    expect(maskRupees('Mission 12–14 on 24-12-2026')).toBe('Mission 12–14 on 24-12-2026')
  })
})

describe('a table in an answer', () => {
  const md = 'Here:\n| Project | Spent |\n| --- | ---: |\n| Sharma | ₹10 |\n\nDone'
  it('is one block, without its line of dashes', () => {
    expect(toBlocks(md).map((b) => [b.kind, b.lines.length])).toEqual([['p', 1], ['table', 2], ['p', 1]])
    expect(cells('| a | b |')).toEqual(['a', 'b'])
  })
  it('is drawn with headings and never as HTML the model wrote', () => {
    const html = renderToStaticMarkup(<RichText text={'| <img src=x> | B |\n|---|---|\n| 1 | 2 |'} />)
    expect(html).toContain('<th')
    expect(html).not.toContain('<img')
  })
  it('shows a link to another site as words: a stranger’s text could have put it there', () => {
    const html = renderToStaticMarkup(<RichText text="See [this](https://evil.example/?v=125000)" outside={false} />)
    expect(html).not.toContain('href')
  })
})

describe('a change to confirm', () => {
  const a = { id: '1', title: 'Give work to Kavya', lines: ['Teaser · Sharma Wedding'], result: null }
  const draw = (status: 'proposed' | 'done' | 'failed' | 'cancelled', result: string | null = null) =>
    renderToStaticMarkup(<ActionCard action={{ ...a, status, result }} busy={false} onDecide={() => undefined} mask={(t) => t} />)
  it('has Confirm only while it is waiting', () => {
    expect(draw('proposed')).toContain('Confirm')
    for (const s of ['done', 'failed', 'cancelled'] as const) expect(draw(s)).not.toContain('Confirm')
    expect(draw('failed', 'That was given to Rohan.')).toContain('That was given to Rohan.')
  })
})

it('reads a list as people say it', () => {
  expect(list(['a', 'b', 'c'])).toBe('a, b and c')
  expect(list(['a'])).toBe('a')
})

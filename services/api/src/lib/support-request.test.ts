import { describe, expect, it } from 'vitest'
import { formText, isUrgent, urgentPost, type FormAnswers } from './support-request'

const a: FormAnswers = {
  topic: 'money',
  urgency: 'today',
  problem: 'The advance   is on the project\nbut the invoice says full amount due.',
  page: 'Invoices (/money/invoices)',
  language: 'hi',
}

describe('the support call form (0318)', () => {
  it('posts at once only when something is broken or blocking their work', () => {
    expect(isUrgent(a)).toBe(false)
    expect(isUrgent({ ...a, topic: 'broken' })).toBe(true)
    expect(isUrgent({ ...a, urgency: 'blocking' })).toBe(true)
  })

  it('gives the brief their answers in plain words, on single lines', () => {
    const t = formText(a)
    expect(t).toContain('On the support form: Money & invoices · Today')
    expect(t).toContain('Where: Invoices (/money/invoices)')
    expect(t).toContain('Problem: The advance is on the project but the invoice says full amount due.')
    expect(t).toContain('Wants the call in Hindi.')
    expect(formText({ ...a, page: null, language: 'en' })).not.toMatch(/Where:|Hindi/)
  })

  it('says who, what and where in the urgent group post, with the ticket link', () => {
    const post = urgentPost({ name: 'Asha', studio: 'Mehta Studio', plan: 'Pro' }, { ...a, topic: 'broken' }, 'https://x/t/1')
    expect(post.split('\n')[0]).toBe('🚨 Something is broken -- support form')
    expect(post).toContain('Asha · Mehta Studio (Pro)')
    expect(post).toContain('Open: https://x/t/1')
    expect(urgentPost({ name: 'Asha', studio: null, plan: null }, { ...a, urgency: 'blocking' }, 'l')).toMatch(/^⏰ Blocking their work/)
  })

  it('keeps a long problem short in the post', () => {
    const post = urgentPost({ name: 'A', studio: null, plan: null }, { ...a, topic: 'broken', problem: 'x'.repeat(900) }, 'l')
    expect(post.length).toBeLessThan(500)
  })
})

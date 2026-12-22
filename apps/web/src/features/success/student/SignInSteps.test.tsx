import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { SignInSteps } from './SignInSteps'
import { SIGN_IN_START, type SignInScreen } from './sign-in'

const batch = { batch_id: '11111111-1111-4111-8111-111111111111', batch_name: 'Batch 7', program_name: 'Wedding Photography Mastery' }
const noop = () => undefined
const step = (form: SignInScreen, busy: string | null = null) =>
  SignInSteps({ form, busy, batch: { program_name: batch.program_name, batch_name: batch.batch_name }, oldLink: false, onNumber: noop, onName: noop, onGo: noop, onAnother: noop })

const number = { ...SIGN_IN_START, digits: '9811100004' }
const name = { ...number, joining: batch }
const which = { ...number, batches: [batch, { ...batch, batch_id: '22222222-2222-4222-8222-222222222222', batch_name: 'Batch 6' }] }

describe('the steps of the sign-in', () => {
  it('builds each step as its own form, never one turned into the next', () => {
    // React keeps a node whose place and tag match. The name form and the number form match button for
    // button, so without a key of their own the "Use another number" being tapped became the number
    // form's Continue, and the tap sent the same number again.
    const keys = [step(number).key, step(name).key, step(which).key]
    expect(keys.every((k) => typeof k === 'string' && k.length > 0)).toBe(true)
    expect(new Set(keys).size).toBe(3)
    expect(step(name).type).toBe('form')
    expect(step(number).type).toBe('form')
  })

  it('"Use another number" is a plain button, on the name step and on "Which batch?"', () => {
    for (const form of [name, which]) {
      const html = renderToStaticMarkup(step(form))
      const button = html.match(/<button[^>]*>Use another number<\/button>/)?.[0]
      expect(button).toContain('type="button"')
    }
    // The number step has nothing to go back to.
    expect(renderToStaticMarkup(step(number))).not.toContain('Use another number')
  })

  it('says each step in its own words', () => {
    const first = renderToStaticMarkup(step(SIGN_IN_START))
    expect(first).toContain('Your mobile number')
    expect(first).toContain('Wedding Photography Mastery · Batch 7')
    // An empty box, and Continue off until the number is whole.
    expect(first).toMatch(/<input[^>]*id="st-phone"[^>]*value=""/)
    expect(first).toMatch(/<button type="submit" disabled=""/)
    expect(renderToStaticMarkup(step(number))).toMatch(/id="st-phone"[^>]*value="98111 00004"/)

    const asked = renderToStaticMarkup(step(name))
    expect(asked).toContain('What is your name?')
    expect(asked).toContain('You are joining Batch 7.')
    expect(asked).not.toContain('st-phone')

    const pick = renderToStaticMarkup(step(which))
    expect(pick).toContain('Which batch?')
    expect(pick).toContain('Batch 6')
  })

  it('asks a student already on the list who they are, without "You are joining" and without Join', () => {
    const known = renderToStaticMarkup(step({ ...name, known: true }))
    expect(known).toContain('What is your name?')
    expect(known).toContain('So your coach knows who you are.')
    expect(known).not.toContain('You are joining')
    // One button sends the name, and it says Continue: they are in the batch already.
    const submit = known.match(/<button type="submit"[^>]*>(.*?)<\/button>/)?.[1] ?? ''
    expect(submit).toContain('Continue')
    expect(known).not.toMatch(/>\s*Join\s*</)
    // The way back is the same plain button, and the step is still its own form.
    expect(known.match(/<button[^>]*>Use another number<\/button>/)?.[0]).toContain('type="button"')
    expect(step({ ...name, known: true }).key).toBe(step(name).key)
    // Someone joining still reads which batch, and Join.
    const joining = renderToStaticMarkup(step(name))
    expect(joining).not.toContain('So your coach knows who you are.')
    expect(joining.match(/<button type="submit"[^>]*>(.*?)<\/button>/)?.[1]).toContain('Join')
  })

  it('shows what went wrong, and that a link is old', () => {
    expect(renderToStaticMarkup(step({ ...number, error: 'We could not find this number in Batch 7.' }))).toContain('role="alert"')
    const old = renderToStaticMarkup(SignInSteps({ form: SIGN_IN_START, busy: null, batch: null, oldLink: true, onNumber: noop, onName: noop, onGo: noop, onAnother: noop }))
    expect(old).toContain('This link is old. Ask your coach for the new one.')
  })
})

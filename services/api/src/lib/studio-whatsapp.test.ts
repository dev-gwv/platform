import { afterEach, describe, expect, it, vi } from 'vitest'
import { registerNumber } from './studio-whatsapp'
import { whatsappPin } from './secret-box'

const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

/** Meta's answers in order; returns what was asked. */
function meta(...answers: Response[]) {
  const calls: { url: string; init: RequestInit }[] = []
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    calls.push({ url, init })
    return answers.shift()!
  })
  return calls
}
afterEach(() => vi.unstubAllGlobals())

describe('registering a number picked in Embedded Signup', () => {
  it('registers a new number so it can send', async () => {
    const calls = meta(answer({ platform_type: 'NOT_APPLICABLE' }), answer({ success: true }))
    expect(await registerNumber('tok', '123', '012345')).toBe('registered')
    expect(calls[1]!.url).toMatch(/\/123\/register$/)
    expect(calls[1]!.init.method).toBe('POST')
    expect(JSON.parse(String(calls[1]!.init.body))).toEqual({ messaging_product: 'whatsapp', pin: '012345' })
  })

  it('leaves a number already on the Cloud API alone', async () => {
    const calls = meta(answer({ platform_type: 'CLOUD_API' }))
    expect(await registerNumber('tok', '123', '012345')).toBe('already')
    expect(calls).toHaveLength(1)
  })

  it('still registers when Meta will not say where the number is', async () => {
    meta(answer({ error: { message: 'no such field' } }, 400), answer({ success: true }))
    expect(await registerNumber('tok', '123', '012345')).toBe('registered')
  })

  it('says what to do about a PIN, and passes on any other refusal', async () => {
    meta(answer({}), answer({ error: { code: 133005, message: 'Two step verification PIN Mismatch' } }, 400))
    await expect(registerNumber('tok', '123', '012345')).rejects.toThrow('turn off Two-step verification')
    meta(answer({}), answer({ error: { code: 100, message: 'Something else' } }, 400))
    await expect(registerNumber('tok', '123', '012345')).rejects.toThrow('Something else')
  })

  it('gives a number the same six digits every time', () => {
    const env = { ENVIRONMENT: 'production', JWT_SECRET: 'x', WHATSAPP_TOKEN_KEY: 'k' } as const
    expect(whatsappPin(env, '123')).toMatch(/^\d{6}$/)
    expect(whatsappPin(env, '123')).toBe(whatsappPin(env, '123'))
    expect(whatsappPin(env, '124')).not.toBe(whatsappPin(env, '123'))
  })
})

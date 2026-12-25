import { afterEach, describe, expect, it, vi } from 'vitest'
import { crewText } from '../modules/studio-whatsapp/routes-crew'
import {
  jidPhone,
  sendWasenderText,
  wasenderInboundMessages,
  wasenderSessionEvent,
  wasenderStatus,
  wasenderUser,
} from './wasender'

const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
function wasender(reply: () => Response) {
  const calls: { url: string; init: RequestInit }[] = []
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    calls.push({ url, init })
    return reply()
  })
  return calls
}
afterEach(() => vi.unstubAllGlobals())
const send = () => sendWasenderText('key-1', '919876543210', 'Hi')

describe('WasenderAPI (0346)', () => {
  it('sends with the studio’s own key, to a full number', async () => {
    const calls = wasender(() => answer({ success: true, data: { msgId: 100000, status: 'in_progress' } }))
    expect(await send()).toEqual({ message_id: '100000' })
    expect(calls[0]!.url).toBe('https://www.wasenderapi.com/api/send-message')
    expect((calls[0]!.init.headers as Record<string, string>)['Authorization']).toBe('Bearer key-1')
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ to: '+919876543210', text: 'Hi' })
  })

  it('reads the link and the number behind it', async () => {
    wasender(() => answer({ status: 'connected' }))
    expect(await wasenderStatus('k')).toBe('connected')
    wasender(() => answer({ success: true, data: { id: '919811112222:42@s.whatsapp.net', name: ' Asha ' } }))
    expect(await wasenderUser('k')).toEqual({ phone: '919811112222', name: 'Asha' })
  })

  it('says what kind of no it was', async () => {
    wasender(() => answer({ success: false, message: 'Invalid API key' }, 401))
    await expect(send()).rejects.toMatchObject({ fault: 'key' })
    wasender(() => answer({ success: false, message: 'Your Whatsapp Session is not connected please connect your session first.' }, 400))
    await expect(send()).rejects.toMatchObject({ fault: 'session' })
    wasender(() => answer({ message: 'slow down', retry_after: 42 }, 429))
    await expect(send()).rejects.toMatchObject({ fault: 'slow', retryAfter: 42 })
    wasender(() => answer({ success: false, message: 'JID does not exist on WhatsApp.' }, 422))
    await expect(send()).rejects.toMatchObject({ fault: 'refused', message: 'JID does not exist on WhatsApp.' })
    wasender(() => answer({ success: false, message: 'Server error' }, 500))
    await expect(send()).rejects.toMatchObject({ fault: 'down' })
  })

  it('a gateway that gave up on a send may have delivered it, so that is not tried again either', async () => {
    for (const status of [502, 504, 520, 524]) {
      wasender(() => new Response('<html>', { status }))
      await expect(send()).rejects.toMatchObject({ fault: 'unsure' })
    }
    // Cloudflare could not reach Wasender at all: nothing went, so it is tried again.
    for (const status of [521, 522, 523, 525]) {
      wasender(() => new Response('<html>', { status }))
      await expect(send()).rejects.toMatchObject({ fault: 'down' })
    }
    // A question is only a question: asking again is safe.
    wasender(() => new Response('<html>', { status: 502 }))
    await expect(wasenderStatus('k')).rejects.toMatchObject({ fault: 'down' })
  })

  it('a send with no answer may have gone, so it is never one to try again', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new Error('timeout')
    })
    await expect(send()).rejects.toMatchObject({ fault: 'unsure' })
    await expect(wasenderStatus('k')).rejects.toMatchObject({ fault: 'down' })
  })

  it('knows a person’s number from a group or a hidden one', () => {
    expect(jidPhone('919876543210@s.whatsapp.net')).toBe('919876543210')
    expect(jidPhone('919876543210')).toBe('919876543210')
    expect(jidPhone('123456789012@lid')).toBeNull()
    expect(jidPhone('120363@g.us')).toBeNull()
  })

  it('takes in what people wrote, and nothing else', () => {
    const post = (key: object, rest: object, event = 'messages.received') => ({ event, sessionId: 'secret', data: { messages: { key, ...rest } } })
    const from = { id: 'A1', fromMe: false, remoteJid: '55@lid', cleanedSenderPn: '919876543210' }
    expect(wasenderInboundMessages(post(from, { pushName: 'Riya', messageBody: 'Hello', message: { conversation: 'Hello' } }))).toEqual([
      { from: '919876543210', name: 'Riya', text: 'Hello', id: 'A1', at: null },
    ])
    expect(wasenderInboundMessages(post(from, { message: { imageMessage: {} }, messageBody: 'the venue' }))[0]!.text).toBe('[Photo] the venue')
    expect(wasenderInboundMessages(post({ ...from, fromMe: true }, { messageBody: 'x' }))).toEqual([])
    expect(wasenderInboundMessages(post({ ...from, remoteJid: '1@g.us' }, { messageBody: 'x' }))).toEqual([])
    expect(wasenderInboundMessages(post({ ...from, remoteJid: 'status@broadcast' }, { messageBody: 'x' }))).toEqual([])
    expect(wasenderInboundMessages(post(from, { message: { reactionMessage: {} } }))).toEqual([])
    expect(wasenderInboundMessages(post({ id: 'A2', fromMe: false, remoteJid: '55@lid' }, { messageBody: 'x' }))).toEqual([])
    expect(wasenderInboundMessages(post(from, { messageBody: 'x' }, 'messages.update'))).toEqual([])
    expect(wasenderInboundMessages({ event: 'messages.upsert', data: { messages: [{ key: from, messageBody: 'Hi' }] } })).toHaveLength(1)
    expect(wasenderInboundMessages(null)).toEqual([])
    expect(wasenderSessionEvent({ event: 'session.status', data: { status: 'logged_out' } })).toBe('logged_out')
    expect(wasenderSessionEvent({ event: 'messages.received' })).toBeNull()
  })
})

describe('crewText (0346)', () => {
  it('fills the studio’s own words for one person', () => {
    const shoot = { name: 'Haldi', shoot_date: '2026-12-24', start_at: null, location: 'Taj', map_url: null, project_name: 'Sharma' }
    expect(crewText('Hi {{ first_name }}, {{function}} at {{venue}}. {{time}}\n{{nope}}', { name: 'Ravi Kumar', role: 'Candid' }, shoot as never, 'Asha')).toBe(
      'Hi Ravi, Haldi at Taj.\n{{nope}}',
    )
  })
})

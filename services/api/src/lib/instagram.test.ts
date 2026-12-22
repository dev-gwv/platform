import { describe, expect, it } from 'vitest'
import { instagramMessages } from './instagram'

const post = (...messaging: unknown[]) => ({ object: 'instagram', entry: [{ id: '17841400000000001', time: 1, messaging }] })
const from = (extra: object) => ({ sender: { id: '900' }, recipient: { id: '17841400000000001' }, timestamp: 1_797_900_000_000, ...extra })

describe('reading Instagram posts (0342)', () => {
  it('reads a message, an attachment and the ad it came from', () => {
    expect(instagramMessages(post(from({ message: { mid: 'm1', text: 'Free on 12 Feb?', referral: { source: 'ADS', ad_id: '55', ads_context_data: { ad_title: 'Wedding films' } } } })))).toEqual([
      { igUserId: '17841400000000001', igsid: '900', mid: 'm1', text: 'Free on 12 Feb?', at: '2026-12-22T00:40:00.000Z', out: false, ad: { title: 'Wedding films', ad_id: '55' } },
    ])
    expect(instagramMessages(post(from({ message: { mid: 'm2', attachments: [{ type: 'image' }, { type: 'odd' }] } })))[0]!.text).toBe('[Photo]\n[Attachment]')
    expect(instagramMessages(post(from({ postback: { mid: 'm3', title: 'What are your prices?' } })))[0]!.text).toBe('What are your prices?')
  })
  it('knows the studio’s own answer, and leaves out what is not a message', () => {
    const echo = { sender: { id: '17841400000000001' }, recipient: { id: '900' }, message: { mid: 'm4', text: 'Yes!', is_echo: true } }
    expect(instagramMessages(post(echo))[0]).toMatchObject({ out: true, igsid: '900', ad: null })
    expect(instagramMessages(post(from({ read: { mid: 'x' } }), from({ reaction: { mid: 'x', emoji: '❤' } }), from({ message: { mid: 'm5', is_deleted: true } })))).toEqual([])
    expect(instagramMessages({ object: 'page', entry: [] })).toEqual([])
    expect(instagramMessages(null)).toEqual([])
  })
})

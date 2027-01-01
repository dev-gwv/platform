import { describe, expect, it } from 'vitest'
import { mergeAsks } from './whatsapp-asks'

const ours = { at: new Date('2027-01-02T10:00:00Z'), company_id: 'c1', studio: 'Asha Studio', person: 'Asha', phone: '9000000001', email: 'a@example.com', page: '/settings/subscription', want: 'Pro plan' }
const theirs = { at: '2027-01-03T10:00:00.000Z', studioId: 'st1', companyId: 'c1', studio: 'Old name', person: 'Asha', phone: null, email: 'a@example.com', page: '/plan', want: 'storage' }

describe('who pressed WhatsApp us', () => {
  it('puts both apps in one list, newest first, and keeps a joined studio one studio', () => {
    const rows = mergeAsks([ours], [theirs], [{ id: 'c1', hidden: false, studio: 'Asha Studio', phone: '9000000001' }])
    expect(rows.map((r) => [r.app, r.studio_key, r.studio, r.phone])).toEqual([
      ['frameline', 'c1', 'Asha Studio', '9000000001'],
      ['studio_autopilot', 'c1', 'Asha Studio', '9000000001'],
    ])
  })

  it('keeps a studio that joined Frameline directly, and leaves a hidden company out', () => {
    const direct = { ...theirs, companyId: null, studioId: 'st2', studio: 'Direct', phone: '9000000002' }
    const rows = mergeAsks([], [theirs, direct], [{ id: 'c1', hidden: true, studio: 'Asha Studio', phone: null }])
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ studio_key: 'frameline:st2', company_id: null, studio: 'Direct', phone: '9000000002' })
  })
})

import { describe, expect, it } from 'vitest'
import type { WhatsappAsk } from '@ipc/contracts'
import { askedOn, askedStudios } from './asks'

const ask = (o: Partial<WhatsappAsk>): WhatsappAsk => ({
  at: '2027-01-02T10:00:00.000Z', app: 'studio_autopilot', studio_key: 'c1', company_id: 'c1', studio: 'Asha Studio',
  person: 'Asha', phone: null, email: null, page: '/settings/subscription', want: 'Pro plan, yearly', ...o,
})

describe('who asked on WhatsApp', () => {
  it('lists a studio once, with each thing it wanted and how often', () => {
    const rows = askedStudios([
      ask({ at: '2027-01-04T10:00:00.000Z', studio_key: 'c2', studio: 'Ravi Films' }),
      ask({ at: '2027-01-03T10:00:00.000Z', app: 'frameline', page: '/plan', want: 'storage', phone: '9000000001' }),
      ask({ at: '2027-01-02T10:00:00.000Z' }),
      ask({ at: '2027-01-01T10:00:00.000Z' }),
    ])
    expect(rows.map((r) => [r.studio, r.times])).toEqual([['Ravi Films', 1], ['Asha Studio', 3]])
    expect(rows[1]).toMatchObject({ phone: '9000000001', last: '2027-01-03T10:00:00.000Z' })
    expect(rows[1]!.wants).toEqual([
      { want: 'storage', where: 'Frameline, Plan page', times: 1 },
      { want: 'Pro plan, yearly', where: 'Plan & billing', times: 2 },
    ])
  })

  it('names the page, and shows one it does not know by its address', () => {
    expect(askedOn({ app: 'studio_autopilot', page: '/projects/p-1' })).toBe('a project’s Gallery tab')
    expect(askedOn({ app: 'frameline', page: '/' })).toBe('Frameline, Home')
    expect(askedOn({ app: 'studio_autopilot', page: '/elsewhere' })).toBe('/elsewhere')
  })
})

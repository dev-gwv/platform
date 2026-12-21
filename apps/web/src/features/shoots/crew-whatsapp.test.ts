import { describe, expect, it } from 'vitest'
import { crewPreview } from './CrewWhatsappDialog'

describe('crewPreview (0339)', () => {
  it('shows what the first person reads', () => {
    const text = crewPreview(
      'Hi {{1}}, you are on {{2}} at {{3}}. {{4}}',
      [{ kind: 'first_name' }, { kind: 'function' }, { kind: 'venue' }, { kind: 'text', text: 'Reach by 7 am' }],
      { name: 'Ravi Kumar', role: 'Candid' },
      { name: 'Haldi', shoot_date: '2026-12-24', start_at: null, location: 'Taj Palace', project_name: 'Sharma Wedding' },
      'Asha',
    )
    expect(text).toBe('Hi Ravi, you are on Haldi at Taj Palace. Reach by 7 am')
  })
})

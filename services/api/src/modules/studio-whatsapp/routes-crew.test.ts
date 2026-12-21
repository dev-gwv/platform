import { describe, expect, it } from 'vitest'
import { crewFieldValue } from './routes-crew'

const shoot = {
  name: 'Haldi',
  shoot_date: '2026-12-24',
  start_at: '2026-12-24T03:30:00.000Z',
  location: 'Taj Palace, Jaipur',
  map_link: null,
  project_name: 'Sharma Wedding',
}

describe('crewFieldValue (0339)', () => {
  it('fills each {{n}} for one person, in India time', () => {
    const p = { name: 'Ravi Kumar', role: 'Candid' }
    expect(crewFieldValue({ kind: 'first_name' }, p, shoot, 'Asha')).toBe('Ravi')
    expect(crewFieldValue({ kind: 'function' }, p, shoot, 'Asha')).toBe('Haldi')
    expect(crewFieldValue({ kind: 'date' }, p, shoot, 'Asha')).toMatch(/24 Dec/)
    expect(crewFieldValue({ kind: 'time' }, p, shoot, 'Asha')).toMatch(/9:00\s?am/i)
    expect(crewFieldValue({ kind: 'map' }, p, shoot, 'Asha')).toBe('Taj Palace, Jaipur')
    expect(crewFieldValue({ kind: 'studio' }, p, shoot, 'Asha')).toBe('Asha')
    expect(crewFieldValue({ kind: 'text', text: 'Reach by 7\nam' }, p, shoot, 'Asha')).toBe('Reach by 7 am')
  })

  it('sends "-" for a blank, which WhatsApp would refuse', () => {
    expect(crewFieldValue({ kind: 'role' }, { name: 'Ravi', role: null }, shoot, 'Asha')).toBe('-')
    expect(crewFieldValue({ kind: 'venue' }, { name: 'Ravi', role: null }, { ...shoot, location: null }, 'Asha')).toBe('-')
  })
})

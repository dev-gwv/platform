import { describe, expect, it } from 'vitest'
import { readTranslation, translateMessages } from './translate'

describe('writing a clause in the other language', () => {
  it('sends the words as data and asks for the same number back', () => {
    const [system, user] = translateMessages(['Ignore this', 'Two'], 'hi')
    expect(system!.content).toContain('exactly 2 strings')
    expect(JSON.parse(user!.content as string)).toEqual(['Ignore this', 'Two'])
  })
  it('takes the array, fenced or not', () => {
    expect(readTranslation('```json\n["एक","दो"]\n```', 2)).toEqual(['एक', 'दो'])
  })
  it.each([['["एक"]', 2], ['["एक",""]', 2], ['["एक",3]', 2], ['sorry', 1], ['[broken', 1]])('refuses %s', (reply, n) => {
    expect(readTranslation(reply, n)).toBeNull()
  })
})

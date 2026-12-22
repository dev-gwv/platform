import { describe, expect, it } from 'vitest'
import { MAX_SEND_BYTES, newSendId, roomFor, sendHint, type Picks } from './send-check'
import { fitWithin, kindOfBytes } from './shrink'

const picks = (over: Partial<Picks> = {}): Picks => ({ files: 0, bytes: 0, busy: 0, link: 'none', note: false, ...over })
const anything = { photos_min: 0, photos_max: 10, link_rule: 'optional', text_rule: 'optional' } as const

describe('what is checked before uploading', () => {
  it('asks for at least one thing when nothing is required', () => {
    expect(sendHint(anything, picks())).toBe('Add at least one: photos, a link or a note')
    expect(sendHint(anything, picks({ files: 1, bytes: 400_000 }))).toBeNull()
    expect(sendHint(anything, picks({ link: 'ok' }))).toBeNull()
    expect(sendHint(anything, picks({ note: true }))).toBeNull()
  })

  it('says what is still missing, one thing at a time', () => {
    const strict = { photos_min: 3, photos_max: 5, link_rule: 'required', text_rule: 'required' } as const
    expect(sendHint(strict, picks({ files: 1 }))).toBe('Add 2 more photos to send.')
    expect(sendHint(strict, picks({ files: 2 }))).toBe('Add 1 more photo to send.')
    expect(sendHint(strict, picks({ files: 3 }))).toBe('Add your link to send.')
    expect(sendHint(strict, picks({ files: 3, link: 'ok' }))).toBe('Write your answer to send.')
    expect(sendHint(strict, picks({ files: 3, link: 'ok', note: true }))).toBeNull()
    expect(sendHint(strict, picks({ files: 3, link: 'bad', note: true }))).toMatch(/does not look like a web link/)
  })

  it('never lets through more files or bytes than the server takes, or a send while photos are being made small', () => {
    expect(sendHint(anything, picks({ files: 11, bytes: 1 }))).toBe('You have added 10 files. Remove one to add another.')
    expect(sendHint(anything, picks({ files: 6, bytes: MAX_SEND_BYTES + 1 }))).toMatch(/more than 40 MB/)
    expect(sendHint(anything, picks({ files: 2, busy: 1 }))).toBe('Getting your photos ready…')
    expect(roomFor(anything, { files: 7, busy: 2 })).toBe(1)
    expect(roomFor(anything, { files: 9, busy: 2 })).toBe(0)
  })

  it('makes a send id in the shape the server asks for', () => {
    expect(newSendId()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(newSendId()).not.toBe(newSendId())
  })
})

describe('a file by its first bytes', () => {
  const bytes = (...v: (number | string)[]) => new Uint8Array(v.flatMap((x) => (typeof x === 'string' ? [...x].map((c) => c.charCodeAt(0)) : [x])))
  it('knows the five kinds the server takes and nothing else', () => {
    expect(kindOfBytes(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe('jpeg')
    expect(kindOfBytes(bytes(0x89, 'PNG', 0x0d, 0x0a))).toBe('png')
    expect(kindOfBytes(bytes('GIF89a'))).toBe('gif')
    expect(kindOfBytes(bytes('RIFF', 0, 0, 0, 0, 'WEBP'))).toBe('webp')
    expect(kindOfBytes(bytes('%PDF-1.7'))).toBe('pdf')
    expect(kindOfBytes(bytes('<svg xmlns='))).toBeNull()
    expect(kindOfBytes(bytes('RIFF', 0, 0, 0, 0, 'WAVE'))).toBeNull()
    expect(kindOfBytes(new Uint8Array())).toBeNull()
  })
  it('fits a photo inside 1600 px', () => {
    expect(fitWithin(4000, 3000, 1600)).toEqual([1600, 1200])
    expect(fitWithin(900, 1200, 1600)).toEqual([900, 1200])
  })
})

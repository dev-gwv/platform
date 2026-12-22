import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Env } from '../../context'
import type * as SheetModule from '../../lib/diamond-sheet'

/**
 * The student list read by the server's own Google account (0344): the sheet
 * can stay private, shared with that address. Google itself is a stand-in.
 */
const box = vi.hoisted(() => ({ tabs: [] as string[][][], fail: null as Error | null, asked: [] as string[], whole: [] as boolean[] }))
vi.mock('../../lib/diamond-sheet', async (importOriginal) => {
  const actual = await importOriginal<typeof SheetModule>()
  return {
    ...actual,
    readSheet: vi.fn(async (_env: unknown, url: string, whole = false) => {
      box.asked.push(url)
      box.whole.push(whole)
      if (box.fail) throw box.fail
      return box.tabs
    }),
  }
})
// API-B's modules are not what is tested here.
vi.mock('./certificates', () => ({ afterChange: vi.fn(async () => 0), sweepGraduations: vi.fn(async () => 0) }))
vi.mock('./ai-check', () => ({ rerunStaleChecks: vi.fn(async () => 0) }))

const { readStudentSheet, SheetError } = await import('./sync')

const LINK = 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit#gid=7'
const withAccount = { GOOGLE_SA_EMAIL: 'reader@project.iam.gserviceaccount.com', GOOGLE_SA_PRIVATE_KEY: 'key' } as Env
const without = {} as Env

afterEach(() => {
  box.tabs = []
  box.fail = null
  box.asked = []
  box.whole = []
  vi.unstubAllGlobals()
})

describe('reading the student list sheet', () => {
  it('uses the server’s own Google account when it has one: the linked tab, blank rows out', async () => {
    box.tabs = [
      [['Name', 'Phone'], ['', ''], ['Priya', '9876543210']],
      [['Another tab'], ['x']],
    ]
    expect(await readStudentSheet(withAccount, LINK, true)).toEqual([
      ['Name', 'Phone'],
      ['Priya', '9876543210'],
    ])
    expect(box.asked).toEqual([LINK])
  })

  it('asks for the whole tab: the mobile numbers may be in column AB, the last student on row 12,000', async () => {
    const wide = Array.from({ length: 30 }, (_, i) => `Col ${i + 1}`)
    box.tabs = [[wide, ...Array.from({ length: 12_000 }, (_, i) => [...wide.slice(0, 27).map(() => ''), String(9_000_000_000 + i)])]]
    const rows = await readStudentSheet(withAccount, LINK, true)
    expect(box.whole).toEqual([true])
    expect(rows).toHaveLength(12_001)
    expect(rows[0]).toHaveLength(30)
    expect(rows[12_000]![27]).toBe('9000011999')
    // Whole, the limit on rows can be met at last.
    box.tabs = [Array.from({ length: 20_001 }, () => ['x'])]
    await expect(readStudentSheet(withAccount, LINK, true)).rejects.toThrow('That sheet is too big to read.')
  })

  it('never uses the server’s account for a studio that may not: the sheet is read as a public CSV', async () => {
    const asked: string[] = []
    vi.stubGlobal('fetch', async (url: string) => {
      asked.push(url)
      return new Response('Name,Phone\nPriya,9876543210\n', { headers: { 'content-type': 'text/csv' } })
    })
    expect(await readStudentSheet(withAccount, LINK, false)).toHaveLength(2)
    expect(box.asked).toEqual([])
    expect(asked).toEqual(['https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/export?format=csv&gid=7'])
    // A private sheet answers that studio as it answers anyone without the link's permission.
    vi.stubGlobal('fetch', async () => new Response('<html>Sign in</html>', { headers: { 'content-type': 'text/html' } }))
    await expect(readStudentSheet(withAccount, LINK, false)).rejects.toThrow('Google would not share the sheet. Set it to "Anyone with the link can view" and try again.')
    expect(box.asked).toEqual([])
  })

  it('tells the admin which address to share a private sheet with', async () => {
    box.fail = new Error('Google would not share the sheet. In the sheet press Share → General access → “Anyone with the link” (Viewer), then refresh.')
    await expect(readStudentSheet(withAccount, LINK, true)).rejects.toThrow(
      'Google would not share the sheet. Share it with reader@project.iam.gserviceaccount.com as a Viewer, then try again.',
    )
    await expect(readStudentSheet(withAccount, LINK, true)).rejects.toBeInstanceOf(SheetError)
    await expect(readStudentSheet(withAccount, 'https://example.com/list', true)).rejects.toThrow('That is not a Google Sheets link.')
    // Any other trouble is not a sharing problem, and is not dressed up as one.
    box.fail = new TypeError('fetch failed')
    await expect(readStudentSheet(withAccount, LINK, true)).rejects.not.toBeInstanceOf(SheetError)
  })

  it('without one, reads the sheet as a public CSV as before', async () => {
    const csv = async (url: string) => {
      expect(url).toBe('https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/export?format=csv&gid=7')
      return new Response('Name,Phone\nPriya,9876543210\n', { headers: { 'content-type': 'text/csv' } })
    }
    expect(await readStudentSheet(without, LINK, true, csv)).toHaveLength(2)
    expect(box.asked).toEqual([])
  })
})

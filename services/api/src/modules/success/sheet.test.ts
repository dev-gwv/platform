import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Env } from '../../context'
import type * as SheetModule from '../../lib/diamond-sheet'

/**
 * The student list read by the server's own Google account (0344): the sheet
 * can stay private, shared with that address. Google itself is a stand-in.
 */
const box = vi.hoisted(() => ({ tabs: [] as string[][][], fail: null as Error | null, asked: [] as string[] }))
vi.mock('../../lib/diamond-sheet', async (importOriginal) => {
  const actual = await importOriginal<typeof SheetModule>()
  return {
    ...actual,
    readSheet: vi.fn(async (_env: unknown, url: string) => {
      box.asked.push(url)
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
})

describe('reading the student list sheet', () => {
  it('uses the server’s own Google account when it has one: the linked tab, blank rows out', async () => {
    box.tabs = [
      [['Name', 'Phone'], ['', ''], ['Priya', '9876543210']],
      [['Another tab'], ['x']],
    ]
    expect(await readStudentSheet(withAccount, LINK)).toEqual([
      ['Name', 'Phone'],
      ['Priya', '9876543210'],
    ])
    expect(box.asked).toEqual([LINK])
  })

  it('tells the admin which address to share a private sheet with', async () => {
    box.fail = new Error('Google would not share the sheet. In the sheet press Share → General access → “Anyone with the link” (Viewer), then refresh.')
    await expect(readStudentSheet(withAccount, LINK)).rejects.toThrow(
      'Google would not share the sheet. Share it with reader@project.iam.gserviceaccount.com as a Viewer, then try again.',
    )
    await expect(readStudentSheet(withAccount, LINK)).rejects.toBeInstanceOf(SheetError)
    await expect(readStudentSheet(withAccount, 'https://example.com/list')).rejects.toThrow('That is not a Google Sheets link.')
    // Any other trouble is not a sharing problem, and is not dressed up as one.
    box.fail = new TypeError('fetch failed')
    await expect(readStudentSheet(withAccount, LINK)).rejects.not.toBeInstanceOf(SheetError)
  })

  it('without one, reads the sheet as a public CSV as before', async () => {
    const csv = async (url: string) => {
      expect(url).toBe('https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/export?format=csv&gid=7')
      return new Response('Name,Phone\nPriya,9876543210\n', { headers: { 'content-type': 'text/csv' } })
    }
    expect(await readStudentSheet(without, LINK, csv)).toHaveLength(2)
    expect(box.asked).toEqual([])
  })
})

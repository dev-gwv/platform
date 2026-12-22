import { generateKeyPairSync } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Env } from '../context'
import { parseCsv, phonesIn, publishedCsvUrl, readSheet, rosterFromRows, rosterFromTabs, sheetReadDue, sheetRef } from './diamond-sheet'

describe('the IPC Diamond member sheet', () => {
  it('finds the spreadsheet and tab in a pasted link', () => {
    expect(sheetRef('https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/edit#gid=42')).toEqual({
      id: '1AbCdEfGhIjKlMnOpQrStUvWxYz012345',
      gid: '42',
    })
    expect(sheetRef('https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/edit')?.gid).toBeNull()
    expect(sheetRef('https://example.com/sheet')).toBeNull()
  })

  it('reads quoted CSV cells', () => {
    expect(parseCsv('Name,Phone\r\n"Sharma, Asha",98765 43210\n"Say ""hi""",x')).toEqual([
      ['Name', 'Phone'],
      ['Sharma, Asha', '98765 43210'],
      ['Say "hi"', 'x'],
    ])
  })

  it('reads every number in a cell as its last ten digits', () => {
    expect(phonesIn('+91 98765-43210 / 091234 56780')).toEqual(['9876543210', '9123456780'])
    expect(phonesIn('12345')).toEqual([])
  })

  it('takes the phone column by its heading, with the name beside it', () => {
    const rows = [
      ['S.No', 'Member Name', 'City', 'Mobile Number'],
      ['1', 'Asha', 'Pune', '+91 98765 43210'],
      ['2', 'Ravi', 'Delhi', ''],
      ['3', 'Asha again', 'Pune', '9876543210'],
    ]
    expect(rosterFromRows(rows)).toEqual([{ phone: '9876543210', name: 'Asha' }])
  })

  it('finds the numbers without a heading, first row included', () => {
    const rows = [
      ['Asha', '9876543210'],
      ['Ravi', '9123456780'],
    ]
    expect(rosterFromRows(rows).map((r) => r.phone)).toEqual(['9876543210', '9123456780'])
  })

  it('gives nothing for a sheet with no numbers', () => {
    expect(rosterFromRows([['Name'], ['Asha']])).toEqual([])
    expect(rosterFromRows([])).toEqual([])
  })

  // Owner, 20 Oct: members on the list were told their number was not found.
  it('reads numbers however the sheet wrote them', () => {
    expect(phonesIn('98,765,43,210')).toEqual(['9876543210'])
    expect(phonesIn('9.87654321E+09')).toEqual(['9876543210'])
    expect(phonesIn('9876543210 9123456780')).toEqual(['9876543210', '9123456780'])
    expect(phonesIn('9876543210,9123456780')).toEqual(['9876543210', '9123456780'])
    expect(phonesIn('+919876543210 and 09123456780')).toEqual(['9876543210', '9123456780'])
    expect(phonesIn('9876543210 & 9123456780')).toEqual(['9876543210', '9123456780'])
  })

  it('reads every column that holds numbers, whatever its heading', () => {
    const rows = [
      ['Contact Name', 'Mob.', 'City', 'Alternate'],
      ['Asha', '98765 43210', 'Pune', ''],
      ['Ravi', '9123456780', 'Delhi', '9000012345'],
      ['Meena', '', 'Agra', '8000012345'],
    ]
    expect(rosterFromRows(rows)).toEqual([
      { phone: '9876543210', name: 'Asha' },
      { phone: '9123456780', name: 'Ravi' },
      { phone: '9000012345', name: 'Ravi' },
      { phone: '8000012345', name: 'Meena' },
    ])
  })

  it('does not take a number-looking ID or amount column', () => {
    const rows = [
      ['Name', 'Phone', 'Paid'],
      ['Asha', '9876543210', '25000'],
      ['Ravi', '9123456780', '25000'],
    ]
    expect(rosterFromRows(rows).map((r) => r.phone)).toEqual(['9876543210', '9123456780'])
  })

  it('reads every tab, each with its own heading', () => {
    const tabs = [
      [['Name', 'Phone'], ['Asha', '9876543210']],
      [['Mobile', 'Full name'], ['9123456780', 'Ravi'], ['9876543210', 'Asha again']],
    ]
    expect(rosterFromTabs(tabs)).toEqual([
      { phone: '9876543210', name: 'Asha' },
      { phone: '9123456780', name: 'Ravi' },
    ])
  })

  it('reads a "Publish to the web" link as that tab\'s CSV', () => {
    const pub = 'https://docs.google.com/spreadsheets/d/e/2PACX-1vSv8jEjX6EyndWvqcJ3A6L3lck17q46mPajtl8TAHYQ2-aB3sdrIhq1PDSUHQNbSMTw07GJFcO1b_bw'
    expect(publishedCsvUrl(`${pub}/pubhtml?gid=1507599502&single=true`)).toBe(`${pub}/pub?gid=1507599502&single=true&output=csv`)
    expect(publishedCsvUrl(`${pub}/pubhtml`)).toBe(`${pub}/pub?output=csv`)
    expect(publishedCsvUrl('https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/edit')).toBeNull()
    expect(sheetRef(`${pub}/pubhtml`)).toBeNull()
  })

  it('reads the sheet again only every 12 hours on its own (owner, 21 Oct)', () => {
    const now = new Date('2026-10-21T12:00:00Z')
    expect(sheetReadDue(null, now)).toBe(true)
    expect(sheetReadDue('2026-10-21T01:00:00Z', now)).toBe(false)
    expect(sheetReadDue('2026-10-21T00:00:00Z', now)).toBe(true)
  })
})

describe('reading a sheet with the server’s own Google account', () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } })
  const env = { GOOGLE_SA_EMAIL: 'reader@project.iam.gserviceaccount.com', GOOGLE_SA_PRIVATE_KEY: privateKey } as Env
  const LINK = 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/edit#gid=7'
  /** Google, standing in: a token, the tabs' names, and whatever cells are asked for. Returns the ranges asked. */
  const google = (tabs: { sheetId: number; title: string }[]) => {
    const asked: string[] = []
    vi.stubGlobal('fetch', async (url: string) => {
      if (url.includes('oauth2.googleapis.com')) return Response.json({ access_token: 't' })
      if (url.includes('fields=sheets.properties')) return Response.json({ sheets: tabs.map((properties) => ({ properties })) })
      const range = decodeURIComponent(/\/values\/([^?]+)/.exec(url)?.[1] ?? '')
      asked.push(range)
      return Response.json({ values: [['Name', 'Phone'], ['Asha', 9876543210]] })
    })
    return asked
  }
  afterEach(() => vi.unstubAllGlobals())

  it('reads columns A to Z of the member sheet, and a number as its digits', async () => {
    const asked = google([{ sheetId: 7, title: "Dec's list" }, { sheetId: 8, title: 'Other' }])
    expect(await readSheet(env, LINK)).toEqual([[['Name', 'Phone'], ['Asha', '9876543210']]])
    expect(asked).toEqual(["'Dec''s list'!A1:Z10000"])
  })

  it('reads the whole tab when asked: a column past Z and a row past 10,000 are there to be picked', async () => {
    const asked = google([{ sheetId: 7, title: "Dec's list" }, { sheetId: 8, title: 'Other' }])
    await readSheet(env, LINK, true)
    // The tab's name alone is all of it.
    expect(asked).toEqual(["'Dec''s list'"])
    // Google gave no tab names: 201 columns, the most a column picker may point at.
    const blind = google([])
    await readSheet(env, LINK, true)
    expect(blind).toEqual(['A1:GS20001'])
  })
})

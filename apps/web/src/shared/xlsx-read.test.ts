import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { readXlsxRows, rowsToTsv } from './xlsx-read'

describe('reading an Excel file in the browser', () => {
  it('reads shared, rich, inline and number cells, keeps gaps, skips empty rows', async () => {
    const file = new Blob([readFileSync(new URL('./xlsx-read.fixture.xlsx', import.meta.url))])
    const rows = await readXlsxRows(file)
    expect(rows).toEqual([
      ['Name', 'Mobile', 'Job roles'],
      ['Asha Rao', '9876543210', 'Candid Photographer'],
      ['Ravi & Co', '', 'Editor'],
    ])
    expect(rowsToTsv(rows).split('\n')[1]).toBe('Asha Rao\t9876543210\tCandid Photographer')
  })
  it('says plainly when a file is not an Excel file', async () => {
    await expect(readXlsxRows(new Blob(['name,phone\nAsha,98765']))).rejects.toThrow(/not an Excel/)
  })
})

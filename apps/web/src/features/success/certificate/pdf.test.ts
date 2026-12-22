import { describe, expect, it } from 'vitest'
import { pdfFromJpeg, pdfFromJpegs, pdfText } from './pdf'

const latin = (b: Uint8Array) => new TextDecoder('latin1').decode(b)

describe('the certificate PDF', () => {
  // Not a real picture: the writer never looks inside the JPEG.
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9])
  const pdf = pdfFromJpeg(jpeg, 2000, 1414, 'Certificate · Priya Nair')
  const text = latin(pdf)

  it('is a PDF with one A4 landscape page and the picture inside', () => {
    expect(text.startsWith('%PDF-1.4\n')).toBe(true)
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true)
    expect(text).toContain('/MediaBox [0 0 841.89 595.22]')
    expect(text).toContain('/Width 2000 /Height 1414')
    expect(text).toContain(`/Filter /DCTDecode /Length ${jpeg.length}`)
    const at = text.indexOf('stream\n', text.indexOf('/DCTDecode')) + 'stream\n'.length
    expect([...pdf.subarray(at, at + jpeg.length)]).toEqual([...jpeg])
  })

  it('points at every object where it really starts', () => {
    const xref = Number(/startxref\n(\d+)\n/.exec(text)![1])
    expect(text.slice(xref, xref + 4)).toBe('xref')
    const rows = [...text.slice(xref).matchAll(/(\d{10}) 00000 n /g)].map((m) => Number(m[1]))
    expect(rows).toHaveLength(6)
    rows.forEach((o, i) => expect(text.slice(o, o + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`))
  })

  it('writes a title any reader can show, Hindi names included', () => {
    expect(pdfText('Priya (Nair)')).toBe('(Priya \\(Nair\\))')
    expect(pdfText('प्रिया')).toBe('<FEFF092A094D0930093F092F093E>')
    expect(text).toContain('/Title <FEFF')
  })

  it('holds a page for each certificate when a whole batch is printed', () => {
    const many = pdfFromJpegs([{ jpeg, width: 2000, height: 1414 }, { jpeg, width: 2000, height: 1414 }, { jpeg, width: 2000, height: 1414 }], 'Batch 7')
    const t = latin(many)
    expect(t).toContain('/Kids [3 0 R 6 0 R 9 0 R] /Count 3')
    const xref = Number(/startxref\n(\d+)\n/.exec(t)![1])
    const rows = [...t.slice(xref).matchAll(/(\d{10}) 00000 n /g)].map((m) => Number(m[1]))
    expect(rows).toHaveLength(12)
    rows.forEach((o, i) => expect(t.slice(o, o + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`))
    expect(t).toContain('/Size 13 /Root 1 0 R /Info 12 0 R')
    expect(() => pdfFromJpegs([])).toThrow()
  })
})

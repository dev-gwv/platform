/**
 * A PDF holding one JPEG a page, written by hand: a certificate is a picture
 * already, and a PDF is what a print shop and a job portal ask for. No
 * library -- such a PDF is a few small objects and a table of where each one
 * starts. One page for a student's own certificate; a page each for "Download
 * all certificates".
 */

const enc = new TextEncoder()

/** A PDF text string: plain ASCII in brackets, anything else as UTF-16 in hex. */
export function pdfText(s: string): string {
  if (/^[\x20-\x7e]*$/.test(s)) return `(${s.replace(/([\\()])/g, '\\$1')})`
  let hex = 'FEFF'
  for (let i = 0; i < s.length; i++) hex += s.charCodeAt(i).toString(16).padStart(4, '0').toUpperCase()
  return `<${hex}>`
}

export interface PdfPage {
  jpeg: Uint8Array
  /** The picture's size in pixels. */
  width: number
  height: number
}

/**
 * Each page is A4 landscape wide (841.89 pt) and as tall as its picture's
 * shape asks, so nothing is ever stretched.
 */
export function pdfFromJpegs(pages: ReadonlyArray<PdfPage>, title = 'Certificate'): Uint8Array<ArrayBuffer> {
  if (!pages.length) throw new Error('A PDF needs at least one page.')
  const pageW = 841.89
  const parts: Uint8Array[] = []
  const offsets: number[] = []
  let at = 0
  const push = (b: Uint8Array | string) => {
    const bytes = typeof b === 'string' ? enc.encode(b) : b
    parts.push(bytes)
    at += bytes.length
  }
  const object = (n: number, body: () => void) => {
    offsets[n] = at
    push(`${n} 0 obj\n`)
    body()
    push('\nendobj\n')
  }
  // Objects: 1 catalog, 2 the page list, then page / picture / drawing for each page, then the title.
  const first = (i: number) => 3 + i * 3
  const info = first(pages.length)
  // The second line marks the file as binary for anything that sniffs it.
  push('%PDF-1.4\n')
  push(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]))
  object(1, () => push('<< /Type /Catalog /Pages 2 0 R >>'))
  object(2, () => push(`<< /Type /Pages /Kids [${pages.map((_, i) => `${first(i)} 0 R`).join(' ')}] /Count ${pages.length} >>`))
  pages.forEach((p, i) => {
    const n = first(i)
    const pageH = Math.round(((pageW * p.height) / p.width) * 100) / 100
    const draw = `q ${pageW} 0 0 ${pageH} 0 0 cm /Im0 Do Q`
    object(n, () => push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Resources << /XObject << /Im0 ${n + 1} 0 R >> >> /Contents ${n + 2} 0 R >>`))
    object(n + 1, () => {
      push(`<< /Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`)
      push(p.jpeg)
      push('\nendstream')
    })
    object(n + 2, () => push(`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`))
  })
  object(info, () => push(`<< /Title ${pdfText(title.slice(0, 200))} /Producer (Studio AutoPilot) >>`))
  const xref = at
  const count = info + 1
  push(`xref\n0 ${count}\n0000000000 65535 f \n${Array.from({ length: info }, (_, i) => `${String(offsets[i + 1]).padStart(10, '0')} 00000 n \n`).join('')}`)
  push(`trailer\n<< /Size ${count} /Root 1 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`)
  const out = new Uint8Array(at)
  let o = 0
  for (const p of parts) {
    out.set(p, o)
    o += p.length
  }
  return out
}

/** One picture, one page. */
export const pdfFromJpeg = (jpeg: Uint8Array, width: number, height: number, title = 'Certificate') =>
  pdfFromJpegs([{ jpeg, width, height }], title)

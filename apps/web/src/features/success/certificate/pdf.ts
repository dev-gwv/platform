/**
 * A one-page PDF holding one JPEG, written by hand: the certificate is a
 * picture already, and a PDF is what a print shop and a job portal ask for.
 * No library -- a PDF with a single image is six small objects and a table
 * of where each one starts.
 */

const enc = new TextEncoder()

/** A PDF text string: plain ASCII in brackets, anything else as UTF-16 in hex. */
export function pdfText(s: string): string {
  if (/^[\x20-\x7e]*$/.test(s)) return `(${s.replace(/([\\()])/g, '\\$1')})`
  let hex = 'FEFF'
  for (let i = 0; i < s.length; i++) hex += s.charCodeAt(i).toString(16).padStart(4, '0').toUpperCase()
  return `<${hex}>`
}

/**
 * The page is A4 landscape (841.89 × 595.28 pt) unless the picture has
 * another shape, in which case it keeps the width and takes the picture's
 * height, so nothing is ever stretched.
 */
export function pdfFromJpeg(jpeg: Uint8Array, widthPx: number, heightPx: number, title = 'Certificate'): Uint8Array<ArrayBuffer> {
  const pageW = 841.89
  const pageH = Math.round(((pageW * heightPx) / widthPx) * 100) / 100
  const draw = `q ${pageW} 0 0 ${pageH} 0 0 cm /Im0 Do Q`
  const head = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`,
  ]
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
  // The second line marks the file as binary for anything that sniffs it.
  push('%PDF-1.4\n')
  push(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]))
  head.forEach((h, i) => object(i + 1, () => push(h)))
  object(4, () => {
    push(`<< /Type /XObject /Subtype /Image /Width ${widthPx} /Height ${heightPx} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`)
    push(jpeg)
    push('\nendstream')
  })
  object(5, () => push(`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`))
  object(6, () => push(`<< /Title ${pdfText(title.slice(0, 200))} /Producer (Studio AutoPilot) >>`))
  const xref = at
  push(`xref\n0 7\n0000000000 65535 f \n${[1, 2, 3, 4, 5, 6].map((n) => `${String(offsets[n]).padStart(10, '0')} 00000 n \n`).join('')}`)
  push(`trailer\n<< /Size 7 /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xref}\n%%EOF\n`)
  const out = new Uint8Array(at)
  let o = 0
  for (const p of parts) {
    out.set(p, o)
    o += p.length
  }
  return out
}

/**
 * Read the first sheet of an .xlsx file into tab-separated text, in the
 * browser, with no library: an .xlsx is a zip of XML files. Only what a
 * spreadsheet of names and numbers needs -- shared strings, inline strings and
 * numbers -- so the team import (owner, 21 Dec: "import the contacts through a
 * Google Sheet or Excel Sheet file") can feed the same parser as a paste.
 */

interface ZipEntry {
  name: string
  method: number
  size: number
  offset: number
}

function entries(buf: DataView): ZipEntry[] {
  // The end-of-central-directory record is in the last 64 KB + 22 bytes.
  let eocd = -1
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 65_557); i--) {
    if (buf.getUint32(i, true) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new Error('This is not an Excel (.xlsx) file.')
  const count = buf.getUint16(eocd + 10, true)
  let p = buf.getUint32(eocd + 16, true)
  const out: ZipEntry[] = []
  const dec = new TextDecoder()
  for (let n = 0; n < count; n++) {
    if (buf.getUint32(p, true) !== 0x02014b50) break
    const method = buf.getUint16(p + 10, true)
    const size = buf.getUint32(p + 20, true)
    const nameLen = buf.getUint16(p + 28, true)
    const extraLen = buf.getUint16(p + 30, true)
    const commentLen = buf.getUint16(p + 32, true)
    const offset = buf.getUint32(p + 42, true)
    const name = dec.decode(new Uint8Array(buf.buffer, buf.byteOffset + p + 46, nameLen))
    out.push({ name, method, size, offset })
    p += 46 + nameLen + extraLen + commentLen
  }
  return out
}

async function readEntry(buf: DataView, e: ZipEntry): Promise<string> {
  const nameLen = buf.getUint16(e.offset + 26, true)
  const extraLen = buf.getUint16(e.offset + 28, true)
  const start = e.offset + 30 + nameLen + extraLen
  const data = new Uint8Array(buf.buffer, buf.byteOffset + start, e.size)
  if (e.method === 0) return new TextDecoder().decode(data)
  if (e.method !== 8) throw new Error('This Excel file is packed in a way we cannot read. Save it again as .xlsx or .csv.')
  const stream = new Blob([data.slice()]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
  return new Response(stream).text()
}

const unescape = (s: string) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCharCode(Number(d)))
    .replace(/&amp;/g, '&')

/** All the text in an element's <t> runs ("Asha" or rich text split in parts). */
const textOf = (xml: string) => unescape([...xml.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((m) => m[1]).join(''))

/** "C12" -> column index 2. */
function colIndex(ref: string): number {
  const letters = /^[A-Z]+/.exec(ref)?.[0] ?? 'A'
  let n = 0
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n - 1
}

/** The first sheet as rows of cell text. */
export async function readXlsxRows(file: Blob): Promise<string[][]> {
  const buf = new DataView(await file.arrayBuffer())
  const list = entries(buf)
  const find = (re: RegExp) => list.find((e) => re.test(e.name))
  const sheet = find(/^xl\/worksheets\/sheet1\.xml$/) ?? list.filter((e) => /^xl\/worksheets\/[^/]+\.xml$/.test(e.name)).sort((a, b) => a.name.localeCompare(b.name))[0]
  if (!sheet) throw new Error('No sheet found in this Excel file.')
  const sharedEntry = find(/^xl\/sharedStrings\.xml$/)
  const shared = sharedEntry ? [...(await readEntry(buf, sharedEntry)).matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1]!)) : []
  const xml = await readEntry(buf, sheet)
  const rows: string[][] = []
  for (const r of xml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
    const cells: string[] = []
    for (const c of r[1]!.matchAll(/<c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = c[1]!
      const inner = c[2] ?? ''
      const ref = /\br="([A-Z]+\d+)"/.exec(attrs)?.[1]
      const type = /\bt="([^"]+)"/.exec(attrs)?.[1]
      const v = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1]
      let text = ''
      if (type === 's' && v !== undefined) text = shared[Number(v)] ?? ''
      else if (type === 'inlineStr') text = textOf(inner)
      else if (v !== undefined) text = unescape(v)
      const at = ref ? colIndex(ref) : cells.length
      while (cells.length < at) cells.push('')
      cells[at] = text.trim()
    }
    if (cells.some((x) => x)) rows.push(cells)
  }
  return rows
}

/** Rows to the tab-separated text the paste parser reads. */
export const rowsToTsv = (rows: string[][]): string => rows.map((r) => r.map((c) => c.replace(/[\t\r\n]+/g, ' ')).join('\t')).join('\n')

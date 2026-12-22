/**
 * Write a real .xlsx in the browser with no library: an .xlsx is a zip of XML
 * files, stored uncompressed. Text goes in as inline strings, so a name that
 * starts with "=" is only ever text; dates are Excel dates and rupees are
 * numbers with Indian commas, so a sheet can be sorted and summed.
 * `xlsx-read.ts` is the other half.
 */
export type XlsxCell = string | number | null | undefined | { date: string | null } | { rupees: number }

export interface XlsxSheet {
  name: string
  /** Column widths, in characters. */
  widths: readonly number[]
  /** Bold, and frozen at the top when it is the first row. */
  header?: readonly string[]
  rows: readonly (readonly XlsxCell[])[]
  /** Row numbers (0-based, in `rows`) drawn bold: titles and totals. */
  bold?: readonly number[]
}

// Characters XML 1.0 cannot hold at all; one of them makes Excel refuse the file.
// eslint-disable-next-line no-control-regex
const BAD_XML = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g
const esc = (s: string) => s.replace(BAD_XML, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

function colName(i: number): string {
  let n = i + 1
  let s = ''
  while (n > 0) {
    s = String.fromCharCode(65 + ((n - 1) % 26)) + s
    n = Math.floor((n - 1) / 26)
  }
  return s
}

/** Excel's day number: days since 30 Dec 1899. */
export const excelDay = (iso: string): number => Math.round(Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) / 86_400_000) + 25_569

/**
 * Rupees with Indian commas. A format holds only two conditions and drops the
 * minus under them, so an amount below zero has formats of its own, by size,
 * with the minus written in: a loss must never read as a profit.
 */
const RUPEE_FORMATS = [
  '[>=10000000]##\\,##\\,##\\,##0.00;[>=100000]##\\,##\\,##0.00;##,##0.00',
  '0.00;\\-##,##0.00',
  '0.00;\\-##\\,##\\,##0.00',
  '0.00;\\-##\\,##\\,##\\,##0.00',
]
// Style numbers in styles.xml: plain, bold, date, then each rupee format plain and bold.
const PLAIN = 0
const BOLD = 1
const DATE = 2
function rupeeStyle(n: number, bold: boolean): number {
  const f = n >= 0 ? 0 : n > -100_000 ? 1 : n > -10_000_000 ? 2 : 3
  return 3 + f * 2 + (bold ? 1 : 0)
}

function cellXml(v: XlsxCell, ref: string, bold: boolean): string {
  if (v === null || v === undefined || v === '') return ''
  if (typeof v === 'number') return Number.isFinite(v) ? `<c r="${ref}" s="${bold ? BOLD : PLAIN}"><v>${v}</v></c>` : ''
  if (typeof v === 'string') return `<c r="${ref}" s="${bold ? BOLD : PLAIN}" t="inlineStr"><is><t xml:space="preserve">${esc(v.slice(0, 32_000))}</t></is></c>`
  if ('date' in v) return v.date ? `<c r="${ref}" s="${DATE}"><v>${excelDay(v.date)}</v></c>` : ''
  return `<c r="${ref}" s="${rupeeStyle(v.rupees, bold)}"><v>${v.rupees}</v></c>`
}

function sheetXml(s: XlsxSheet): string {
  const all: { cells: readonly XlsxCell[]; bold: boolean }[] = [
    ...(s.header ? [{ cells: s.header, bold: true }] : []),
    ...s.rows.map((cells, i) => ({ cells, bold: s.bold?.includes(i) ?? false })),
  ]
  const rows = all.map((r, i) => `<row r="${i + 1}">${r.cells.map((c, j) => cellXml(c, `${colName(j)}${i + 1}`, r.bold)).join('')}</row>`).join('')
  const pane = s.header ? '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' : ''
  const cols = s.widths.length ? `<cols>${s.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` : ''
  return `${XML}<worksheet xmlns="${MAIN}">${pane}${cols}<sheetData>${rows}</sheetData></worksheet>`
}

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const PKG = 'http://schemas.openxmlformats.org/package/2006'

const STYLES = `${XML}<styleSheet xmlns="${MAIN}"><numFmts count="${1 + RUPEE_FORMATS.length}"><numFmt numFmtId="164" formatCode="dd\\ mmm\\ yyyy"/>${RUPEE_FORMATS.map((f, i) => `<numFmt numFmtId="${165 + i}" formatCode="${esc(f)}"/>`).join('')}</numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${3 + RUPEE_FORMATS.length * 2}"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>${RUPEE_FORMATS.map((_, i) => [0, 1].map((font) => `<xf numFmtId="${165 + i}" fontId="${font}" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>`).join('')).join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`

let table: Uint32Array | null = null
function crc32(b: Uint8Array): number {
  if (!table) {
    table = new Uint32Array(256)
    for (let n = 0; n < 256; n++) {
      let c = n
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      table[n] = c >>> 0
    }
  }
  let c = 0xffffffff
  for (let i = 0; i < b.length; i++) c = table[(c ^ b[i]!) & 0xff]! ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/** A zip of stored (uncompressed) files. Names are plain ASCII. */
function zip(files: readonly { name: string; text: string }[]): Blob {
  const enc = new TextEncoder()
  const parts: BlobPart[] = []
  const central: Uint8Array<ArrayBuffer>[] = []
  let at = 0
  for (const f of files) {
    const name = enc.encode(f.name)
    const data = enc.encode(f.text)
    const crc = crc32(data)
    // The fields the local and the central header share, from "version needed" on. 0x21 = 1 Jan 1980.
    const common = (v: DataView, o: number) => {
      v.setUint16(o, 20, true)
      v.setUint16(o + 8, 0x21, true)
      v.setUint32(o + 10, crc, true)
      v.setUint32(o + 14, data.length, true)
      v.setUint32(o + 18, data.length, true)
      v.setUint16(o + 22, name.length, true)
    }
    const local = new Uint8Array(30 + name.length)
    const lv = new DataView(local.buffer)
    lv.setUint32(0, 0x04034b50, true)
    common(lv, 4)
    local.set(name, 30)
    const c = new Uint8Array(46 + name.length)
    const cv = new DataView(c.buffer)
    cv.setUint32(0, 0x02014b50, true)
    cv.setUint16(4, 20, true)
    common(cv, 6)
    cv.setUint32(42, at, true)
    c.set(name, 46)
    parts.push(local, data)
    central.push(c)
    at += local.length + data.length
  }
  const size = central.reduce((a, c) => a + c.length, 0)
  const end = new Uint8Array(22)
  const ev = new DataView(end.buffer)
  ev.setUint32(0, 0x06054b50, true)
  ev.setUint16(8, files.length, true)
  ev.setUint16(10, files.length, true)
  ev.setUint32(12, size, true)
  ev.setUint32(16, at, true)
  return new Blob([...parts, ...central, end], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
}

/** Excel refuses a sheet name over 31 characters or with : \ / ? * [ ]. */
const sheetName = (s: string) => esc(s.replace(/[:\\/?*[\]]/g, ' ').slice(0, 31))

export function xlsxBlob(sheets: readonly XlsxSheet[]): Blob {
  const n = sheets.map((_, i) => i + 1)
  return zip([
    {
      name: '[Content_Types].xml',
      text: `${XML}<Types xmlns="${PKG}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${n.map((i) => `<Override PartName="/xl/worksheets/sheet${i}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`,
    },
    { name: '_rels/.rels', text: `${XML}<Relationships xmlns="${PKG}/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
    {
      name: 'xl/workbook.xml',
      text: `${XML}<workbook xmlns="${MAIN}" xmlns:r="${REL}"><sheets>${sheets.map((s, i) => `<sheet name="${sheetName(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`,
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      text: `${XML}<Relationships xmlns="${PKG}/relationships">${n.map((i) => `<Relationship Id="rId${i}" Type="${REL}/worksheet" Target="worksheets/sheet${i}.xml"/>`).join('')}<Relationship Id="rId${n.length + 1}" Type="${REL}/styles" Target="styles.xml"/></Relationships>`,
    },
    { name: 'xl/styles.xml', text: STYLES },
    ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, text: sheetXml(s) })),
  ])
}

/** Hand the browser the file. */
export function downloadXlsx(filename: string, sheets: readonly XlsxSheet[]): void {
  const url = URL.createObjectURL(xlsxBlob(sheets))
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

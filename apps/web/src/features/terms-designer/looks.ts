import type { TermsDesignDoc } from '@ipc/contracts'

type Look = TermsDesignDoc['look']
/**
 * The six looks. The paper stays light in all of them, so the words read
 * easily and a PDF prints without a page of ink; the colour is in the top
 * band, the plan and the pictures. Headings carry a Devanagari face too.
 */
export interface TermsLook {
  key: Look
  name: string
  /** The band behind the logo and heading, and what is written on it. */
  band: string
  onBand: string
  accent: string
  soft: string
  paper: string
  ink: string
  heading: string
  centred: boolean
}
const SERIF_HI = "'Tiro Devanagari Hindi', serif"
export const LOOKS: readonly TermsLook[] = [
  { key: 'ivory', name: 'Ivory', band: 'linear-gradient(135deg,#F4EBDB,#E6D5B8)', onBand: '#4A3A22', accent: '#8A6A32', soft: '#F7F0E3', paper: '#FFFDF9', ink: '#33291B', heading: `'Playfair Display', ${SERIF_HI}`, centred: true },
  { key: 'maroon', name: 'Royal maroon', band: 'linear-gradient(135deg,#6B1426,#3F0A17)', onBand: '#F6E3B4', accent: '#8C1C33', soft: '#FBF1EC', paper: '#FFFDFB', ink: '#36161C', heading: `'Playfair Display', ${SERIF_HI}`, centred: true },
  { key: 'navy', name: 'Navy gold', band: 'linear-gradient(135deg,#14213D,#22345E)', onBand: '#F3D99B', accent: '#1F3566', soft: '#EFF2F9', paper: '#FFFFFF', ink: '#1A2238', heading: `'Playfair Display', ${SERIF_HI}`, centred: false },
  { key: 'sage', name: 'Sage', band: 'linear-gradient(135deg,#DDE7DA,#B9CDB6)', onBand: '#24402E', accent: '#3E6B4C', soft: '#EFF5ED', paper: '#FDFEFC', ink: '#22312A', heading: `'Cormorant Garamond', ${SERIF_HI}`, centred: true },
  { key: 'blush', name: 'Blush rose', band: 'linear-gradient(135deg,#FBE4E6,#F0BFC8)', onBand: '#6B2338', accent: '#A8405C', soft: '#FDF1F3', paper: '#FFFDFD', ink: '#41232B', heading: `'Cormorant Garamond', ${SERIF_HI}`, centred: true },
  { key: 'mono', name: 'Modern', band: '#111827', onBand: '#FFFFFF', accent: '#111827', soft: '#F3F4F6', paper: '#FFFFFF', ink: '#1F2937', heading: "'Montserrat', 'Mukta', sans-serif", centred: false },
]

type Rgb = [number, number, number]
const rgb = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb
const hex = (c: Rgb) => `#${c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`
const mix = (a: Rgb, b: Rgb, t: number): Rgb => a.map((v, i) => v + (b[i]! - v) * t) as Rgb
const light = (c: Rgb) => {
  const [r, g, b] = c.map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as Rgb
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
/** How well white reads on a colour (4.5 and up is comfortable). */
export const onWhite = (colour: string) => 1.05 / (light(rgb(colour)) + 0.05)

/** The studio's own colour, darkened until white words read on it. */
export function readable(colour: string): string {
  let c = rgb(colour)
  for (let i = 0; i < 30 && onWhite(hex(c)) < 5; i++) c = mix(c, [0, 0, 0], 0.08)
  return hex(c)
}

/** The look a document wears: its chosen one, in the studio's own colour when it has picked that. */
export function lookFor(doc: Pick<TermsDesignDoc, 'look' | 'colour'>): TermsLook {
  const base = LOOKS.find((l) => l.key === doc.look) ?? LOOKS[0]!
  if (!doc.colour) return base
  const main = readable(doc.colour)
  return {
    ...base,
    band: `linear-gradient(135deg,${main},${hex(mix(rgb(main), [0, 0, 0], 0.35))})`,
    onBand: '#FFFFFF',
    accent: main,
    soft: hex(mix(rgb(main), [255, 255, 255], 0.92)),
    paper: '#FFFFFF',
    ink: '#1F2937',
  }
}

/** The strongest real colour in a picture's pixels; null for a black, white or grey logo. */
export function strongest(px: ArrayLike<number>): string | null {
  const seen = new Map<number, { n: number; sum: Rgb }>()
  for (let i = 0; i + 3 < px.length; i += 4) {
    const c: Rgb = [px[i]!, px[i + 1]!, px[i + 2]!]
    const max = Math.max(...c)
    const min = Math.min(...c)
    if (px[i + 3]! < 128 || max < 40 || (max - min) / max < 0.25) continue
    const key = (c[0] >> 5) * 64 + (c[1] >> 5) * 8 + (c[2] >> 5)
    const b = seen.get(key) ?? { n: 0, sum: [0, 0, 0] as Rgb }
    b.n += (max - min) / max
    b.sum = b.sum.map((v, j) => v + c[j]! * ((max - min) / max)) as Rgb
    seen.set(key, b)
  }
  const top = [...seen.values()].sort((a, b) => b.n - a.n)[0]
  return top && top.n >= 8 ? hex(top.sum.map((v) => v / top.n) as Rgb) : null
}

/** The logo's own colour, or null when it has none or cannot be read. */
export async function logoColour(url: string): Promise<string | null> {
  try {
    const picture = await createImageBitmap(await (await fetch(url)).blob())
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 64
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return null
    ctx.drawImage(picture, 0, 0, 64, 64)
    return strongest(ctx.getImageData(0, 0, 64, 64).data)
  } catch {
    return null
  }
}

const HREF =
  'https://fonts.googleapis.com/css2?family=Playfair+Display:wght@400;600;700&family=Cormorant+Garamond:wght@600;700' +
  '&family=Montserrat:wght@600;700&family=Mukta:wght@400;600;700&family=Tiro+Devanagari+Hindi&display=swap'
export function loadTermsFonts() {
  if (typeof document === 'undefined' || document.getElementById('terms-fonts')) return
  const link = document.createElement('link')
  link.id = 'terms-fonts'
  link.rel = 'stylesheet'
  link.href = HREF
  document.head.appendChild(link)
}

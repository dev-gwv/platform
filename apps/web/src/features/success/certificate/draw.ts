import qrcode from 'qrcode-generator'
import type { StCertificateDesign } from '@ipc/contracts'

/**
 * The graduation certificate (owner, 22 Dec: "they will be given certificates
 * ... they can download"). Drawn on a canvas, as the referral card and the QR
 * print card are, so it needs no library, looks the same on every phone and
 * comes out as a picture (PNG) or, through `pdf.ts`, a one-page PDF.
 *
 * A4 landscape, 2000 × 1414: sharp in print at about 170 dpi and small
 * enough for a cheap phone to draw. The studio's own words and looks come in
 * `StCertificateDesign`; nothing here knows about the network.
 */
export const CERT_W = 2000
export const CERT_H = 1414

export interface CertificateData {
  /** The graduate, as it should be printed. */
  name: string
  program: string
  batch: string
  /** Who gives it: the studio's or academy's name, drawn when there is no logo. */
  studio: string
  /** YYYY-MM-DD, the day they graduated. */
  issued_on: string
  /** "IPC-0042": printed small, and what a verifier types. */
  number: string
  /** Where anyone can check it is real; drawn as a QR when the design shows one. */
  verify_url: string | null
}

export interface CertificateImages {
  logo?: HTMLImageElement | null
  signature?: HTMLImageElement | null
}

/** The three looks. Each names its ground, inks and default accent. */
export const CERT_LOOKS = {
  classic: { label: 'Classic', ground: '#fbf7ee', ink: '#1f2937', soft: '#6b7280', accent: '#b8892b' },
  modern: { label: 'Modern', ground: '#ffffff', ink: '#111827', soft: '#6b7280', accent: '#2563eb' },
  royal: { label: 'Royal', ground: '#0f1b33', ink: '#f8f1e0', soft: '#c9c2b0', accent: '#d4af6a' },
} as const
export type CertLook = keyof typeof CERT_LOOKS

/** Accents a studio can pick without typing a colour. */
export const CERT_ACCENTS = ['#b8892b', '#d4af6a', '#1b2a4a', '#2563eb', '#0f766e', '#7c3aed', '#be123c', '#15803d'] as const

const SERIF = "'Playfair Display', Georgia, 'Times New Roman', serif"
const TEXT = "'Cormorant Garamond', Georgia, 'Times New Roman', serif"
const SCRIPT = "'Great Vibes', 'Allura', cursive"

/** The faces a certificate is drawn with, for `document.fonts.load` before drawing. */
export const CERT_FONTS = [
  `700 80px ${SERIF}`,
  `600 40px ${SERIF}`,
  `400 40px ${TEXT}`,
  `italic 400 40px ${TEXT}`,
  `600 40px ${TEXT}`,
  `400 120px ${SCRIPT}`,
]

/** "22 December 2026" from an ISO date. */
export function certDate(iso: string): string {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`)
  return Number.isNaN(d.getTime())
    ? ''
    : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
}

/** The body line with the studio's own words filled in: {name} {program} {batch} {date} {studio}. */
export function certBody(template: string, d: CertificateData): string {
  const words: Record<string, string> = {
    name: d.name,
    program: d.program,
    batch: d.batch,
    date: certDate(d.issued_on),
    studio: d.studio,
  }
  return template.replace(/\{(name|program|batch|date|studio)\}/g, (_, k: string) => words[k] ?? '').replace(/\s+/g, ' ').trim()
}

/** Splits text into lines that fit the width, at most `max` (the last one cut with "…"). */
export function wrapLines(measure: (s: string) => number, text: string, width: number, max: number): string[] {
  const out: string[] = []
  let line = ''
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word
    if (measure(next) > width && line) {
      out.push(line)
      line = word
    } else line = next
  }
  if (line) out.push(line)
  if (out.length <= max) return out
  const kept = out.slice(0, max)
  let last = kept[max - 1]!
  while (last.length > 1 && measure(`${last}…`) > width) last = last.slice(0, -1)
  kept[max - 1] = `${last.trimEnd()}…`
  return kept
}

/** A hex colour moved toward white (amount > 0) or black (amount < 0). */
export function shade(hex: string, amount: number): string {
  const n = parseInt(hex.slice(1), 16)
  const mix = (c: number) => Math.round(amount >= 0 ? c + (255 - c) * amount : c * (1 + amount))
  const r = mix((n >> 16) & 255)
  const g = mix((n >> 8) & 255)
  const b = mix(n & 255)
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`
}

const alpha = (hex: string, a: number) => `${hex}${Math.round(a * 255).toString(16).padStart(2, '0')}`

type Ctx = CanvasRenderingContext2D

/** Capitals with air between them, centred on x (canvas letter-spacing is not on every phone yet). */
function spaced(ctx: Ctx, text: string, x: number, y: number, gap: number, align: 'center' | 'left' = 'center') {
  const chars = [...text]
  const widths = chars.map((c) => ctx.measureText(c).width)
  const total = widths.reduce((a, w) => a + w, 0) + gap * Math.max(0, chars.length - 1)
  const prev = ctx.textAlign
  ctx.textAlign = 'left'
  let at = align === 'center' ? x - total / 2 : x
  chars.forEach((c, i) => {
    ctx.fillText(c, at, y)
    at += widths[i]! + gap
  })
  ctx.textAlign = prev
  return total
}

/**
 * The script face holds Latin letters only: a name in another script (or with
 * a letter it lacks) is drawn in the serif style, where the phone's own
 * letters sit well, whatever the design asks.
 */
// eslint-disable-next-line no-control-regex
export const scriptFits = (name: string): boolean => /^[\u0000-\u00ff\u2018\u2019]*$/.test(name)

/** The largest size (px) at which the text fits the width, between the two. */
function fit(ctx: Ctx, text: string, font: (px: number) => string, width: number, from: number, least: number, gap = 0): number {
  let px = from
  const air = gap * Math.max(0, [...text].length - 1)
  for (; px > least; px -= 2) {
    ctx.font = font(px)
    if (ctx.measureText(text).width + air <= width) break
  }
  ctx.font = font(px)
  return px
}

function diamond(ctx: Ctx, x: number, y: number, r: number) {
  ctx.beginPath()
  ctx.moveTo(x, y - r)
  ctx.lineTo(x + r, y)
  ctx.lineTo(x, y + r)
  ctx.lineTo(x - r, y)
  ctx.closePath()
  ctx.fill()
}

/** A thin rule with a diamond in the middle. */
function ornament(ctx: Ctx, cx: number, y: number, half: number, colour: string) {
  ctx.strokeStyle = colour
  ctx.fillStyle = colour
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(cx - half, y)
  ctx.lineTo(cx - 26, y)
  ctx.moveTo(cx + 26, y)
  ctx.lineTo(cx + half, y)
  ctx.stroke()
  diamond(ctx, cx, y, 10)
  diamond(ctx, cx - half - 2, y, 4)
  diamond(ctx, cx + half + 2, y, 4)
}

/** A corner piece: two short strokes and a diamond, turned to face the middle. */
function corner(ctx: Ctx, x: number, y: number, sx: 1 | -1, sy: 1 | -1, colour: string) {
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(sx, sy)
  ctx.strokeStyle = colour
  ctx.fillStyle = colour
  ctx.lineWidth = 3
  ctx.beginPath()
  ctx.moveTo(0, 150)
  ctx.lineTo(0, 0)
  ctx.lineTo(150, 0)
  ctx.stroke()
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(22, 110)
  ctx.lineTo(22, 22)
  ctx.lineTo(110, 22)
  ctx.stroke()
  diamond(ctx, 22, 22, 9)
  ctx.beginPath()
  ctx.arc(22, 132, 4, 0, Math.PI * 2)
  ctx.arc(132, 22, 4, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()
}

/** The seal: a scalloped medal with two ribbon tails, a star and the year. */
function seal(ctx: Ctx, cx: number, cy: number, r: number, accent: string, year: string, word: string) {
  const dark = shade(accent, -0.28)
  const light = shade(accent, 0.45)
  // Ribbon tails, behind the medal.
  for (const side of [-1, 1] as const) {
    ctx.fillStyle = side < 0 ? dark : shade(accent, -0.15)
    ctx.beginPath()
    ctx.moveTo(cx + side * r * 0.18, cy + r * 0.5)
    ctx.lineTo(cx + side * r * 0.78, cy + r * 1.75)
    ctx.lineTo(cx + side * r * 0.42, cy + r * 1.52)
    ctx.lineTo(cx + side * r * 0.12, cy + r * 1.86)
    ctx.lineTo(cx - side * r * 0.2, cy + r * 0.6)
    ctx.closePath()
    ctx.fill()
  }
  // Scalloped edge.
  const scallops = 28
  ctx.fillStyle = accent
  ctx.beginPath()
  for (let i = 0; i <= scallops * 2; i++) {
    const a = (i / (scallops * 2)) * Math.PI * 2
    const rr = i % 2 === 0 ? r : r * 0.93
    const x = cx + Math.cos(a) * rr
    const y = cy + Math.sin(a) * rr
    if (i === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  }
  ctx.closePath()
  ctx.fill()
  const g = ctx.createRadialGradient(cx - r * 0.3, cy - r * 0.35, r * 0.1, cx, cy, r * 0.86)
  g.addColorStop(0, light)
  g.addColorStop(0.55, accent)
  g.addColorStop(1, dark)
  ctx.fillStyle = g
  ctx.beginPath()
  ctx.arc(cx, cy, r * 0.84, 0, Math.PI * 2)
  ctx.fill()
  ctx.strokeStyle = alpha('#ffffff', 0.75)
  ctx.lineWidth = 2.5
  ctx.beginPath()
  ctx.arc(cx, cy, r * 0.72, 0, Math.PI * 2)
  ctx.stroke()
  // Star.
  ctx.fillStyle = '#ffffff'
  ctx.beginPath()
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5
    const rr = i % 2 === 0 ? r * 0.26 : r * 0.11
    const x = cx + Math.cos(a) * rr
    const y = cy - r * 0.2 + Math.sin(a) * rr
    if (i === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  }
  ctx.closePath()
  ctx.fill()
  ctx.textAlign = 'center'
  ctx.font = `700 ${Math.round(r * 0.2)}px ${SERIF}`
  spaced(ctx, word.toUpperCase().slice(0, 12), cx, cy + r * 0.3, r * 0.035)
  ctx.font = `600 ${Math.round(r * 0.17)}px ${SERIF}`
  spaced(ctx, year, cx, cy + r * 0.54, r * 0.04)
}

function drawQr(ctx: Ctx, text: string, x: number, y: number, size: number, dark: string, light: string) {
  const qr = qrcode(0, 'M')
  qr.addData(text)
  qr.make()
  const n = qr.getModuleCount()
  const cell = size / (n + 2)
  ctx.fillStyle = light
  ctx.fillRect(x, y, size, size)
  ctx.fillStyle = dark
  for (let r = 0; r < n; r++)
    for (let c = 0; c < n; c++) if (qr.isDark(r, c)) ctx.fillRect(x + (c + 1) * cell, y + (r + 1) * cell, cell + 0.5, cell + 0.5)
}

/** The QR with "Scan to verify" under it. */
function verifyQr(ctx: Ctx, url: string, x: number, y: number, size: number, soft: string) {
  drawQr(ctx, url, x, y, size, '#111827', '#ffffff')
  ctx.fillStyle = soft
  ctx.textAlign = 'center'
  ctx.font = `600 17px ${SERIF}`
  spaced(ctx, 'SCAN TO VERIFY', x + size / 2, y + size + 30, 3)
}

/** A picture (or a canvas made from one) drawn to fit a box, keeping its shape, anchored by `align`. */
function drawFit(ctx: Ctx, img: HTMLImageElement | HTMLCanvasElement, x: number, y: number, w: number, h: number, align: 'center' | 'left' = 'center') {
  const [iw, ih] = img instanceof HTMLImageElement ? [img.naturalWidth, img.naturalHeight] : [img.width, img.height]
  const ratio = iw / ih
  const dw = Math.min(w, h * ratio)
  const dh = dw / ratio
  ctx.drawImage(img, align === 'center' ? x + (w - dw) / 2 : x, y + (h - dh) / 2, dw, dh)
}

const inked = new WeakMap<HTMLImageElement, Map<string, HTMLCanvasElement>>()

/**
 * A signature as ink alone, in the look's own ink. A photographed signature
 * comes with its sheet of paper, and a dark pen cannot be read on the Royal
 * look's navy: here the paper goes and every stroke takes the ink's colour.
 * A picture that is already see-through (a scanned PNG) keeps its own shape
 * and is only recoloured. Made once for a picture and a colour.
 */
export function signatureInk(img: HTMLImageElement, colour: string): HTMLImageElement | HTMLCanvasElement {
  const made = inked.get(img)?.get(colour)
  if (made) return made
  try {
    const c = document.createElement('canvas')
    c.width = img.naturalWidth
    c.height = img.naturalHeight
    const x = c.getContext('2d', { willReadFrequently: true })
    if (!x) return img
    x.drawImage(img, 0, 0)
    const d = x.getImageData(0, 0, c.width, c.height)
    const px = d.data
    const n = parseInt(colour.slice(1), 16)
    let clear = 0
    for (let i = 3; i < px.length; i += 4) if (px[i]! < 128) clear++
    // More than a twentieth see-through: the picture already says where the ink is.
    const cutOut = clear > px.length / 4 / 20
    for (let i = 0; i < px.length; i += 4) {
      if (!cutOut) {
        const light = (0.299 * px[i]! + 0.587 * px[i + 1]! + 0.114 * px[i + 2]!) / 255
        // Paper (light) goes, the pen (dark) stays, and a soft pencil keeps its weight in between.
        px[i + 3] = Math.round(px[i + 3]! * Math.min(1, Math.max(0, (0.8 - light) / 0.45)))
      }
      px[i] = (n >> 16) & 255
      px[i + 1] = (n >> 8) & 255
      px[i + 2] = n & 255
    }
    x.putImageData(d, 0, 0)
    inked.set(img, (inked.get(img) ?? new Map<string, HTMLCanvasElement>()).set(colour, c))
    return c
  } catch {
    // A browser that will not read the pixels back: the picture as it is.
    return img
  }
}

const ready = (img?: HTMLImageElement | null): img is HTMLImageElement => !!img && img.naturalWidth > 0

interface Palette {
  ground: string
  ink: string
  soft: string
  accent: string
}

/** Date on the left, the seal in the middle, who signs on the right. */
function footRow(ctx: Ctx, d: CertificateData, s: StCertificateDesign, p: Palette, images: CertificateImages, y: number, left: number, right: number, sealAt: number | null) {
  const lineW = 420
  const year = d.issued_on.slice(0, 4)
  // The date.
  ctx.textAlign = 'center'
  ctx.fillStyle = p.ink
  ctx.font = `600 38px ${TEXT}`
  ctx.fillText(certDate(d.issued_on), left + lineW / 2, y - 18)
  ctx.strokeStyle = alpha(p.accent, 0.9)
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(left, y)
  ctx.lineTo(left + lineW, y)
  ctx.stroke()
  ctx.fillStyle = p.soft
  ctx.font = `600 22px ${SERIF}`
  spaced(ctx, 'DATE', left + lineW / 2, y + 40, 6)

  // Who signs: their signature picture, else their name in the script.
  const sx = right - lineW
  if (ready(images.signature)) drawFit(ctx, signatureInk(images.signature, p.ink), sx + 40, y - 150, lineW - 80, 140)
  else if (s.signer_name.trim()) {
    ctx.fillStyle = p.ink
    fit(ctx, s.signer_name, (px) => `400 ${px}px ${SCRIPT}`, lineW - 30, 78, 40)
    ctx.textAlign = 'center'
    ctx.fillText(s.signer_name, sx + lineW / 2, y - 22)
  }
  ctx.strokeStyle = alpha(p.accent, 0.9)
  ctx.beginPath()
  ctx.moveTo(sx, y)
  ctx.lineTo(right, y)
  ctx.stroke()
  ctx.textAlign = 'center'
  if (s.signer_name.trim()) {
    ctx.fillStyle = p.ink
    fit(ctx, s.signer_name, (px) => `600 ${px}px ${TEXT}`, lineW, 34, 22)
    ctx.fillText(s.signer_name, sx + lineW / 2, y + 42)
  }
  if (s.signer_title.trim()) {
    ctx.fillStyle = p.soft
    fit(ctx, s.signer_title, (px) => `400 ${px}px ${TEXT}`, lineW, 28, 18)
    ctx.fillText(s.signer_title, sx + lineW / 2, y + (s.signer_name.trim() ? 78 : 42))
  }

  if (sealAt !== null && s.show_seal) seal(ctx, sealAt, y - 72, 94, p.accent, year, s.seal_word || 'Graduate')
}

/** The number and where to check it, small. */
function proof(ctx: Ctx, d: CertificateData, p: Palette, x: number, y: number, align: 'center' | 'left') {
  ctx.textAlign = align
  ctx.fillStyle = p.soft
  ctx.font = `400 24px ${TEXT}`
  const where = d.verify_url ? d.verify_url.replace(/^https?:\/\//, '') : null
  ctx.fillText([`Certificate no. ${d.number}`, where ? `Verify at ${where}` : null].filter(Boolean).join('   ·   '), x, y)
}

function classicOrRoyal(ctx: Ctx, d: CertificateData, s: StCertificateDesign, p: Palette, images: CertificateImages, royal: boolean) {
  const W = CERT_W
  const H = CERT_H
  const cx = W / 2
  ctx.fillStyle = p.ground
  ctx.fillRect(0, 0, W, H)
  // A soft light in the middle so the page is not flat.
  const glow = ctx.createRadialGradient(cx, H * 0.45, 80, cx, H * 0.45, W * 0.62)
  glow.addColorStop(0, royal ? alpha('#2a3f6b', 0.55) : alpha('#ffffff', 0.9))
  glow.addColorStop(1, alpha(p.ground, 0))
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, W, H)
  // A faint ring behind the words, like a watermark.
  ctx.strokeStyle = alpha(p.accent, royal ? 0.1 : 0.12)
  for (const [r, w] of [[430, 2], [450, 10], [474, 2]] as const) {
    ctx.lineWidth = w
    ctx.beginPath()
    ctx.arc(cx, H * 0.47, r, 0, Math.PI * 2)
    ctx.stroke()
  }

  // The frame.
  ctx.strokeStyle = p.accent
  ctx.lineWidth = 10
  ctx.strokeRect(46, 46, W - 92, H - 92)
  ctx.lineWidth = 2
  ctx.strokeRect(66, 66, W - 132, H - 132)
  corner(ctx, 88, 88, 1, 1, p.accent)
  corner(ctx, W - 88, 88, -1, 1, p.accent)
  corner(ctx, 88, H - 88, 1, -1, p.accent)
  corner(ctx, W - 88, H - 88, -1, -1, p.accent)

  // Who gives it.
  ctx.textAlign = 'center'
  ctx.textBaseline = 'alphabetic'
  if (ready(images.logo)) drawFit(ctx, images.logo, cx - 260, 128, 520, 120)
  else {
    ctx.fillStyle = p.ink
    ctx.font = `600 34px ${SERIF}`
    spaced(ctx, d.studio.toUpperCase().slice(0, 44), cx, 206, 9)
  }

  // The title.
  ctx.fillStyle = p.accent
  const title = s.title.trim() || 'Certificate of Completion'
  fit(ctx, title.toUpperCase(), (px) => `700 ${px}px ${SERIF}`, 1480, 92, 44, 5)
  spaced(ctx, title.toUpperCase(), cx, 366, 5)
  ornament(ctx, cx, 418, 230, p.accent)

  ctx.fillStyle = p.soft
  ctx.font = `italic 400 44px ${TEXT}`
  ctx.fillText(s.intro.trim() || 'This is to certify that', cx, 512)

  // The graduate.
  ctx.fillStyle = p.ink
  const script = s.name_font === 'script' && scriptFits(d.name)
  fit(ctx, d.name, (px) => (script ? `400 ${px}px ${SCRIPT}` : `700 ${px}px ${SERIF}`), 1400, script ? 168 : 112, 60)
  ctx.fillText(d.name, cx, script ? 690 : 672)
  ctx.strokeStyle = alpha(p.accent, 0.75)
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(cx - 520, 742)
  ctx.lineTo(cx + 520, 742)
  ctx.stroke()

  // Why.
  ctx.fillStyle = p.ink
  ctx.font = `400 42px ${TEXT}`
  const lines = wrapLines((t) => ctx.measureText(t).width, certBody(s.body, d), 1320, 4)
  lines.forEach((l, i) => ctx.fillText(l, cx, 826 + i * 58))

  footRow(ctx, d, s, p, images, 1150, 330, W - 330, cx)
  proof(ctx, d, p, cx, H - 100, 'center')
  // Always dark on white, whatever the look, so every phone reads it.
  if (s.show_qr && d.verify_url) verifyQr(ctx, d.verify_url, 150, 1020, 124, p.soft)
}

function modern(ctx: Ctx, d: CertificateData, s: StCertificateDesign, p: Palette, images: CertificateImages) {
  const W = CERT_W
  const H = CERT_H
  ctx.fillStyle = p.ground
  ctx.fillRect(0, 0, W, H)
  // A band of the accent down the left, and two quiet circles top right.
  const band = ctx.createLinearGradient(0, 0, 0, H)
  band.addColorStop(0, p.accent)
  band.addColorStop(1, shade(p.accent, -0.35))
  ctx.fillStyle = band
  ctx.fillRect(0, 0, 150, H)
  ctx.fillStyle = alpha('#ffffff', 0.28)
  ctx.fillRect(150, 0, 14, H)
  ctx.fillStyle = alpha(p.accent, 0.07)
  ctx.beginPath()
  ctx.arc(W - 120, 80, 420, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = alpha(p.accent, 0.09)
  ctx.beginPath()
  ctx.arc(W - 40, 60, 250, 0, Math.PI * 2)
  ctx.fill()
  ctx.strokeStyle = alpha(p.accent, 0.35)
  ctx.lineWidth = 2
  ctx.strokeRect(206, 60, W - 266, H - 120)

  const left = 290
  ctx.textBaseline = 'alphabetic'
  ctx.textAlign = 'left'
  if (ready(images.logo)) drawFit(ctx, images.logo, left, 132, 460, 110, 'left')
  else {
    ctx.fillStyle = p.ink
    ctx.font = `700 34px ${SERIF}`
    spaced(ctx, d.studio.toUpperCase().slice(0, 44), left, 206, 8, 'left')
  }

  ctx.fillStyle = p.accent
  const title = (s.title.trim() || 'Certificate of Completion').toUpperCase()
  fit(ctx, title, (px) => `700 ${px}px ${SERIF}`, 1180, 76, 40, 4)
  spaced(ctx, title, left, 380, 4, 'left')
  ctx.fillRect(left, 414, 150, 8)

  ctx.fillStyle = p.soft
  ctx.font = `italic 400 44px ${TEXT}`
  ctx.fillText(s.intro.trim() || 'This is to certify that', left, 520)

  ctx.fillStyle = p.ink
  const script = s.name_font === 'script' && scriptFits(d.name)
  fit(ctx, d.name, (px) => (script ? `400 ${px}px ${SCRIPT}` : `700 ${px}px ${SERIF}`), 1380, script ? 170 : 124, 60)
  ctx.fillText(d.name, left - (script ? 6 : 0), script ? 690 : 672)

  ctx.fillStyle = p.ink
  ctx.font = `400 42px ${TEXT}`
  const lines = wrapLines((t) => ctx.measureText(t).width, certBody(s.body, d), 1280, 4)
  lines.forEach((l, i) => ctx.fillText(l, left, 836 + i * 58))

  footRow(ctx, d, s, p, images, 1170, left, W - 170, null)
  if (s.show_seal) seal(ctx, W - 330, 330, 118, p.accent, d.issued_on.slice(0, 4), s.seal_word || 'Graduate')
  proof(ctx, d, p, left, H - 104, 'left')
  if (s.show_qr && d.verify_url) verifyQr(ctx, d.verify_url, 960, 1036, 130, p.soft)
}

/**
 * Draws the certificate on a CERT_W × CERT_H context. The caller loads the
 * fonts (`CERT_FONTS`) and the two pictures first; a picture that is missing
 * or failed to load is simply not drawn.
 */
export function drawCertificate(ctx: Ctx, d: CertificateData, s: StCertificateDesign, images: CertificateImages = {}) {
  const look = CERT_LOOKS[s.look] ?? CERT_LOOKS.classic
  const accent = /^#[0-9a-f]{6}$/i.test(s.accent ?? '') ? s.accent! : look.accent
  const p: Palette = { ground: look.ground, ink: look.ink, soft: look.soft, accent }
  ctx.save()
  ctx.clearRect(0, 0, CERT_W, CERT_H)
  if (s.look === 'modern') modern(ctx, d, s, p, images)
  else classicOrRoyal(ctx, d, s, p, images, s.look === 'royal')
  ctx.restore()
}

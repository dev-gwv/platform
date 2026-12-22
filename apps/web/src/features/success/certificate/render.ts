import type { StCertificateDoc } from '@ipc/contracts'
import { CERT_H, CERT_W, drawCertificate, type CertificateData, type CertificateImages } from './draw'
import { pdfFromJpegs } from './pdf'

/**
 * From a certificate (`StCertificateDoc`) to something a person can keep: a
 * picture, a PDF, a share. The admin's preview, the student's page and the
 * public check page all draw through here, so they can never differ.
 */

/** The India day of an instant, YYYY-MM-DD: the date printed on the certificate. */
export const indiaDay = (iso: string): string => new Date(new Date(iso).getTime() + 330 * 60_000).toISOString().slice(0, 10)

export function certData(doc: StCertificateDoc): CertificateData {
  return {
    name: doc.certificate.name,
    program: doc.program_name,
    batch: doc.batch_name,
    studio: doc.studio,
    issued_on: indiaDay(doc.certificate.issued_at),
    number: doc.certificate.number,
    verify_url: doc.verify_url || null,
  }
}

/** "certificate-priya-nair": safe as a file name on every phone; a name in another script keeps the number. */
export function certFileName(doc: StCertificateDoc): string {
  const name = doc.certificate.name
    .normalize('NFKD')
    .replace(/[^\w\s-]+/g, '')
    .trim()
    .replace(/[\s_]+/g, '-')
    .toLowerCase()
    .slice(0, 40)
  return `certificate-${name || doc.certificate.number.toLowerCase()}`
}

/**
 * The certificate's own faces, kept with the app (public/fonts/certificate,
 * open licence). They are loaded here and nowhere else, and a load that fails
 * is an error: a certificate is saved, printed and shared for years, so a
 * file is never made in a fallback face on a bad connection.
 */
const FACES: { family: string; file: string; weight: string; style: 'normal' | 'italic' }[] = [
  { family: 'Great Vibes', file: 'great-vibes-400.woff2', weight: '400', style: 'normal' },
  { family: 'Cormorant Garamond', file: 'cormorant-garamond-400.woff2', weight: '400 600', style: 'normal' },
  { family: 'Cormorant Garamond', file: 'cormorant-garamond-400-italic.woff2', weight: '400', style: 'italic' },
  { family: 'Playfair Display', file: 'playfair-display-600.woff2', weight: '600 700', style: 'normal' },
]
let faces: Promise<void> | null = null

/** Resolves once every face is in; rejects when one cannot be fetched within 20 s (and may be tried again). */
export function certFontsReady(): Promise<void> {
  faces ??= Promise.all(
    FACES.map(async (f) => {
      const face = new FontFace(f.family, `url(/fonts/certificate/${f.file}) format('woff2')`, { weight: f.weight, style: f.style })
      await Promise.race([
        face.load(),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('The fonts took too long.')), 20_000)),
      ])
      document.fonts.add(face)
    }),
  ).then(
    () => undefined,
    (e: unknown) => {
      faces = null
      throw e
    },
  )
  return faces
}

/** A picture kept inside the design (a data: address), ready to draw; null when there is none or it will not load. */
export function loadPicture(src: string | null | undefined): Promise<HTMLImageElement | null> {
  if (!src) return Promise.resolve(null)
  return new Promise((resolve) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => resolve(null)
    img.src = src
    setTimeout(() => resolve(null), 6000)
  })
}

export async function certImages(doc: StCertificateDoc): Promise<CertificateImages> {
  const [logo, signature] = await Promise.all([loadPicture(doc.design.logo), loadPicture(doc.design.signature)])
  return { logo, signature }
}

/** The certificate on a canvas of its own, fonts and pictures waited for. */
export async function renderCertificate(doc: StCertificateDoc): Promise<HTMLCanvasElement> {
  const canvas = document.createElement('canvas')
  canvas.width = CERT_W
  canvas.height = CERT_H
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('This browser cannot draw the certificate.')
  // Throws when the faces cannot be loaded: the caller says "Try again" rather than hand over a wrong-looking file.
  const [images] = await Promise.all([certImages(doc), certFontsReady()])
  drawCertificate(ctx, certData(doc), doc.design, images)
  return canvas
}

const toBlob = (canvas: HTMLCanvasElement, type: string, quality?: number) =>
  new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('The certificate could not be made.'))), type, quality),
  )

export interface CertificateFiles {
  /** A JPEG: a tenth of the PNG's size, the same to the eye, and what WhatsApp makes of any picture anyway. */
  picture: File
  pdf: File
}

const jpegOf = async (doc: StCertificateDoc) => {
  const jpeg = await toBlob(await renderCertificate(doc), 'image/jpeg', 0.92)
  return { jpeg, bytes: new Uint8Array(await jpeg.arrayBuffer()) }
}

/**
 * Both files, made once. A page makes them when it opens and keeps them (see
 * `useCertificateFiles`), so its Save and Share buttons act at once: a phone
 * only lets a page share a file straight from the tap, not after a second of
 * drawing.
 */
export async function certificateFiles(doc: StCertificateDoc): Promise<CertificateFiles> {
  const { jpeg, bytes } = await jpegOf(doc)
  const name = certFileName(doc)
  return {
    picture: new File([jpeg], `${name}.jpg`, { type: 'image/jpeg' }),
    pdf: new File([pdfFromJpegs([{ jpeg: bytes, width: CERT_W, height: CERT_H }], `${doc.certificate.name} · ${doc.program_name}`)], `${name}.pdf`, {
      type: 'application/pdf',
    }),
  }
}

/** A whole batch's certificates as one PDF, a page each, drawn one after another (the admin's "Download all"). */
export async function certificatesPdf(docs: ReadonlyArray<StCertificateDoc>, title: string, onProgress?: (done: number) => void): Promise<File> {
  const pages = []
  for (const [i, doc] of docs.entries()) {
    pages.push({ jpeg: (await jpegOf(doc)).bytes, width: CERT_W, height: CERT_H })
    onProgress?.(i + 1)
  }
  const safe = title.replace(/[^\w\s-]+/g, '').trim().replace(/\s+/g, '-').toLowerCase().slice(0, 50) || 'certificates'
  return new File([pdfFromJpegs(pages, title)], `${safe}.pdf`, { type: 'application/pdf' })
}

/** Hand the browser a file to save. */
export function saveFile(file: File): void {
  const url = URL.createObjectURL(file)
  const a = document.createElement('a')
  a.href = url
  a.download = file.name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

/** Can this phone share a file from the page (the share sheet: WhatsApp, Instagram, Files)? */
export function canShareFile(file: File): boolean {
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean }
  return typeof nav.share === 'function' && !!nav.canShare?.({ files: [file] })
}

/**
 * The share sheet with the file. Call it straight from the tap, with a file
 * made earlier. `cancelled` = they closed the sheet: nothing else happens (it
 * is never saved behind their back). `unsupported` = this browser cannot
 * share a file (or refused): the caller opens WhatsApp with `shareWords`.
 */
export async function shareFile(file: File): Promise<'shared' | 'cancelled' | 'unsupported'> {
  if (!canShareFile(file)) return 'unsupported'
  try {
    // The file alone: some phones keep only the text or only the file when both are given, and the link is printed on it.
    await navigator.share({ files: [file] })
    return 'shared'
  } catch (e) {
    return (e as { name?: string }).name === 'AbortError' ? 'cancelled' : 'unsupported'
  }
}

/** What is sent when the file itself cannot be shared: the words and the link to check it. */
export const shareWords = (doc: StCertificateDoc): string => `My certificate from ${doc.program_name}: ${doc.verify_url}`

/** An iPhone or iPad: "Save" there goes through the share sheet (Save Image, Save to Files), which a plain download cannot reach. */
export const isIos = (): boolean =>
  typeof navigator !== 'undefined' && (/iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1))

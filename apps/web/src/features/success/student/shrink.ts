/**
 * Photos are made small for this app before they go (0344): long side 1600
 * px and about 400 KB -- enough for a coach and the AI to judge a photo, and
 * a quarter of what the studio's quotation pages keep. Ten photos are then
 * about 4 MB, which a weak connection can carry.
 */
const TARGET_BYTES = 400 * 1024
const LONG_SIDE = 1600
const STEPS: readonly (readonly [number, number])[] = [
  [1600, 0.8],
  [1600, 0.7],
  [1400, 0.66],
  [1200, 0.62],
  [1000, 0.6],
]

/** The side lengths a picture is drawn at, its long side at most `max`. */
export function fitWithin(w: number, h: number, max: number): [number, number] {
  const s = Math.min(1, max / Math.max(w, h))
  return [Math.max(1, Math.round(w * s)), Math.max(1, Math.round(h * s))]
}

/** What a file really is, by its first bytes: the same test the server makes, made before anything is uploaded. */
export type FileKind = 'jpeg' | 'png' | 'gif' | 'webp' | 'pdf'

export function kindOfBytes(b: Uint8Array): FileKind | null {
  const text = (from: number, to: number) => String.fromCharCode(...b.slice(from, to))
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg'
  if (b[0] === 0x89 && text(1, 4) === 'PNG') return 'png'
  if (text(0, 4) === 'GIF8') return 'gif'
  if (text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP') return 'webp'
  if (text(0, 4) === '%PDF') return 'pdf'
  return null
}

export async function kindOfFile(file: File): Promise<FileKind | null> {
  try {
    return kindOfBytes(new Uint8Array(await file.slice(0, 12).arrayBuffer()))
  } catch {
    return null
  }
}

async function decode(file: File): Promise<{ img: CanvasImageSource; w: number; h: number; close: () => void }> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(file)
      return { img: bmp, w: bmp.width, h: bmp.height, close: () => bmp.close() }
    } catch {
      // Fall through to <img>: Safari reads HEIC there.
    }
  }
  const url = URL.createObjectURL(file)
  const el = new Image()
  el.decoding = 'async'
  el.src = url
  try {
    await el.decode()
  } catch (e) {
    URL.revokeObjectURL(url)
    throw e
  }
  return { img: el, w: el.naturalWidth, h: el.naturalHeight, close: () => URL.revokeObjectURL(url) }
}

/** A photo or screenshot, small enough to send. Throws when the phone cannot open it. */
export async function smallPhoto(file: File): Promise<File> {
  if (file.type === 'image/gif') return file
  const pic = await decode(file)
  try {
    const fine = file.size <= TARGET_BYTES && Math.max(pic.w, pic.h) <= LONG_SIDE && /^image\/(jpeg|png|webp)$/.test(file.type)
    if (fine) return file
    const canvas = document.createElement('canvas')
    let best: Blob | null = null
    for (const [max, q] of STEPS) {
      const [w, h] = fitWithin(pic.w, pic.h, max)
      canvas.width = w
      canvas.height = h
      const g = canvas.getContext('2d')
      if (!g) break
      g.fillStyle = '#fff'
      g.fillRect(0, 0, w, h)
      g.drawImage(pic.img, 0, 0, w, h)
      best = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/jpeg', q))
      if (best && best.size <= TARGET_BYTES) break
    }
    // A phone that cannot redraw it sends it as it is (the size check that follows still applies).
    if (!best) return file
    return new File([best], `${file.name.replace(/\.\w+$/, '') || 'photo'}.jpg`, { type: 'image/jpeg' })
  } finally {
    pic.close()
  }
}

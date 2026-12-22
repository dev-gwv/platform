import { fitWidth, hasAlpha, pictureProblem, widthSteps, type PictureRule } from './certificate-logic'

/**
 * A picked logo or signature, made small in the browser before it goes into
 * the certificate's design (it is kept inside the design as a `data:`
 * address, so drawing a certificate never needs a second request).
 *
 * A picture with a clear background stays a PNG, so a signature keeps the
 * paper showing through; a photo that is too heavy as a PNG becomes a JPEG
 * on white. If it is still too heavy it is drawn narrower, step by step.
 */
export async function shrinkPicture(file: File, rule: PictureRule): Promise<string> {
  const problem = pictureProblem(file)
  if (problem) throw new Error(problem)
  const img = await load(file)
  const start = fitWidth(img.naturalWidth, img.naturalHeight, rule.maxWidth)
  let clear: boolean | null = null
  for (const width of widthSteps(start.width)) {
    const { height } = fitWidth(img.naturalWidth, img.naturalHeight, width)
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) break
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(img, 0, 0, width, height)
    clear ??= hasAlpha(ctx.getImageData(0, 0, width, height).data)
    const png = canvas.toDataURL('image/png')
    if (png.length <= rule.maxChars) return png
    if (!clear) {
      // No clear background to lose: the same picture as a JPEG is a fraction of the size.
      const flat = document.createElement('canvas')
      flat.width = width
      flat.height = height
      const f = flat.getContext('2d')
      if (!f) break
      f.fillStyle = '#ffffff'
      f.fillRect(0, 0, width, height)
      f.drawImage(canvas, 0, 0)
      for (const quality of [0.9, 0.8, 0.7]) {
        const jpeg = flat.toDataURL('image/jpeg', quality)
        if (jpeg.length <= rule.maxChars) return jpeg
      }
    }
  }
  throw new Error(`That ${rule.what} has too much detail to make small. Try a simpler picture.`)
}

function load(file: File): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file)
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('We could not read that picture.'))
    img.src = url
  }).finally(() => URL.revokeObjectURL(url))
}

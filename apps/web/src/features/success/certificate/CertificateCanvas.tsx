import { useEffect, useRef, useState } from 'react'
import type { StCertificateDoc } from '@ipc/contracts'
import { cn } from '@/shared/ui/cn'
import { CERT_H, CERT_W, drawCertificate } from './draw'
import { certData, certFontsReady, certImages } from './render'

/**
 * The certificate, drawn to the width it is given (A4 landscape). Redrawn
 * when anything in `doc` changes, so the designer's preview follows the form
 * as it is typed; the two pictures are loaded again only when they change.
 */
export function CertificateCanvas({ doc, className, label = 'The certificate' }: { doc: StCertificateDoc; className?: string; label?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [fonts, setFonts] = useState(false)
  const [images, setImages] = useState<Awaited<ReturnType<typeof certImages>>>({})
  const { logo, signature } = doc.design

  useEffect(() => {
    let live = true
    // A preview may be drawn before the faces arrive (and, with no internet, without them); a saved file may not.
    certFontsReady().then(
      () => {
        if (live) setFonts(true)
      },
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [])

  useEffect(() => {
    let live = true
    void certImages(doc).then((loaded) => {
      if (live) setImages(loaded)
    })
    return () => {
      live = false
    }
    // Only the pictures themselves: typing a title must not load them again.
  }, [logo, signature])

  useEffect(() => {
    const ctx = canvas.current?.getContext('2d')
    if (ctx) drawCertificate(ctx, certData(doc), doc.design, images)
  }, [doc, images, fonts])

  return (
    <canvas
      ref={canvas}
      width={CERT_W}
      height={CERT_H}
      role="img"
      aria-label={label}
      className={cn('block h-auto w-full rounded-lg border border-border bg-white shadow-md', className)}
      style={{ aspectRatio: `${CERT_W} / ${CERT_H}` }}
    />
  )
}

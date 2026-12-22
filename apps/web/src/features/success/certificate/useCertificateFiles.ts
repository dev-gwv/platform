import { useCallback, useEffect, useState } from 'react'
import type { StCertificateDoc } from '@ipc/contracts'
import { certificateFiles, type CertificateFiles } from './render'

export interface CertificateReady {
  /** `drawing` while the fonts load and the picture is made; `failed` when it could not be (usually no internet). */
  status: 'idle' | 'drawing' | 'ready' | 'failed'
  files: CertificateFiles | null
  /** The picture as an address for an <img>: one a phone can press and hold to save. */
  pictureUrl: string | null
  retry: () => void
}

// The last few made, so going back to the page (or from the celebration to the page) does not draw again.
const made = new Map<string, { files: CertificateFiles; url: string }>()
const keyOf = (doc: StCertificateDoc) => JSON.stringify([doc.certificate.code, doc.certificate.name, doc.certificate.issued_at, doc.program_name, doc.batch_name, doc.studio, doc.verify_url, doc.design])

/**
 * A certificate's picture and PDF, made once when the page opens and kept, so
 * Save and Share act straight from the tap. Nothing is handed over until it
 * is `ready`; a failure offers `retry`.
 */
export function useCertificateFiles(doc: StCertificateDoc | null | undefined): CertificateReady {
  const key = doc ? keyOf(doc) : null
  const [state, setState] = useState<{ key: string | null; status: CertificateReady['status'] }>({ key: null, status: 'idle' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!doc || !key) {
      setState({ key: null, status: 'idle' })
      return
    }
    if (made.has(key)) {
      setState({ key, status: 'ready' })
      return
    }
    let live = true
    setState({ key, status: 'drawing' })
    certificateFiles(doc).then(
      (files) => {
        made.set(key, { files, url: URL.createObjectURL(files.picture) })
        // Keep four: enough for the designer's samples, small enough for a cheap phone.
        for (const old of [...made.keys()].slice(0, Math.max(0, made.size - 4))) {
          URL.revokeObjectURL(made.get(old)!.url)
          made.delete(old)
        }
        if (live) setState({ key, status: 'ready' })
      },
      () => {
        if (live) setState({ key, status: 'failed' })
      },
    )
    return () => {
      live = false
    }
    // `key` stands for everything in `doc` that is drawn.
  }, [key, attempt])

  const retry = useCallback(() => setAttempt((n) => n + 1), [])
  const ready = key && state.key === key && state.status === 'ready' ? made.get(key) : undefined
  return {
    status: !key ? 'idle' : state.key === key ? state.status : 'drawing',
    files: ready?.files ?? null,
    pictureUrl: ready?.url ?? null,
    retry,
  }
}

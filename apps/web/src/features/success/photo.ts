import { useEffect, useState } from 'react'
import { fetchFileBlob } from '@/shared/api/client'
import { config } from '@/shared/config'
import { currentToken } from './student-api'

/**
 * A private photo as an object URL: fetched with the student's own token
 * (student) or the studio session (admin), because an <img src> carries
 * neither.
 */
export function usePhotoUrl(
  fileId: string,
  who: 'student' | 'studio',
): { url: string | null; failed: boolean } {
  const [state, setState] = useState<{ url: string | null; failed: boolean }>({
    url: null,
    failed: false,
  })
  useEffect(() => {
    const ctl = new AbortController()
    let made: string | null = null
    const load =
      who === 'studio'
        ? fetchFileBlob(`/success/files/${fileId}`, ctl.signal)
        : fetch(`${config.apiBaseUrl}/public/success/files/${fileId}`, {
            headers: { Authorization: `Bearer ${currentToken() ?? ''}` },
            signal: ctl.signal,
          }).then((r) => {
            if (!r.ok) throw new Error(String(r.status))
            return r.blob()
          })
    load
      .then((b) => {
        made = URL.createObjectURL(b)
        setState({ url: made, failed: false })
      })
      .catch(() => {
        if (!ctl.signal.aborted) setState({ url: null, failed: true })
      })
    return () => {
      ctl.abort()
      if (made) URL.revokeObjectURL(made)
    }
  }, [fileId, who])
  return state
}

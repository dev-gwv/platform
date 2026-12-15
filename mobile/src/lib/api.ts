import { createApi } from './api-core'
import { API_URL, APP_VERSION, PLATFORM } from './config'
import { getTokens, setTokens } from './tokens'

/**
 * The one API client for the app. Signed-out and update-required are
 * broadcast to whoever listens (the session provider), so any request can
 * trigger them without knowing about screens.
 */
type Listener<T> = (v: T) => void
const signedOutListeners = new Set<Listener<void>>()
const updateListeners = new Set<Listener<{ minVersion: string | null; updateUrl: string | null }>>()

export const api = createApi({
  baseUrl: API_URL,
  platform: PLATFORM,
  version: APP_VERSION,
  getTokens,
  setTokens,
  onSignedOut: () => signedOutListeners.forEach((l) => l()),
  onUpdateRequired: (info) => updateListeners.forEach((l) => l(info)),
})

export function onSignedOut(l: Listener<void>) {
  signedOutListeners.add(l)
  return () => {
    signedOutListeners.delete(l)
  }
}

export function onUpdateRequired(l: Listener<{ minVersion: string | null; updateUrl: string | null }>) {
  updateListeners.add(l)
  return () => {
    updateListeners.delete(l)
  }
}

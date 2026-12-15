import * as SecureStore from 'expo-secure-store'
import type { Tokens } from './api-core'

/**
 * The session lives in the phone's secure storage (Keychain on iPhone,
 * Keystore on Android), never in plain storage. Read once, then kept in
 * memory so each request does not wait on the store.
 */
const KEY = 'sa.session'
let cache: Tokens | null | undefined

export async function getTokens(): Promise<Tokens | null> {
  if (cache !== undefined) return cache
  try {
    const raw = await SecureStore.getItemAsync(KEY)
    cache = raw ? (JSON.parse(raw) as Tokens) : null
  } catch {
    cache = null
  }
  return cache
}

export async function setTokens(t: Tokens): Promise<void> {
  cache = t
  await SecureStore.setItemAsync(KEY, JSON.stringify(t))
}

export async function clearTokens(): Promise<void> {
  cache = null
  await SecureStore.deleteItemAsync(KEY).catch(() => undefined)
}

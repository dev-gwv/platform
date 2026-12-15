import { describe, expect, it } from 'vitest'
import { inStoreApp } from './store-app'

describe('the website inside the store app', () => {
  it("knows it from the app's user agent, and only from that", () => {
    expect(inStoreApp('Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131 Mobile Safari/537.36 StudioAutoPilotApp/1.0.0')).toBe(true)
    expect(inStoreApp('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 StudioAutoPilotApp/1.0.0')).toBe(true)
    expect(inStoreApp('Mozilla/5.0 (Windows NT 10.0) Chrome/131 Safari/537.36')).toBe(false)
    // The Android wrapper app (native/android) is Chrome itself: still the website, still sells.
    expect(inStoreApp(undefined)).toBe(false)
  })
})

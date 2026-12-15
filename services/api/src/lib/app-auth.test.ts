import { describe, expect, it } from 'vitest'
import { appleClaimsOk, deletionPost, safeNext, verifyAppleToken } from './app-auth'

const now = Date.UTC(2026, 11, 15)
const good = { iss: 'https://appleid.apple.com', aud: 'in.studioautopilot.app', exp: now / 1000 + 600, email: 'Asha@Example.com', email_verified: 'true' }

describe('Sign in with Apple (0329)', () => {
  it('takes a token from Apple, for our app, not expired, with an email', () => {
    expect(appleClaimsOk(good, ['in.studioautopilot.app'], now)).toEqual({ email: 'asha@example.com', emailVerified: true, privateRelay: false })
  })

  it('refuses another issuer, another app, an old token or no email', () => {
    expect(appleClaimsOk({ ...good, iss: 'https://evil.example' }, ['in.studioautopilot.app'], now)).toBeNull()
    expect(appleClaimsOk({ ...good, aud: 'com.other.app' }, ['in.studioautopilot.app'], now)).toBeNull()
    expect(appleClaimsOk({ ...good, exp: now / 1000 - 1 }, ['in.studioautopilot.app'], now)).toBeNull()
    expect(appleClaimsOk({ ...good, email: undefined }, ['in.studioautopilot.app'], now)).toBeNull()
  })

  it('knows a hidden relay address', () => {
    expect(appleClaimsOk({ ...good, email: 'x1y2@privaterelay.appleid.com', is_private_email: 'true' }, ['in.studioautopilot.app'], now)?.privateRelay).toBe(true)
  })

  it('refuses something that is not a signed token without asking Apple', async () => {
    expect(await verifyAppleToken('not-a-token', ['in.studioautopilot.app'])).toBeNull()
    const unsigned = [{ alg: 'none' }, good].map((o) => Buffer.from(JSON.stringify(o)).toString('base64url')).join('.') + '.'
    expect(await verifyAppleToken(unsigned, ['in.studioautopilot.app'])).toBeNull()
  })
})

describe('opening the website signed in (0329)', () => {
  it('only ever goes to a page on our own site', () => {
    expect(safeNext('/leads?view=today')).toBe('/leads?view=today')
    expect(safeNext('/projects/abc#billing')).toBe('/projects/abc#billing')
    expect(safeNext('//evil.com')).toBe('/dashboard')
    expect(safeNext('https://evil.com')).toBe('/dashboard')
    expect(safeNext('/\\evil.com')).toBe('/dashboard')
    expect(safeNext('javascript:alert(1)')).toBe('/dashboard')
    expect(safeNext(null)).toBe('/dashboard')
  })
})

describe('Delete my account (0329)', () => {
  it('tells the support group who, which studio, and that the data goes in 30 days', () => {
    const post = deletionPost({ email: 'a@x.in', studio: 'Mehta Studio', isOwner: true, reason: 'Closing  the studio' }, 'https://app/platform/studios')
    expect(post).toContain("a@x.in · Mehta Studio (owner: the studio's data too)")
    expect(post).toContain('Why: Closing the studio')
    expect(post).toContain('within 30 days')
    expect(deletionPost({ email: 'b@x.in', studio: null, isOwner: false, reason: null }, 'l')).not.toContain('Why:')
  })
})

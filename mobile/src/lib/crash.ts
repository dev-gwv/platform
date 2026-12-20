import * as Sentry from '@sentry/react-native'
import { APP_VERSION } from './config'

/**
 * Crash reports (Phase 4): a phone crash or an unexpected error reaches us in
 * Sentry, as the website's do. Off until the build has a DSN
 * (EXPO_PUBLIC_SENTRY_DSN, set as an EAS environment variable); nothing about a
 * studio's data is sent -- no request bodies, no screenshots.
 */
const dsn = process.env.EXPO_PUBLIC_SENTRY_DSN ?? ''

export function startCrashReports() {
  if (!dsn) return
  Sentry.init({
    dsn,
    release: `studio-autopilot-app@${APP_VERSION}`,
    environment: __DEV__ ? 'development' : 'production',
    tracesSampleRate: 0.1,
    sendDefaultPii: false,
    attachScreenshot: false,
  })
}

export const wrapRoot = Sentry.wrap

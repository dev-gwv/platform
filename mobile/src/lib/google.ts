/**
 * Sign in with Google from the app (0328: /auth/google accepts the apps'
 * client ids, GOOGLE_MOBILE_CLIENT_IDS). Shown only when the build has the
 * website's client id (EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID): the ID token is
 * issued for it, which the server already accepts. The native module is
 * loaded only when pressed, so a build without Google's setup still starts.
 */
import type * as GoogleSigninModule from '@react-native-google-signin/google-signin'

const webClientId = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID ?? ''
const iosClientId = process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID ?? ''

export const googleReady = (): boolean => !!webClientId

/** The Google ID token, or null when the person closed Google's sheet. */
export async function googleIdToken(): Promise<string | null> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded on press only
  const g = require('@react-native-google-signin/google-signin') as typeof GoogleSigninModule
  g.GoogleSignin.configure({ webClientId, ...(iosClientId ? { iosClientId } : {}) })
  await g.GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true })
  const res = await g.GoogleSignin.signIn()
  if (!g.isSuccessResponse(res)) return null
  return res.data.idToken ?? null
}

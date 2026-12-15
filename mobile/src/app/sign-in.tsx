import { useEffect, useState } from 'react'
import { KeyboardAvoidingView, Platform, ScrollView, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import * as AppleAuthentication from 'expo-apple-authentication'
import * as WebBrowser from 'expo-web-browser'
import { useSession } from '@/lib/session'
import { SITE_URL } from '@/lib/config'
import { googleIdToken, googleReady } from '@/lib/google'
import { Button, Field, Wordmark, s } from '@/ui/kit'
import { colors } from '@/ui/theme'

/**
 * Sign in with the same email and password as the website, or with Apple on
 * an iPhone. A new studio registers on the website (setup, team and the first
 * project are taught there), then signs in here.
 */
export default function SignIn() {
  const { signInWithPassword, signInWithApple, signInWithGoogle } = useSession()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState<'password' | 'apple' | 'google' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [apple, setApple] = useState(false)

  useEffect(() => {
    if (Platform.OS === 'ios') void AppleAuthentication.isAvailableAsync().then(setApple)
  }, [])

  async function withPassword() {
    if (!email.trim() || !password) {
      setError('Type your email and password.')
      return
    }
    setBusy('password')
    setError(null)
    try {
      await signInWithPassword(email, password)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not sign in.')
    } finally {
      setBusy(null)
    }
  }

  async function withApple() {
    setBusy('apple')
    setError(null)
    try {
      const c = await AppleAuthentication.signInAsync({
        requestedScopes: [AppleAuthentication.AppleAuthenticationScope.FULL_NAME, AppleAuthentication.AppleAuthenticationScope.EMAIL],
      })
      if (!c.identityToken) throw new Error('Apple did not return a sign-in. Please try again.')
      await signInWithApple(c.identityToken)
    } catch (e) {
      if ((e as { code?: string }).code !== 'ERR_REQUEST_CANCELED') setError(e instanceof Error ? e.message : 'Could not sign in with Apple.')
    } finally {
      setBusy(null)
    }
  }

  async function withGoogle() {
    setBusy('google')
    setError(null)
    try {
      const token = await googleIdToken()
      if (token) await signInWithGoogle(token)
    } catch (e) {
      const code = (e as { code?: string }).code
      if (code !== 'SIGN_IN_CANCELLED' && code !== '-5' && code !== '12501') setError(e instanceof Error ? e.message : 'Could not sign in with Google.')
    } finally {
      setBusy(null)
    }
  }

  return (
    <SafeAreaView style={s.screen}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={[s.pad, { flexGrow: 1, justifyContent: 'center' }]} keyboardShouldPersistTaps="handled">
          <Wordmark size={32} />
          <Text style={s.h1}>Welcome back</Text>
          <Text style={s.muted}>Sign in to your studio.</Text>
          <Field label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" autoComplete="email" keyboardType="email-address" textContentType="username" placeholder="you@studio.in" />
          <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="password" textContentType="password" placeholder="Your password" onSubmitEditing={() => void withPassword()} />
          {error ? <Text style={s.error}>{error}</Text> : null}
          <Button label="Sign in" onPress={() => void withPassword()} busy={busy === 'password'} disabled={!!busy} />
          {googleReady() ? <Button label="Continue with Google" tone="outline" busy={busy === 'google'} disabled={!!busy} onPress={() => void withGoogle()} /> : null}
          {apple ? (
            <AppleAuthentication.AppleAuthenticationButton
              buttonType={AppleAuthentication.AppleAuthenticationButtonType.SIGN_IN}
              buttonStyle={AppleAuthentication.AppleAuthenticationButtonStyle.BLACK}
              cornerRadius={12}
              style={{ height: 48 }}
              onPress={() => void withApple()}
            />
          ) : null}
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
            <Text style={{ color: colors.teal, fontWeight: '600' }} onPress={() => void WebBrowser.openBrowserAsync(`${SITE_URL}/login?mode=forgot`)}>
              Forgot password?
            </Text>
            <Text style={{ color: colors.teal, fontWeight: '600' }} onPress={() => void WebBrowser.openBrowserAsync(`${SITE_URL}/login?mode=register`)}>
              New studio? Register
            </Text>
          </View>
          <Text style={s.muted} onPress={() => void WebBrowser.openBrowserAsync(`${SITE_URL}/privacy-policy`)}>
            By signing in you agree to the Terms and the Privacy Policy.
          </Text>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  )
}

import { useEffect, useLayoutEffect, useRef, useState, type ComponentType, type ReactNode, type Ref } from 'react'
import { ActivityIndicator, BackHandler, Linking, Platform, Text, View } from 'react-native'
import { Stack, useLocalSearchParams, useNavigation } from 'expo-router'
import { WebView as RNWebView, type WebViewNavigation } from 'react-native-webview'
import { z } from '@ipc/contracts'
import { api } from '@/lib/api'
import { APP_VERSION, SITE_URL } from '@/lib/config'
import { Button, s } from '@/ui/kit'
import { colors } from '@/ui/theme'

/**
 * A screen the app has not rebuilt yet, shown as the website inside the app,
 * already signed in: the app asks the API for a one-time link (POST
 * /auth/web-link, two minutes, used once) and opens /handoff with it. Our own
 * pages stay inside; WhatsApp, calls, mail, maps and other sites open in their
 * own apps.
 */
const OURS = new URL(SITE_URL).host

/**
 * react-native-webview 14's published types resolve every prop to never under
 * React 19.3's types; the component itself is fine. These are the props this
 * screen uses, typed here until the package's types catch up.
 */
interface WebViewHandle {
  goBack: () => void
}
interface WebViewProps {
  ref?: Ref<WebViewHandle>
  source: { uri: string }
  style?: object
  originWhitelist?: string[]
  onShouldStartLoadWithRequest?: (req: { url: string }) => boolean
  onNavigationStateChange?: (n: WebViewNavigation) => void
  setSupportMultipleWindows?: boolean
  allowsBackForwardNavigationGestures?: boolean
  javaScriptEnabled?: boolean
  domStorageEnabled?: boolean
  sharedCookiesEnabled?: boolean
  allowFileAccess?: boolean
  mediaPlaybackRequiresUserAction?: boolean
  startInLoadingState?: boolean
  renderLoading?: () => ReactNode
  applicationNameForUserAgent?: string
}
const WebView = RNWebView as unknown as ComponentType<WebViewProps>

export default function Web() {
  const { next, title } = useLocalSearchParams<{ next?: string; title?: string }>()
  const navigation = useNavigation()
  const [url, setUrl] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const view = useRef<WebViewHandle>(null)
  const canGoBack = useRef(false)

  useLayoutEffect(() => {
    navigation.setOptions({ title: title ?? '' })
  }, [navigation, title])

  useEffect(() => {
    let live = true
    setError(null)
    api
      .request('/auth/web-link', { method: 'POST', body: { next: next ?? '/dashboard' } })
      .then((r) => {
        if (live) setUrl(z.object({ url: z.string() }).parse(r).url)
      })
      .catch((e: unknown) => {
        if (live) setError(e instanceof Error ? e.message : 'This page could not be opened.')
      })
    return () => {
      live = false
    }
  }, [next, attempt])

  // Android's back button goes back inside the page before leaving it.
  useEffect(() => {
    if (Platform.OS !== 'android') return
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (canGoBack.current) {
        view.current?.goBack()
        return true
      }
      return false
    })
    return () => sub.remove()
  }, [])

  const allow = (req: { url: string }) => {
    try {
      const u = new URL(req.url)
      if ((u.protocol === 'https:' && u.host === OURS) || u.protocol === 'about:' || u.protocol === 'blob:' || u.protocol === 'data:') return true
    } catch {
      return false
    }
    void Linking.openURL(req.url).catch(() => undefined)
    return false
  }

  if (error) {
    return (
      <View style={[s.screen, s.pad, { justifyContent: 'center' }]}>
        <Stack.Screen options={{ title: title ?? '' }} />
        <Text style={s.body}>{error}</Text>
        <Button label="Try again" onPress={() => setAttempt((n) => n + 1)} />
      </View>
    )
  }
  if (!url) {
    return (
      <View style={[s.screen, { justifyContent: 'center', alignItems: 'center' }]}>
        <ActivityIndicator color={colors.navy} />
      </View>
    )
  }
  return (
    <WebView
      ref={view}
      source={{ uri: url }}
      style={{ flex: 1 }}
      originWhitelist={['https://*', 'about:*']}
      onShouldStartLoadWithRequest={allow}
      onNavigationStateChange={(n: WebViewNavigation) => {
        canGoBack.current = n.canGoBack
      }}
      setSupportMultipleWindows={false}
      allowsBackForwardNavigationGestures
      javaScriptEnabled
      domStorageEnabled
      sharedCookiesEnabled
      allowFileAccess={false}
      mediaPlaybackRequiresUserAction
      // The website reads this and sells nothing inside the app (apps/web/src/shared/platform/store-app.ts).
      applicationNameForUserAgent={`StudioAutoPilotApp/${APP_VERSION}`}
      startInLoadingState
      renderLoading={() => (
        <View style={{ position: 'absolute', inset: 0, justifyContent: 'center', alignItems: 'center', backgroundColor: colors.bg }}>
          <ActivityIndicator color={colors.navy} />
        </View>
      )}
    />
  )
}

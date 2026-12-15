import Constants from 'expo-constants'
import * as Application from 'expo-application'
import { Platform } from 'react-native'

/** Where the app talks to: the same API and website as studioautopilot.in. */
const extra = (Constants.expoConfig?.extra ?? {}) as { apiUrl?: string; siteUrl?: string }

export const API_URL = (extra.apiUrl ?? 'https://api.studioautopilot.in').replace(/\/+$/, '')
export const SITE_URL = (extra.siteUrl ?? 'https://studioautopilot.in').replace(/\/+$/, '')
export const PLATFORM: 'android' | 'ios' = Platform.OS === 'ios' ? 'ios' : 'android'
/** The installed build's version, sent on every request (X-App-Version). */
export const APP_VERSION = Application.nativeApplicationVersion ?? Constants.expoConfig?.version ?? '1.0.0'

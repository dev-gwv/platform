/**
 * The website running inside the store app (mobile/, Phase 4). The app's web
 * screen adds "StudioAutoPilotApp" to the browser's user agent
 * (applicationNameForUserAgent in mobile/src/app/web.tsx).
 *
 * Inside it, nothing is sold (App Store 3.1.1, Play payments policy): no
 * prices, no Pay or Upgrade buttons, no offers. The plan is managed on the
 * website in a browser, and the app says so in plain words, without a link
 * to buy.
 */
export const STORE_APP_UA = 'StudioAutoPilotApp'

export function inStoreApp(ua: string | undefined = typeof navigator === 'undefined' ? undefined : navigator.userAgent): boolean {
  return !!ua && ua.includes(STORE_APP_UA)
}

/** "Upgrade" on the website, "Your plan" in the app: the button still opens Plan & billing, which sells nothing there. */
export const upgradeWord = (): string => (inStoreApp() ? 'Your plan' : 'Upgrade')

export const STORE_APP_PLAN_LINE = 'Plans are managed on studioautopilot.in in a web browser. Nothing is sold in the app.'

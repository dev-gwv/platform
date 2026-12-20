# Studio AutoPilot phone app (Expo, React Native)

The store app for Android and iPhone (owner, 15 Dec). It runs on the same API
as the website (`https://api.studioautopilot.in`, docs/mobile-api.md) and uses
the same request and reply shapes (`packages/contracts`, resolved by
`metro.config.js` and `tsconfig.json`). It is **not** a bun workspace: it has
its own `package-lock.json`, so its React Native packages never touch the
website's build. Add packages with `npx expo install <name>`, never npm/bun add.

## What is in it (Phase 1)

- Sign in with email and password, Sign in with Apple on iPhone. Google sign-in
  follows once the app's Google client ids exist (`GOOGLE_MOBILE_CLIENT_IDS`).
- The session in secure storage; one refresh at a time; signed out only when
  the refresh itself is refused (`src/lib/api-core.ts`, tested).
- Push on Android (Firebase token via expo-notifications, `POST /me/devices`);
  a tapped alert opens what the bell opens. **iPhone push is the open item**:
  it needs Firebase's iOS library and `GoogleService-Info.plist`.
- Home (the studio's places, or a team member's own), Alerts (the bell),
  Account (profile, help, sign out, **Delete my account**).
- Everything not rebuilt yet opens as the website inside the app, signed in by
  a one-time link (`/auth/web-link` → `/handoff`).
- "Please update" when the API says the app is too old (426).

## Phase 2: the team's day (real phone screens)

- **Home** is the person's day (`src/lib/day.ts`, the website's StaffHome rules,
  tested): Attendance (check in with location, a selfie when the studio asks,
  check out), **Today** (late first, each line with its one action: Confirm /
  Can't make it, I've reached, I've started, Hand in work, Start / Done), and
  **Coming up** (7 days). Whoever runs the studio also gets the studio's places.
- **My work** (every open edit and task), **My shoots** (coming and last week,
  Open in Maps), **Leave** (what is left, ask, what was asked) and **My payouts**.
- Same API as the website: `/allocation`, `/projects/deliverables/mine`,
  `/tasks/my`, `/hr/attendance/me`, `/hr/check-in|out`, `/allocation/:id/respond|arrived`,
  `/work/submissions`, `/hr/leave`, `/me/payouts` (`src/lib/me.ts`).

## Phase 3: the owner's phone

- **Leads** tab (owner, admin, manager): **Today's calls** (`/crm/queue`, Everyone or
  Mine) with Call and WhatsApp, a search over every lead, **+ Add lead** (a name or
  a phone; a known number opens its lead), Follow-ups (the website's board).
- **Calling**: Call opens the dialer; coming back to the app opens **How did the
  call go?** with the call's length measured -- the website's after-call rules from
  `@ipc/domain` (outcome, next step, lost reason, note; `/crm/leads/:id/after-call`
  with one id per call, so a retry never counts twice).
- **A lead**: where it stands, who has it, the next follow-up, Call, WhatsApp,
  After the call, a note, the last calls and notes, and the full lead on the website.
- **Payment received** from Home: a project searched as you type, the amount
  ("1,50,000" works), how it came and the UTR (`/billing/payments`).
- Assign team, quotations and invoices stay on the website inside the app.

## Phase 4 build items (before the stores)

- **Nothing is sold in the app.** The website inside the app adds
  `StudioAutoPilotApp/<version>` to its user agent; the website then shows no
  prices, offers or Pay buttons, says plans are managed on studioautopilot.in,
  and "Upgrade" reads "Your plan" (`apps/web/src/shared/platform/store-app.ts`).
- **iPhone push** through Expo's push service (an Expo push token; Expo holds
  the Apple push key, uploaded with `eas credentials`). Android stays on FCM.
- **Date pickers** (`src/ui/DateField.tsx`) for leave, "pick a day" after a call
  and the event date.
- **Crash reports** with Sentry when the build has `EXPO_PUBLIC_SENTRY_DSN`
  (source-map upload is off: `SENTRY_DISABLE_AUTO_UPLOAD` in eas.json).
- **Google sign-in** when the build has `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID`
  (and on iPhone `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID` + `GOOGLE_IOS_URL_SCHEME`,
  which also switches on its config plugin in `app.config.js`).
- **Delete my account** is on the website's My profile too (Google asks for a
  web way in).

Build-time settings (EAS environment variables, never in git):
`EXPO_PUBLIC_SENTRY_DSN`, `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID`,
`EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID`, `GOOGLE_IOS_URL_SCHEME`.

## Run it

```bash
cd mobile
npm ci
npx expo start            # Expo Go works for screens; push needs a development build
npx tsc --noEmit          # types
npx expo-doctor           # Expo's health check
```

## Build and ship (EAS)

One-time, with the owner's Expo account:

```bash
npx eas-cli@latest login
npx eas-cli@latest init          # writes the project id into app.json
npx eas-cli@latest update:configure
```

Then `npx eas-cli@latest build --profile preview --platform android` makes an
APK to try on phones; `--profile production` makes the store builds, and
`npx eas-cli@latest submit` sends them to Google Play and the App Store.
`eas update --channel production` ships a JavaScript-only change to installed
apps without a store review.

Android keeps the id `com.studioautopilot.app` and the owner's release key, so
it installs as an update over the current Android app.

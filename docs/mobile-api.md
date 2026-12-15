# Building a phone app on the Studio AutoPilot API (0328)

The API the website uses is the API a native app uses: `https://api.studioautopilot.in`,
the same endpoints, the same rules (permissions, plan limits, money access are all checked
on the server). Request and reply shapes are in `packages/contracts` (zod, plain
TypeScript), which a React Native / Expo app can import as it is.

## Every request

```
Authorization: Bearer <access_token>
X-App-Platform: android | ios
X-App-Version: 1.4.2
```

The two `X-App-*` headers are how the API knows an app is talking. When the version is
older than the oldest allowed (Platform → Help console → **Phone apps**), every request
answers **426** with `{ code: "app_update_required", min_version, update_url }`: show an
"Update the app" screen with the link. `GET /health` and `GET /public/app-config` always
answer, so the app can read the minimum on start:

```
GET /public/app-config
→ { min_version: { android, ios }, update_url: { android, ios }, push: true|false }
```

## Signing in

- `POST /auth/login` `{ email, password }` → `{ access_token, refresh_token, expires_in }`.
  The server runs in token mode (no cookies), so the refresh token comes in the body:
  keep it in the phone's secure storage (Keychain / Keystore), never plain storage.
- `POST /auth/google` `{ id_token }` -- a Google ID token from the app's Google sign-in.
  The token's audience must be the website's client id or one listed in
  `GOOGLE_MOBILE_CLIENT_IDS` on the server (the Android and iOS client ids).
- `POST /auth/refresh` `{ refresh_token }` → a new pair. Sessions slide for 90 days.
  A **409** means another request refreshed first: wait a moment and use the newest
  token. Only a **401/403** from `/auth/refresh` means signed out.
- `GET /auth/session` is who is signed in, their studios and role.
- Switching studio returns a new pair; register the phone again after it (below).

## Push notifications

Every bell notification also goes to the person's phones: Android through
Firebase Cloud Messaging (the phone's FCM token), iPhone through Expo's push
service (an `ExponentPushToken[...]`; Expo holds the Apple push key).

1. After sign-in, and whenever Firebase hands the app a new token:
   `POST /me/devices` `{ token, platform: "android"|"ios", app_version }`.
2. On sign-out, before dropping the session: `DELETE /me/devices` `{ token }`.

A push carries `notification: { title, body }` and `data` (all strings):
`notification_id`, `type`, `severity`, and when there is one `entity_type`,
`entity_id`, `deep_link` (the website path the bell would open, e.g. `/my-work?d=…`).
On iPhone `aps.badge` is the unread count. Android channels: `alerts`, and `urgent` for
critical ones -- create both on first start.

## Files and pay

- Uploads are `multipart/form-data` to `POST /files` (field `file`); private files are
  read with the Bearer header, public ones at `/public/files/:id`.
- Paying for a plan: `POST /subscription/order` → open Razorpay's mobile Checkout with
  `key_id` and `razorpay_order_id` → `POST /subscription/activate` with the payment id
  and signature. A store app may have to hide this (App Store / Play billing rules):
  link to Plan & billing on the website instead.

## Server settings (owner, in `/root/ipc/platform/.env`, then `sh deploy/deploy.sh`)

- `FCM_PROJECT_ID`, `FCM_CLIENT_EMAIL`, `FCM_PRIVATE_KEY` -- a Firebase service account
  (Firebase console → Project settings → Service accounts → Generate new private key;
  the three values are `project_id`, `client_email`, `private_key` from that file).
  Without them phones still register and nothing is sent.
- `GOOGLE_MOBILE_CLIENT_IDS` -- the apps' Google OAuth client ids, comma-separated.
- `EXPO_ACCESS_TOKEN` -- only if the Expo project turns on enhanced push security.
- `APPLE_CLIENT_IDS` -- the iPhone app's bundle id, for Sign in with Apple.

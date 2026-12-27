# Open items (kept for the owner, 17 Oct 2026)

What is waiting, and on whom. Update this file when an item is done.

## Morning checklist (10 Nov) -- everything that waits on the owner, in order

1. **Claude GitHub app** on the repository: https://github.com/apps/claude/installations/select_target
   (so Claude hears CI results and review comments on its pull requests).
2. ~~Meta Access Verification~~ -- **nothing to do** (checked 10 Nov): Meta is retiring it
   (blog post, 10 Oct 2026). Optional: one support message after 15 Dec for written confirmation
   (item 3 below has the draft and where to send it).
3. **Sample photos** for the Quotation Designer: 8-10 wedding photos you are happy to show every studio.
4. **Aditya's login**: Studio Access Manager → **Find a login** → adityaagarwal843113@gmail.com (item 1 below).
5. **Support call alerts**: the iCal address, `WA_BOT_SECRET`, the bot QR, the appointment-schedule
   link -- step by step in `docs/support-calls.md` (item 8 below).
6. **Android release key**: `ANDROID_KEYSTORE_B64` and `ANDROID_KEYSTORE_PASSWORD` as GitHub secrets.
7. **Decide**: the Resend paid plan (automatic emails), and WhatsApp from our own number via Meta.
8. **Decide** the five open points from the 6 Nov bug sweep (item 10 below).
9. **After referral cards ship**: Settings → Referrals → **Defaults** -- what a friend gets and what
   your client gets for each friend who books.
10. **Google Sheet of sales, access and support calls (0319), built and live, not connected** (kept
    pending, owner 10 Dec): Platform → Support calls → **Google Sheet** → Copy the script → in the
    sheet, Extensions → Apps Script, paste, Save → Deploy → New deployment → Web app (Execute as Me,
    access Anyone) → paste the Web app URL, Save, Send a test → switch On → Fill in the last 30 days.
    Plans studios pay for themselves by Razorpay are rows on the Sales & access tab too (0348,
    25 Dec): nothing more to build, and **Fill in the last 30 days** brings in the ones already paid.
11. **First real Razorpay payment (0320, live keys, switched on 8 Dec)**: tell Claude when one comes
    in, to check the plan started, the webhook arrived and the order is paid.
17. ~~A copy of the backups off the server~~ -- **done 27 Dec**: every night's backup also goes to the
    private Cloudflare R2 bucket `studioautopilot-backups`, 30 nights kept. The first copy was downloaded
    from Cloudflare and restored into a scratch database: every checked table came back. Still yours: keep
    a copy of `/root/ipc/platform/.env` in your password manager (`docs/backups-offsite.md`, step 5).
18. **WasenderAPI (0346, on every plan since 0347)**: connect your own number once on Settings →
    Messaging · WhatsApp and press **Send a test to yourself** -- it was tested against a stand-in,
    so yours is the first real message. Then tell studios.
19. **WhatsApp reminders to students (0349), every one off until you switch it on**: first do item 18
    if your number is not connected yet. Then try it on yourself: make a test batch (Running) whose one
    student is a number of your own (a second phone, if the connected number is the one in your hand),
    open **AI → Success Tracker → This week → Who has not**, press the solid **Send to 1 student from
    your number**, read the message and press **Send**. It should reach that phone within
    a minute. Only then switch a reminder on for a real batch (the tracker's Settings → Batch →
    **WhatsApp reminders**), one switch at a time.
12. **Phone app push and Google sign-in (0328), ready on the API, waiting for keys** (only if a
    native app is built): a Firebase project → Service accounts → new private key → put
    `FCM_PROJECT_ID`, `FCM_CLIENT_EMAIL`, `FCM_PRIVATE_KEY` in the VPS `.env`; the apps' Google
    client ids in `GOOGLE_MOBILE_CLIENT_IDS`; then `sh deploy/deploy.sh`. Platform → Help console
    → **Phone apps** says when each is ready. Guide for the app: `docs/mobile-api.md`.
13. **Phone app (Phase 1 built, `mobile/`)** -- to put it on phones and in the stores:
    (a) an **Expo account**, then in `mobile/`: `npx eas-cli@latest login`, `init`, `update:configure`;
    (b) **Google Play** developer account (one-time) and **Apple Developer** (yearly);
    (c) a **Firebase project** with the Android app `com.studioautopilot.app` (push; item 12's keys) and,
    for iPhone push, the iOS app too;
    (d) `APPLE_CLIENT_IDS=com.studioautopilot.app` in the VPS `.env` for Sign in with Apple, then
    `sh deploy/deploy.sh`.
16. **The studio brain (0345)**: put your Claude key on the server as `ANTHROPIC_API_KEY` in
    `/root/ipc/platform/.env` (never in chat), then `sh deploy/deploy.sh`. Platform → Help → **Studio brain** says
    when the key is set, and holds the limits: 20 questions a studio a day, $10 a day for all studios.
16. **Diamond plans on your UPI QR (0350)**: Platform -> Plans -> "Diamond plans on your UPI QR": type
    your PhonePe UPI ID and the name on it, Save, switch it on. Then look at Platform -> Payments
    daily: each QR payment has started its plan already; press **Money received** once you see it
    in PhonePe, or **Not received** to take the plan back.
15. **After the December audit (0343)**: (a) in the Razorpay dashboard → Webhooks, open the webhook's
    log after the next payment and check it shows **200** (every event before 22 Dec was refused);
    (b) Platform → Payments lists any order **held** because it was paid on an old price: press
    Credit to start its plan, or refund it in Razorpay; (c) ~~tie student sign-in to the
    studio~~ -- done in 0344: a new student joins only by their own batch's link, and once two studios
    have open batches the plain address takes no new student at all; (d) Android push also needs Firebase's
    `google-services.json` as the EAS file secret `GOOGLE_SERVICES_JSON`.
14. **Phone app build settings (Phase 4 built)**, set as EAS environment variables in the Expo project:
    `EXPO_PUBLIC_SENTRY_DSN` (crash reports; a new Sentry project for the app),
    `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` (the website's Google client id), and for iPhone
    `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID` + `GOOGLE_IOS_URL_SCHEME`. iPhone push: upload the Apple
    push key with `npx eas-cli@latest credentials` (Expo sends iPhone pushes; no Firebase on iOS).
    Android Google sign-in needs an Android OAuth client with the release key's SHA-1.

The AI key (`AI_API_KEY`) is already on the server (owner, 10 Nov): the assistant, the designer's
Write it for me, Reply with AI and the sequence maker all use that one key. To confirm, Platform →
Help console shows the assistant as ready.

## On the owner (needs a dashboard, money or a key Claude cannot reach)

1. **Aditya (adityaagarwal843113@gmail.com) cannot open his studio.** OMS Wedding Studio
   shows Active to 17 Nov in Studio Access Manager, yet his sign-in lands on "Plan expired".
   Once 0269 is live: Studio Access Manager → **Find a login** → his email. It lists every
   studio his login opens. Give the expired one 30 days, or press **Open this one first** on
   OMS, then ask him to sign out and in. If "No login signs in with …" shows, ask him which
   email he types on the sign-in page.
2. **Resend paid plan** (about $20 a month, 50,000 emails). Then add `EMAIL_EVERY_KIND=on` to
   `/root/ipc/platform/.env` on the VPS and run `sh deploy/deploy.sh` (never a bare
   `docker compose`). Decided 17 Oct: email work comes later.
3. **Meta Access Verification: nothing to do** (checked 10 Nov in the app dashboard, Alert Inbox,
   Required actions, App Review, support and Gmail). Meta's 10 Oct 2026 post "Retiring Access
   Verification for Tech Provider Apps" says it is no longer required and its status field is
   being removed; the last alert (29 Sep) still reads "In review" and Meta never asked for
   anything. Business Verification is Verified (Grateful World Ventures, ID 822350745034082),
   App Review was approved on 16 Oct (leads_retrieval, pages_manage_metadata,
   pages_read_engagement, pages_show_list, business_management), the Data Use Checkup is
   complete (16 Oct) and the app is Live. The "26 Dec 2026" deadline appears nowhere in Meta's
   pages. Optional, after 15 Dec: one message via developers.facebook.com/support → App
   Compliance → Create compliance ticket, quoting App ID 4492691704338819 and the 29 Sep
   submission, asking Meta to confirm nothing is needed. Still worth doing once: have one outside
   studio press **Connect with Facebook** on Leads → Setup and send a test lead. Seen on the
   Security Centre, not this app: a "Shared credit lines detected with suspicious activity"
   warning and 22 inactive ad accounts -- worth a look. Check-prompt: `docs/meta-app-review.md`.
4. **Android release key**: add `ANDROID_KEYSTORE_B64` and `ANDROID_KEYSTORE_PASSWORD` as
   GitHub repository secrets, so the APK opens full screen (`docs/apps.md`).
5. **Claude GitHub app** on the repository (https://github.com/apps/claude/installations/select_target),
   so Claude hears CI results and review comments on its pull requests.
6. **Decide**: WhatsApp from our own number through Meta directly (no reseller) -- yes or no.
7. **Enquiry form (0274), once live**: Leads → **Form & QR**. Check the WhatsApp number the
   chats open with (it falls back to the invoice phone, then the owner's), send yourself one
   enquiry from a phone, and tell studios their old vendor QR codes are now partners -- same
   printed code, same page link.
8. **Support call alerts** -- step by step in `docs/support-calls.md`: (a) make a Google Calendar
   that holds only support calls, and paste its **Secret address in
   iCal format** on Platform → **Support calls**; (b) add `WA_BOT_SECRET` (`openssl rand -hex 32`)
   to `/root/ipc/platform/.env` and run `sh deploy/deploy.sh`; (c) scan the QR (your own number to
   test, a **spare SIM** for real), add it to the support group, pick the group, switch it on, send a
   test and **Try a sample booking**; (d) make a Google Calendar **appointment schedule** that books
   into that calendar and paste its booking link on Platform → Help → "Where Book a support call
   goes" (it still points at the old booking app until then).
   Messages to the person who booked wait for Meta's API.

9. **Sample photos for the Quotation Designer**: send 8-10 wedding photos you are happy to
   show every studio (stock photo sites cannot be reached from Claude's machine).
10. **Decide (from the 6 Nov bug sweep)**: the refresh-token window, the database grants the
    API alone guards today, phone numbers typed with a leading 0, a no-login member using
    Forgot password, a server-side seat count on bookings.

## On Claude (ready to build once the owner says)

0. **AI tools live (9 Nov)**: the Quotation Designer (steps 1-5), Reply with AI and the
   Follow-up sequence maker. **Building now (10 Nov): referral cards** (0298) -- a WhatsApp
   card per booked client with the friend's offer, code and QR; the friend's offer on their
   invoice by itself; the client's reward due when the friend books. Next: a review collector.

1. **Email + WhatsApp message credits** in every plan (about two days; claim a migration
   number first). Needs items 2 and 6 above.
2. **Replies by email into the app** (Resend inbound), after the Resend upgrade.

# Support calls → WhatsApp (0280, 0283)

How Studio AutoPilot learns of support calls and tells the support team on
WhatsApp. Only platform admins see or change any of it: **Platform → Support
calls**. Everything starts off.

## How it works

```
Google appointment schedule ──► "Support calls" calendar ──► Studio AutoPilot reads it every 5 min
(the Support call button)                                    │
                                                             ▼
                                        new = booked · time changed = moved · gone = cancelled
                                                         │
                                                         ▼
                                  one post in the support WhatsApp group (the group bot)
```

- **Bookings come from each person's main Google Calendar** (owner, 30 Oct),
  filled by their Google Calendar **appointment schedule** -- the page the
  Support call button opens. Only entries the schedule made count ("Booked by"
  in the description, `isBooking`); the person's other events are never posted. Studio AutoPilot reads the
  calendar's private address ("Secret address in iCal format"); no Google login
  is stored. The first read only notes what is already there, so connecting it
  never floods the group.
- **Which studio** is found from the email the person booked with, matched to a
  Studio AutoPilot owner, so the post can say "Asha · Mehta Studio (Pro)".
- **The group post** is fixed wording filled from the booking -- no AI:

  > 🎧 New support call
  > Asha Rao · Mehta Studio (Pro)
  > Fri 30 Oct, 3:00–3:20 pm
  > Join: https://meet.google.com/abc-defg-hij

  plus "🔁 moved" and "❌ cancelled", and at 9 am the day's calls when there are any.

## Setting it up

1. **Booking page, once per person (two since 0290).** In each person's Google
   Calendar, Create → **Appointment schedule** (it books into their main
   calendar). On Platform → Support calls → **Google Calendars**, fill that
   person's row: the name studios see on the button, the schedule's booking
   page link, and the main calendar's Settings → **Secret address in iCal
   format**, then **Save**.
   With two booking pages set, Book a support call opens a small chooser
   (one button per person), and each opens Google's page in a new tab. Anyone
   with an iCal address can read that whole calendar, so never share it.
2. **The group bot (VPS).** Back up `/root/ipc/platform/.env`, add
   `WA_BOT_SECRET=` with a value from `openssl rand -hex 32`, then
   `sh deploy/deploy.sh` (never a bare `docker compose up`).
3. **Link a phone.** Platform → Support calls shows a QR: on the phone,
   WhatsApp → Settings → Linked devices → Link a device. For testing your own
   number is fine; for real use a **spare SIM, never the business number**.
   Add that number to the support group, **Pick the group**, switch on **Post
   support calls in the group**, **Save**, then **Send a test** and **Try a
   sample booking**.

## Keeping the number safe from bans

The bot posts only into the one group it is in (and, since 0310 and only when switched on, two messages to whoever booked, below), one post per
event, at least 5 seconds apart with a random pause and a moment of
"typing…", at most 20 an hour and 100 a day (the page; the bot itself stops at
30/150), plain text. It never reads or answers messages and is not shown online.

## The bot messages the person who booked (0310)

Owner, 18 Nov: so their contact and chat are ready on the bot's WhatsApp if a
call is missed. Switch on **Message the person who booked from this number**
(Platform -> Support calls, under the group switch). Then the linked number
sends, from fixed words, never AI, never a link:

1. **When the booking is seen:** "Hi Asha, this is the Studio AutoPilot support
   team. Your support call is booked for Fri 30 Oct, 3:00 pm. If anything
   changes, or you'd like help before then, just reply here."
2. **Ten minutes after the start, only if the ticket has no note yet:** "Hi
   Asha, it's Studio AutoPilot support about your 3:00 pm support call. If we
   couldn't connect, just reply here and we'll help you on WhatsApp."

Two messages a booking at most. A cancel stops what has not gone; a move
moves the check-in. The group post also carries the number (`WhatsApp: +91…`)
and the ticket shows it.

**The number comes from the booking page.** In each appointment schedule's
Booking form, turn on **Phone number** and make it required (a custom question
labelled "WhatsApp number" works too). Google writes the answer into the
event's description and `phoneOf()` reads it; with no number, nothing is sent
and the message list says why.

**Keeping the number safe.** The bot checks WhatsApp knows the number, waits
its 5 s gap and "types" first, refuses any link, and holds its own ceilings for
messages to people: 6 an hour, 20 a day, 3 to one number a week
(`WA_BOT_DM_HOURLY_CAP`, `WA_BOT_DM_DAILY_CAP`). Both messages ask for a reply,
because a chat the person answers is one WhatsApp trusts. It still never reads
or answers anything: you carry the chat on from the phone.

## A missed call (0312)

The owner, 18 Nov: "send new meeting links to the user whose meetings were
missed, so they can rejoin". Nothing guesses whether a call happened: the
after-call group post says "Didn't happen? Open it and tap Missed.", and the
ticket's **They didn't join?** card has **Missed**.

- **Missed** marks the ticket (`missed_at`, Waiting on them) and, when
  **Send a new booking link when a call is missed** is on and they ticked
  WhatsApp, our official number sends `support_call_missed` with their
  first name, the call's time and the booking page of the calendar the call
  came from (else the first one, else `support_call_url`).
- **Once more 24 hours later**, checked as it goes: not if the ticket was
  solved or taken back, or they booked a new call from the same email or
  number since.
- Both count in the per-booking cap, now **6** (booked, reminder, moved,
  cancelled, missed, its nudge).
- When our number cannot send (switch off, no WhatsApp tick, no number), the
  card says why and offers **Send on WhatsApp** from the owner's own phone,
  the words already written, and **Copy**.
- **Not missed** takes it back and stops whatever has not gone.

**The template to make in Meta** (Utility, English, name `support_call_missed`):

> Hi {{1}}, we missed you on your Studio AutoPilot support call ({{2}}). No
> problem, pick a new time that suits you here: {{3}}

Example values: `Asha`, `Fri 23 Oct, 3:00–3:20 pm`,
`https://calendar.app.google/…`.

## Later: messages to the person who booked

Built and switched off. It needs Meta's official WhatsApp API (`WHATSAPP_*` in
`.env`) and four approved utility templates, and a calendar entry carries no
phone number or "remind me on WhatsApp", so today nothing goes to the booker.
When the API exists, add the support team numbers under **Official messages**:
they then also get each alert when the bot cannot post.

Templates (Utility, English), if and when:

- `support_call_booked`: "Hi {{1}}, your Studio AutoPilot support call is confirmed for {{2}}. Join here: {{3}}. Reply STOP to stop these messages."
- `support_call_reminder`: "Hi {{1}}, a reminder that your Studio AutoPilot support call is at {{2}}. Join here: {{3}}. Reply STOP to stop these messages."
- `support_call_cancelled`: "Hi {{1}}, your Studio AutoPilot support call on {{2}} has been cancelled. You can book another from Support call in the app."
- `support_call_team`: "Support call {{1}}: {{2}} from {{3}} on {{4}}. Join: {{5}}"

## The form before the booking (0318)

Signed-in studios no longer go straight to Google Calendar: Book a support call
first asks what it is about, the problem, where, how urgent, their WhatsApp
number, the call's language and an optional screenshot. Sending it opens a
ticket ("Hasn't booked yet"), then shows the booking page. When the booking
comes in from the calendar it joins that ticket (same studio, number or email,
within 7 days), so the brief 75 minutes before is written from their words.
"Something is broken" or "Blocking my work" is posted in the support group at
once. Nothing to set up.

## Tickets and the assistant (0300)

Every booking opens a ticket, and an assistant keeps it so the one person who
takes the calls has almost nothing to write:

1. **75 minutes before the call** it writes a three-line brief from the
   studio's own data (plan and days left, what it has made, how often it is in
   the app, where it got stuck, earlier calls, what they wrote when booking)
   and posts it in the support group with a link to the ticket. With the AI
   down, the plain facts are posted instead.
2. **10 minutes after the call** it posts "How did the call go?" with the link.
3. **On the ticket page** you record one voice note (Hindi or English) or type
   it. Groq's Whisper hears it with the same `AI_API_KEY` as the assistant;
   the AI writes the summary, the type of call, where it stands, the next step
   and a date. Every part can be changed with a tap; a later note adds to the
   first and the ticket is written again from both.
4. **At 9 am** the group post adds how many tickets are open and which steps
   wait on you, late ones marked ⏰.

AI text only ever reaches your own support group, never a studio, and it is
counted against the platform's token budget, not a studio's allowance. Only
booked calls make tickets, and since 0304 so do WhatsApp messages to the official number (below).

## Step 2: follow-ups, bugs, tickets that close themselves, Monday (0301)

- **Message to the studio.** On a ticket with notes, **Write the follow-up for
  me** drafts a short WhatsApp in the call's language (Hinglish if you spoke
  Hindi): thanks, what was done, what is next, and up to two how-to videos,
  each a link that opens the video at once (`/help?play=<key>`). Read it,
  change it, then **Send on WhatsApp** (your own WhatsApp opens with it
  written, to the booking's number, else the studio owner's) or **Copy**.
- **Bugs.** A ticket of type Bug has **Create GitHub issue**: a new issue in
  dev-gwv/platform, filled in with the studio, plan, what happened and a link
  back -- never the studio's phone or email.
- **Tickets that close themselves.** When your note says the studio is to do
  something the app can see (make a project, an invoice, a lead, a shoot day,
  a client, a gallery, add their team, buy their plan), the ticket watches
  for it from the start of the call and, once their data shows it, closes
  itself and says so in the group.
- **Monday from 9 am**, one post: last week's calls, solved (and how many
  closed by themselves), still open, by type, open bugs, the screens studios
  got stuck on, studios that called more than once, and the screen to fix
  first.

### When the official WhatsApp API is connected

Set `WHATSAPP_PHONE_NUMBER_ID` and `WHATSAPP_ACCESS_TOKEN`, switch on
**Official messages**, and get these Utility templates approved in Meta
(English). Then:

- the person who booked gets the confirmation, the reminder an hour before
  and a note if it moves or is cancelled (when they ticked WhatsApp);
- every ticket's follow-up shows **Send from our number**, which sends:
  - `support_call_followup`: "Hi {{1}}, following up on your Studio AutoPilot support call: {{2}}"

  ({{2}} is the drafted message on one line, links included).

## WhatsApp support chat (0304)

Once the official WhatsApp number is connected, studios can write to it about a
problem. The owner lifted 0273's "no written support inbox" rule for this one
door (12 Nov).

1. A studio writes to the official number. The message becomes a **chat
   ticket** (one open ticket per number), matched to the studio by the last ten
   digits of a login's phone or the invoice phone.
2. If **Let the assistant answer studios on WhatsApp** is on, the assistant
   answers how-to questions from the help, in the studio's language, in plain
   text, and asks "Did that fix it?". A short thanks closes the ticket; two
   days of silence closes it too.
3. It hands the ticket to you instead (Waiting on you, one line to the studio
   saying the team will reply, a post in the support group with the link) for:
   a person asked for, money or a payment, a plan change, lost data, something
   broken, anger, two answers that did not help, nothing in the help, 15
   answers in a day, or the switch being off.
4. You reply on the ticket page (**Send on WhatsApp**). Within 24 hours of
   their last message it goes as written; after that WhatsApp only allows the
   `support_call_followup` template, with your words inside it.
5. If the studio books a call, the booking joins the same ticket, so the brief
   and your voice note land on the conversation.

The assistant never changes data, plans or money, and never promises a date
or a fix. To try it: connect the number, point Meta's webhook at
`/webhooks/whatsapp` (it already carries delivery receipts), switch Official
messages and the chat switch on, and send the number a question from another phone.

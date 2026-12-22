# Meta review: WhatsApp and Instagram messages

Owner, 22 Dec: "the Meta approval for WhatsApp and Instagram direct messages ... share the Claude prompt and extension
prompt to execute that, and I'll make the video." Until it is granted, studios are offered **Facebook lead ads only**
(approved 16 Oct). App ID 4492691704338819, business 822350745034082 (verified).

| | WhatsApp | Instagram direct messages |
| --- | --- | --- |
| Does the app do it today? | Yes: connect a number, sync templates, send, receive | Yes, switched off (0342); not yet tried on a real account |
| Can it be submitted now? | Yes, once sections 1 and 2 are done | Yes, once section 4's set-up works on your own account |
| Permissions | `whatsapp_business_messaging`, `whatsapp_business_management` | `instagram_basic`, `instagram_manage_messages` (they lean on `pages_manage_metadata`, `pages_show_list`, `business_management`, already approved) |

**Where the rules come from.** Read on 22 Dec through search extracts of Meta's own pages (the pages themselves could not
be opened from the build machine), so prompt 1 checks them again in the dashboard: one screen recording and one written
explanation for each permission; a recording without an explanation is refused; reviewers do not listen to sound; the app
in English; WhatsApp messaging = our app sending a message to, and receiving one from, a WhatsApp number; WhatsApp
management = a template being made, which may be recorded in WhatsApp Manager when the app does not make templates itself
(ours only syncs them); Instagram = the login, picking the account, granting, then the message feature, after at least one
successful call. The old Access Verification step is no longer asked for.

## 1. Extension prompt: check and prepare (changes nothing in Meta)

> You are helping the owner of Studio AutoPilot prepare a WhatsApp App Review. The owner is signed in to Facebook and to
> Studio AutoPilot in this browser. **Read only:** do not press Submit, Save, Request, Delete, Regenerate or Create, and
> never show a token, secret or password. If a password, passkey or code is asked for, stop and let the owner do it.
>
> 1. Open developers.facebook.com → My Apps → app ID 4492691704338819. Report the app's name, its mode, and whether the
>    use case "Connect with customers through WhatsApp" (or the WhatsApp product) is on it.
> 2. App Review → Permissions and Features. For each, report the access level and any button beside it:
>    `whatsapp_business_messaging`, `whatsapp_business_management`, `instagram_basic`, `instagram_manage_messages`.
> 3. App Review → Requests. Report anything in draft, in review or rejected, with Meta's words.
> 4. WhatsApp → API Setup. Report the business account's name, whether a **test number** exists, whether a real number is
>    added, and how many recipient numbers are saved. Hide all but the last two digits of any phone number.
> 5. Facebook Login for Business → Configurations. Report the names of the configurations and whether one is for
>    **WhatsApp Embedded Signup**.
> 6. On the page where a permission would be requested, copy word for word what Meta asks for each WhatsApp permission
>    (questions, recording rules, test calls). Leave without saving.
> 7. In Studio AutoPilot open Settings → Messaging → WhatsApp. Report which of these shows: "Connect with Facebook", only
>    the number's details form, a connected number, or a line saying it is not on this plan or not set up.
>
> Finish with two lists: **Ready** and **Missing**. Say "could not see" for anything you could not see.

Send that report to Claude before recording: it says which of the steps below still need setting up.

### 1A. The WhatsApp sign-up configuration (once, before recording A)

**Connect with Facebook** on Settings → WhatsApp shows only when the server has `WHATSAPP_CONFIG_ID` (beside `META_APP_ID` and
`META_APP_SECRET`). Without it the page shows only the number's details form, and shot 2 cannot be recorded.

1. If prompt 1 found no configuration for WhatsApp Embedded Signup, make one: Meta app → Facebook Login for Business →
   Configurations → Create, from the **WhatsApp Embedded Signup** template, with `whatsapp_business_management` and
   `whatsapp_business_messaging`. Copy its **configuration ID**. The ID is not a secret; an access token or the app secret is.
2. On the server: back up `/root/ipc/platform/.env`, add `WHATSAPP_CONFIG_ID=<the ID>`, then run `sh deploy/deploy.sh` there.
3. The studio must be on a plan with its own WhatsApp number (or have it switched on under Platform → Studios).
4. Open Settings → WhatsApp: **Connect with Facebook** is there.
5. A number picked in the dialog is registered for sending by our server (`registerNumber`, since 22 Dec). If the app says the
   number has its own PIN, turn off Two-step verification for it in WhatsApp Manager and connect again. This has been tested
   against stand-in answers only, not yet with a real number.

## 2. The WhatsApp video (two recordings, no sound needed)

Before recording: English app, 1440 × 900, notifications off, the demo studio with sample data only, and your **own second
phone** as the customer. Use a WhatsApp number that is connected in Settings → Messaging → WhatsApp. Put each caption on
screen as text, because reviewers do not listen.

**Recording A: `whatsapp_business_messaging` (about 2 minutes)**

| Shot | Show | Caption |
| --- | --- | --- |
| 1 | studioautopilot.in, then sign in | "Studio AutoPilot: software for photography studios" |
| 2 | Settings → Messaging → WhatsApp. Press **Connect with Facebook**, sign in, choose the business and the number, finish. The number shows as connected | "The studio connects its own WhatsApp number and grants access" |
| 3 | The second phone, on screen beside the app: send "Hi, are you free on 12 February?" to that number | "A customer writes to the studio" |
| 4 | **Leads**: the new lead is there. Open it and show the message on its timeline | "Our app receives the message" |
| 5 | On the lead press **Reply with AI**, read the draft, then press **Send from your number** | "The studio answers from our app" |
| 6 | The phone again: the reply has arrived | "The customer receives it in WhatsApp" |

**Recording B: `whatsapp_business_management` (about 90 seconds)**

| Shot | Show | Caption |
| --- | --- | --- |
| 1 | WhatsApp Manager → Message templates → Create. Name `shoot_details`, category Utility, English. Body: `Hello {{1}}, you are booked for {{2}} on {{3}} at {{4}}.` Add sample values and submit | "The studio makes a message template in its own WhatsApp account" |
| 2 | Our app: Settings → Messaging → WhatsApp → **Sync from WhatsApp**. The approved templates are listed | "Our app reads the studio's templates" |
| 3 | A project's Shoots tab → **Message the crew**. Choose a template and show the preview | "The studio uses its template in our app" |

A new template waits for Meta's own check, so make `shoot_details` a day early and create a second one on camera.

## 3. Extension prompt: fill in the WhatsApp request (you press Submit)

Use it after both recordings are ready.

> You are filling in a WhatsApp App Review request for app ID 4492691704338819. The owner is signed in. Fill in only what
> is below. **Do not press the final Submit button**: stop there so the owner can read it and submit. Never show a token,
> secret or password; the owner types any login details. If a question is not covered here, or an answer below does not
> look true, leave it empty and list it.
>
> 1. App Review → Permissions and Features. Add **Advanced access** requests for `whatsapp_business_messaging` and
>    `whatsapp_business_management` only. Add nothing else.
> 2. For `whatsapp_business_messaging` paste:
>    "Studio AutoPilot is software that photography studios use to run their work. A studio connects its own WhatsApp
>    Business number through Embedded Signup. We use whatsapp_business_messaging to receive the messages customers send to
>    that number and show them on the customer's record in the studio's lead list, and to send the replies the studio writes
>    and the approved templates the studio chooses, such as shoot details to its own booked crew. Messages are sent only
>    from the studio's own number, only when the studio sends or schedules them, and are visible only to that studio.
>    Without this permission a studio could not read or answer its WhatsApp enquiries in our app."
>    Attach recording A.
> 3. For `whatsapp_business_management` paste:
>    "We use whatsapp_business_management to read the WhatsApp Business Account a studio connects: its phone number and
>    verified name, and its message templates with their approval status, so the studio can choose an approved template in
>    our app. We also use it to subscribe our app to that account's webhooks so incoming messages and delivery updates
>    arrive. The studio creates its templates in WhatsApp Manager, as the recording shows, and syncs them into our app.
>    Without this permission a studio could not connect its number or use its templates."
>    Attach recording B.
> 4. For how to test: "Sign in at https://studioautopilot.in/login with the reviewer login. Open Settings → Messaging →
>    WhatsApp to see the connection and templates. Open Leads and choose the lead from WhatsApp to see the received message
>    and the reply." Leave the login fields for the owner.
> 5. Stop before Submit. List each field as filled or left empty, and every question you did not answer.

## 4. Instagram messages: built, switched off, ready to record

Built on 22 Dec (0342, `docs/decisions/leads-and-enquiry.md`). Tested against a stand-in for Instagram, **not yet with a real
account**: the first real test is step 5 below.

**Set up once (you, or the extension with prompt 4A)**
1. Meta app → Facebook Login for Business → Settings → Valid OAuth Redirect URIs: add `https://studioautopilot.in/settings/whatsapp`.
2. Meta app → Webhooks → object **Instagram**: callback `https://api.studioautopilot.in/webhooks/meta`, the same verify token as
   lead ads (it is in the server's `.env`; type it yourself, never in a chat), and subscribe to **messages**.
3. Your Instagram must be a **professional account joined to a Facebook Page you manage**. In the Instagram app: Settings →
   Messages and story replies → Message controls → **Connected tools → Allow access to messages** on.
4. Studio AutoPilot → Platform → Studios → your studio → Higher plan features → **Instagram messages** on.
5. Settings → WhatsApp → **Connect Instagram**. Then message that Instagram from another account that has a role on the Meta
   app (until approval Meta delivers only those). A lead must appear. Tell Claude if it does not.

### 4A. Extension prompt: the Meta side

> You are setting up Instagram messages for app ID 4492691704338819. The owner is signed in to Facebook. Do only these steps.
> Never show or copy a token, secret or password. When the verify token is asked for, stop and let the owner type it.
> 1. Facebook Login for Business → Settings → Valid OAuth Redirect URIs. Report what is there. Add
>    `https://studioautopilot.in/settings/whatsapp` without removing anything, and save.
> 2. Webhooks → choose **Instagram**. Report the callback and fields shown. If it is empty, enter
>    `https://api.studioautopilot.in/webhooks/meta`, let the owner type the verify token, verify and save. Subscribe to
>    **messages** only. Do not touch the **Page** webhook: lead ads use it.
> 3. App Review → Permissions and Features. Report the access level of `instagram_basic` and `instagram_manage_messages`,
>    and copy word for word what Meta asks for each. Do not request anything yet.
> 4. App roles → Roles. Report how many testers there are. Do not add anyone.
> Finish with **Done**, **Already there** and **Could not do**.

### 4B. The Instagram video (about 2 minutes, captions on screen, app in English)

| Shot | Show | Caption |
| --- | --- | --- |
| 1 | Sign in to Studio AutoPilot, open Settings → WhatsApp | "The studio opens its settings" |
| 2 | Press **Connect Instagram**. Show the whole Facebook dialog: the Page, the Instagram account, every permission, Continue. Back in the app it says **Connected** with the handle | "The studio connects its own Instagram and grants access" |
| 3 | A second phone, as the customer: send "Hi, are you free on 12 February?" to that Instagram | "A customer sends a direct message" |
| 4 | **Leads**: the new lead with their name. Open it, show the message | "Our app receives it and shows it to the studio" |
| 5 | Type an answer, press **Send on Instagram** | "The studio answers from our app" |
| 6 | The phone: the answer has arrived in Instagram | "The customer receives it in Instagram" |
| 7 | Settings → WhatsApp → **Disconnect** | "The studio can disconnect at any time" |

### 4C. The words to paste (request both, add nothing else)

- `instagram_basic`: "Studio AutoPilot is software photography studios use to run their work. When a studio connects its own
  Instagram professional account, we use instagram_basic to read that account's id and username, so the studio can choose the
  right account and see which one is connected. We also need it as a dependency of instagram_manage_messages."
- `instagram_manage_messages`: "We use instagram_manage_messages to receive the direct messages customers send to the studio's
  own Instagram account, show them on that customer's record in the studio's lead list with the sender's name and username, and
  send the answers the studio writes there within 24 hours. Messages are visible only to that studio's team, are never sent
  automatically, and stop as soon as the studio disconnects. Without it a studio could not answer its Instagram enquiries in our app."
- How to test: "Sign in with the reviewer login, open Settings → WhatsApp to see Connect Instagram. Send a direct message to the
  connected account; it appears in Leads. Open the lead, write an answer and press Send on Instagram."

Fill in the form with prompt 3's rules: the extension fills it, stops before Submit, and you submit.

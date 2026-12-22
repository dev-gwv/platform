# Success Tracker (IPC's course cohorts)

Owner decisions for this area. They carry the same weight as CLAUDE.md: read this file before you change
anything in the Success Tracker, and when the owner gives a new standing instruction here, add it below and
its title to the index in CLAUDE.md.

- **What it is (15 Dec, 0324).** IPC runs paid cohorts ("batches", e.g. "Batch 7 · Wedding Photography
  Mastery"). A batch has missions (weekly live Zoom sessions, 12 by default, the number is the batch's).
  Students see their own progress on their phone; owners and admins run it inside Studio AutoPilot. It is
  built for any studio or coach (company-scoped like everything else, the student app's title per program);
  IPC is the first user. Part 1 is live attendance and points; part 2 (0326) is assignments with an AI check;
  part 4 (0344, 22 Dec) is graduation, certificates, the files clean-up and the weekly view (below);
  WhatsApp reminders through WA Sender (part 3) and a help assistant come later -- until then no screen
  shows "coming soon".

- **Where it lives.** The studio side is `/ai/success`, a card on the AI page (the menu stays fourteen
  lines), gated by the `success_tracker` module: owners and admins by default, nobody else unless given it.
  Tabs **This week · Missions · To check · Students · Settings** (`?tab=`; since 0344 "Overview" is This week);
  every batch, program, mission and student keeps its Edit.
  The student app is public, outside the studio sign-in: `/success` (sign in), `/success/app` (Home),
  `/success/app/missions`, `/success/app/missions/:n`, `/success/app/leaders`, `/success/app/me`,
  `/success/app/certificate`, with its own "Add to Home Screen" manifest (`public/success.webmanifest`);
  and `/c/<code>`, the public page where anyone checks a certificate.

- **Students sign in with their mobile number alone, and any number can join (owner, 15 Dec, 0327):** "For the
  time being, let any number go in. Any number does not have to be tallied with the database." No OTP, no
  password. Each batch has **Settings → Batch → "New students can join by themselves"**, on by default
  (existing batches too). A number already in a running batch signs in as before (in an open batch whether
  paid or not). **A student the list gave no name** (a sheet, a paste or a push of numbers only, kept as
  "Student 2210") **is asked "What is your name?" the first time they sign in**: the name is saved on their
  row (over the list's stand-in only, never over a name a person typed) and Zoom names are matched again.
  The stand-in is the word "Student", with or without four digits; no screen prints it as a person's name
  (Home, the Zoom line, Me, "Message your coach", the leaderboard, a certificate), also on a phone that was
  signed in before the name was asked. A
  number no batch knows (at the plain address only for batches running before 0344; every newer batch by its
  join link, see the next bullet) types **Your name** (first and last, one box, 2-60 letters) and **Join**: it
  becomes a student of that batch's studio, unpaid, shown on Students as **Joined themselves**, where the
  admin can edit the name, mark paid or remove them. Several open running batches → the "Which batch?" picker
  first (program · batch). No open batch → "We could not find this number. Open the join link your coach sent
  you." **Switch it off** and the old rule is back: only numbers on the student list, as paid or seen by Zoom
  at a mission. A removed (archived) student cannot sign in, nor join that batch again. The limits that stay:
  per address 40 tries in 15 minutes (20 until 0344: a join by link is two calls), 8 unknown numbers an hour
  (at eight, a number already counted still goes on to send its name, so people at the name step on one Wi-Fi
  do not shut each other out) and **10 new joins an hour**; per number 10 tries an hour; the reply to an
  unknown number names nobody; the session is a random token kept on the phone, the server keeps only its
  sha-256 (`st_sessions`, 180 days, Sign out ends it at once); a student sees only their own details --
  everyone else is a first name, a last initial and numbers, never a phone or an email; their own number shows
  masked but for the last four digits. A number in two running batches picks one.
- **Every batch has its own join link (22 Dec, 0344).** `/success?j=<code>` (Students → **Copy join link**,
  with its QR; Settings → Batch). **A join link always means its batch**: a student of it goes straight in; a
  number not in it joins it while it is open, even when the number is in another batch; a batch not started
  yet takes nobody; a link replaced by **New link** counts as no link. **The phone keeps a link's code only
  once a sign-in made with it has worked**, and forgets it on Sign out: a link that was only opened changes
  nothing at the plain address, and a link opened just now never falls back to another batch. The plain
  `/success` address keeps taking new numbers only for the batches that were running before 0344
  (`st_batches.bare_join`) -- every new batch is joined by its link, and another studio's batch is never
  offered to a stranger there. With a good link the name step is not counted as an unknown number and an
  address may make 60 new joins an hour (a class on one Wi-Fi). A graduate signs in to a **finished** batch
  too, to fetch the certificate. The switch reads **New students can join by themselves**.
- **A Draft batch closes the app for its students (22 Dec, 0344).** Only a Running or Finished batch lets
  a student in: moved back to Draft (or archived), phones already signed in are turned away too, until it
  runs again. Settings says so before the save ("14 students will not be able to open the app.").

- **1,000 points a mission** by default (12,000 for 12): came to the live 300, stayed till the end 100,
  assignment on time 500 (late = half), up to 100 more for the assignment's quality (part 2). A streak bonus
  exists and is off (0). Every value is in the batch's settings and editable. **Success % = points earned /
  points possible so far**: only missions whose live time has passed count, and assignment points only once
  a mission has an assignment -- so in part 1 someone who came to every live and stayed is at 100%. **The 80% "certificate" line is gone (22 Dec): the
  graduation rule below replaced it**; `certificate_pct` stays in stored settings and is shown and used
  nowhere. A pass nobody scored (a coach pressed Pass, no AI score) has no quality bonus to win or lose, so
  it can still reach 100%. The engine is `packages/domain/src/success.ts`.

- **Stayed till the end = present for at least 80% of the session AND still there when its last 10 minutes
  began** (both numbers editable per batch). The session runs from its live time -- or from when the room
  filled, if the host opened it late -- to **when the room emptied** (0344: at least a fifth of its fullest,
  never fewer than two people, still there; before that it was the last device to leave, so one phone left on
  marked the whole class "left early"), never more than two hours past the planned end. A rejoin counts once;
  time in the waiting room does not count.

- **Attendance comes from Zoom**, two ways that store the same rows: the participants report CSV (Zoom →
  Reports → Usage → Participants; times in the account's time zone, India by default, confirmed in the dialog;
  previewed before Save), or Zoom's API with ZOOM_ACCOUNT_ID / ZOOM_CLIENT_ID / ZOOM_CLIENT_SECRET on the
  server (never in code). **The keys serve only the platform's own studios** (`is_platform_studio`, the
  December audit, 0343) **and any other studio once it is switched on** (0344: Platform → the studio → **Zoom
  attendance**, `success_zoom`, off until then) -- before that any studio could read IPC's Zoom account by
  typing a meeting ID. Everyone else is told, in one sentence and with no key name, to upload the Zoom file.
  **The batch carries the weekly Zoom link** (Settings → Batch → "Paste the Zoom join link"; the meeting ID is
  read from it) and every mission uses it unless it has its own. Saving a new weekly link there also reaches
  the missions that only repeated the old one; a mission given its own link keeps it. The hourly cron
  (`/cron/success`) syncs each mission 30+ minutes after it ended. Matching order: registrant phone →
  student's number; email; a name an admin linked by hand before; the same name when only one student has it;
  else left "to link". "Not a student" (the host, a guest) is remembered for the batch.

- **Attendance is the live's own day** (owner, 22 Dec: "automatically, you should be able to fetch it
  date-wise"). A weekly class keeps one Zoom meeting ID and Zoom answers it with the latest session only, so
  `participantsOn` checks the first join is within 12 hours of the mission's live time and always asks for
  that day's sessions as well (`/past_meetings/{id}/instances`, which needs a meeting-read scope), reading
  each by its own id: an older mission never gets another day's people, and a class that restarted, or a link
  opened again after class, is read whole. With no session that day it says which day Zoom's last one was, and
  saves nothing. One rule for a Zoom read and a file (0344): the session whose first join is within 12 hours
  of the live (parts less than 45 minutes apart are one class); several that day → the one over the planned
  time, else the longest. **A class held at another time that day is scored on its own clock.** So is one held
  early that still ran into its slot (set for 8 pm, held 7 to 9): it counts as held at another time when half
  the room was there, and gone again, 30 minutes or more ahead of the plan -- a room opened early with a few
  people waiting is not that. A save made by a person offers to move the mission to the time the class really
  ran: the file's preview with "Save it and move Mission 9 to 3:05 pm", **Get from Zoom** and **Get it now**
  by asking "Move Mission 9 to 3:05 pm?" once the attendance is in (the cron never moves a mission). The file
  can be uploaded up to 12 hours before the planned time (**Held earlier? Upload the Zoom file**), and is
  saved then only as a class that already ran. A file from another day is refused in a sentence naming both
  days; so is a "Show unique users" export. Dates in a Zoom file are read day-first or month-first per file.

- **Nobody is "missed" before the attendance is in (22 Dec, 0344).** Until then every student was shown
  "Missed", lost the Join button and dropped in success % from the minute a live started. Now, by the clock
  first: from a mission's start until its planned end + 30 minutes a student with no row is **live** and keeps
  the Join link (so does one who already has a row: they may have dropped off and want back in); after that,
  while the mission is not *recorded*, **attendance is being counted** (`pending`). Recorded =
  `st_missions.attendance_source` is set (a Zoom read, a Zoom file, or "everyone else did not come"). A
  recorded mission that still has Zoom names to link keeps unlinked students "being counted" for 48 hours. A
  live that ran **before a student joined** is `before` ("Before you joined"). None of the three counts in
  points possible, the streak or at-risk. A student's own row always counts.

- **Attendance can be marked by hand (22 Dec, 0344).** In the attendance dialog every student is a row; tap it
  for **Came · Left early · Absent**. A hand mark (`st_attendance.by_hand`) is kept by every later Zoom read
  and file, shows "by hand" with Undo, and counts for that student only -- it never turns the rest of the
  class into "missed". **Done · everyone else did not come** is the one button that closes a class by hand.
  **It leaves out students who joined the batch after that class**: they get no row, are not in the button's
  count, read "Joined after this class" in the dialog and "Before you joined" in their app. A Zoom read or
  file onto a class closed by hand changes nobody who holds a hand mark; the dialog asks first, and the
  preview, the toast and **Get from Zoom**'s own sentence count only who came as stored and say how many hand
  marks stayed ("Saved: 6 students came. 4 marks made by hand stayed as they were."; "Zoom is in: 6 students
  came. 4 marks made by hand stayed as they were."). Unplaced Zoom names sit on top under **Who is this?**
  with the likeliest student one tap away, Someone else, Not a student and Don't know (this mission only); a
  link saves at once; a second device linked to a student who already has a row is joined into it, **and each
  name of a joined row can be taken off alone** ("Not theirs": back under Who is this?, or to another
  student), so the student's own time stays and no name is learnt from a joined row. The one taken off is
  named by its place in the row and by its name, so a screen that is out of date cannot take the wrong one: it
  is refused, and the dialog reads the class again by itself. A phone-model name ("Redmi Note 9", "iPhone") is
  never remembered for next week; "Not a student" can be undone. **"Not this student · ask me again" stays
  undone**: the sheet, a push, a paste, a new student or a re-read never gives that name back to the same
  student by itself; only an admin's pick does.

- **The paid list is a Google Sheet**, shared "anyone with the link can view" and read as CSV. **The server's
  Google account reads sheets only for the platform's own studios** (`is_platform_studio`, as with the Zoom
  keys; GOOGLE_SA_EMAIL / GOOGLE_SA_PRIVATE_KEY): their sheet can stay private, shared with the address the
  Student list section shows, and the whole tab is read (any column, 20,000 rows at most). No other studio is
  shown that address or read with it -- one shared account must never read one studio's private sheet for
  another. The admin picks which column is name / phone / email / paid from a preview; saving syncs at once
  and answers in one sentence ("84 students · 5 new · 3 rows skipped (no mobile number) · 1 removed here, left
  out"); Sync upserts students by phone and only ever turns paid on. The paid column is a yes-list (yes, paid,
  success, captured, completed, done, a tick, an amount over 0): any other word is not paid. The same hourly
  cron syncs it.

- **TagMango pushes buyers in through Pabbly (22 Dec, 0344).** TagMango has no list to read; each batch has
  its own address (Settings → Student list → **TagMango / Pabbly**, `POST /webhooks/success/<key>`, with the
  three Pabbly steps written beside it in Pabbly's own names: Trigger "TagMango, New Order"; Action "API by
  Pabbly, Execute API Request", method POST -- "Webhook by Pabbly" only receives; the address as its URL). One
  buyer a call: name, phone, email under any of the usual field names. **The payment's own field says whether
  they paid** (`payment_status`, `transaction_status`, `order_status`: every one sent must be a yes); a bare
  `status` is read only when none of them came (it is often the call's own "success"), and a bare number above
  1 in any of these is a code (200), not an amount. A field that is not a yes adds the student without marking
  them paid; no such field at all means paid. The section shows "Last: 12 min ago · 42 so far" and why the
  last one could not be read. **New address** stops the old one.

- **A removed student stays removed; paid switched off by hand stays off (22 Dec, 0344).** The sheet, a
  paste, the push and self-join all leave a removed student alone (Students → "2 removed · Show" → **Bring
  back**) -- before this the hourly sheet sync brought them back within the hour. The same for a Paid mark
  taken off by hand (`st_members.paid_off_at`), until someone marks them paid again. Removing a student or
  changing their number ends their sign-ins.

- **At risk = missed the last two lives.** Nudge opens WhatsApp (wa.me) with a message and copies it;
  sending through WA Sender comes in part 3.

- **Assignments (15 Dec, 0326; 0325 is an empty claim).** Each mission can carry one weekly assignment, and
  a batch can have monthly ones ("This month" on Home and Missions). An assignment says what to send, the
  proof asked for (photos or screenshots, fewest-most up to 10; a YouTube or Google Drive video link: no /
  if they have one / must; a written answer: no / optional / must) and the checks the AI makes -- plain
  sentences the studio writes, up to twelve, editable at any time. It is made and edited from the mission's
  row on Missions (**Assignment**), monthly ones under **Monthly assignments**; Edit is always there and
  Remove takes the students' photos with it (and says first, when graduation is on, that students who have
  then sent everything get their certificates).
- **The deadline is the live day + the batch's "deadline days" (4 by default, 3/4/5 or any number in Settings
  → Assignments and files), at 11:59 pm India time**, worked out from the live each time (so a moved live
  moves the deadline), unless the assignment is given its own date; a monthly one always has its own. **Nobody
  gets fewer days than the batch gives**: for a student who joined after the live it is never earlier than the
  day they joined + the same days, and an assignment made after its deadline had already passed is due the
  same days after it was made. A weekly one opens once its live has run (or on its own "opens on" date). **On
  time** is the first send's, up to the last second of 11:59 pm; a redo someone asked for keeps it. The help
  email on the batch shows on every assignment unless the assignment names its own.
- **A student sends from the phone**: Add photos / screenshots (camera or gallery, several, made small on
  the phone and taken up to 8 MB each), a YouTube or Google Drive link checked as it is typed (Paste
  button), an optional note, one big Send with its progress. Photos are rows of the app's own `files`
  table, readable only by that student and the studio's Success Tracker people. A send replaces the last
  version (the count of sends is kept) until one has passed; after a pass it is final.
- **A send has limits (22 Dec, 0344).** 40 MB at most in all; 8 sends of one assignment a day; after 5
  tries a coach checks it instead of the AI, and after 20 the assignment takes no more. The AI checks one
  student's assignment 3 times a day and 400 sends a studio a day; past that the send waits for the coach.
- **The AI check** runs on the server after each send, in the background (Claude, the same engine and call
  shape as the quotation reader, a JSON answer): the assignment, its checks and the photos go in; for each
  link only what the server finds -- whether it opens, and for YouTube the title and channel from YouTube's
  oEmbed, for Drive whether it is shared "Anyone with the link". **It never watches a video**, and the app
  says so on the check card. Nothing about the student (name, phone) or anyone else's work is sent; their
  note is quoted as their words, never instructions. Passed and needs-redo stand; **unsure, an unreadable
  answer, an unreachable AI, or no ANTHROPIC_API_KEY on the server → "Waiting for your check"** for a
  mentor. A check that died with the process is run again by the hourly cron.
- **Only a pass earns**: on time 500 (late half), plus the quality bonus (up to 100) scaled from the 0-10
  score. An assignment counts in what is possible once it is due, or sooner once passed, so sending early
  never lowers anyone's %. **Nothing closes at the deadline**: a late send is still taken and still counts
  for graduating, so the admin's screens say "was due Thu 24 Dec", never "closed".
- **"To check"** (a tab on `/ai/success`, its count on the tab, This week's **Checked** step and **Needs
  you**) lists what waits for a mentor, photos large, links with what the server found, the AI's note on
  each check, then **Pass** (with an optional 0-10 score) or **Ask to redo** (a note the student reads) and
  **Check again with AI** (only for a send that waits or was sent back, and never once its files are gone).
  A mentor's decision overrides the AI's and the student sees **"Coach <first name> confirmed"** -- to a
  student the person is always "your coach" (0344), never "mentor". The queue comes 30 at a time, with a chip
  for each mission that has something waiting. A Missions row says it in one sentence ("8 came · 7 of 14 sent
  · due Thu") with **Attendance** and **Assignment** beside it.
- **Part 3 seam**: `st_assignment_pending(assignment)` (server-only; `pendingForAssignment` in
  `modules/success/work.ts`) lists who has not sent or must redo, with phone and first name, for the
  WhatsApp reminders. It is on no route and never reaches a student.
- **Every mission carries an assignment, and it takes any file or link** (owner, 15 Dec: "option to
  upload any file or upload any link"; 0332). A mission gets "Mission N assignment" the moment it is
  made (trigger `st_default_assignment`, `auto = true`): photos, screenshots or a PDF (up to 10, 8 MB
  each), a link -- YouTube, Google Drive or **any public page** (`videoLink` kind `'web'`, never
  fetched by the server; localhost, IPs and logins in a link are refused) -- and a note. An admin who
  writes the mission's own assignment replaces the automatic one while nobody has sent to it; an
  edit makes it theirs. A video or other file goes in as a Drive link.
- **A course already halfway starts where it is** (owner, 15 Dec: "today was mission 8 ... it has to
  start from mission 8"; 0332). New batch takes **From mission / To mission**; Missions tab →
  **Change the dates** sets "mission 8 live on 15 Dec, weekly to 12". Missions with attendance or
  sent work are never moved; missions outside the range go; `mission_count` follows.
- **Points are on the student's screen** (owner, 15 Dec: "reward points are not there"). Home's first card
  shows **Points** and **Live classes** as two big figures under the journey ring, and a **How you earn
  points** row that opens the batch's numbers (live 300, till the end +100, assignment on time 500 / late 250,
  quality up to +100); each mission page says what that mission earned in one line. (Since 0344 the four tiles
  and the always-open card became this, so Home is four blocks -- owner, 22 Dec: "make sure the system does
  not look cluttered". Points must stay on Home, in every state: also when a certificate has been taken back.)

## Graduation, certificates and files (owner, 22 Dec, 0344)

"Once they upload all the assignment, they will be graduated. They will be given certificates. They can
download their certificates. All kinds of customization ... The assignment can be auto-deleted after 7 days
so that we can free up the space ... Make sure the system does not look cluttered."

- **To graduate, send every assignment.** That is the default and the owner's sentence
  (`settings.graduation`, `packages/domain/src/success-graduation.ts`): `work: 'sent'` = sent and not waiting
  on a send-again (`'passed'` asks for a pass); every assignment of the batch counts, weekly and monthly.
  Settings → Points and graduation holds the rule as a sentence, **Counts** (Sent / Passed), **Only students
  on the paid list** (off by default -- the owner's sentence has no condition, and on 15 Dec any number was
  let in) and **Give certificates by themselves** (on); behind More: may miss (0-5) and attendance needed.
  Where Counts is Passed, the student's line tells what is theirs to do from what is the coach's: "2 to send
  · 1 being checked", then "All sent. 2 assignments are being checked." -- never "to graduate" for work that
  only waits. With attendance asked, while the last class is still being counted: "All sent. Your
  certificate comes once the last class's attendance is counted."
- **A certificate is given by itself only when all of this holds**: the work is done; no send that counts is
  still with the AI (the certificate comes with its answer, so nobody celebrates seconds before a "send it
  again"); **the course has run** (every mission the batch plans is made and its live is over, or the batch is
  Finished -- a coach who adds missions week by week does not graduate a student after mission 1); attendance,
  when asked, is in for every mission **and the last class counts for that student** (none of their classes
  still on, or still "being counted") -- in a Finished batch too, which stops waiting only for a class nobody
  ever recorded; the student is paid, when that is asked; and **the studio has looked at and saved the
  certificate once** (an unsigned default never goes out).
- **Given once, kept.** `st_issue_certificate` (0344); a later send-again, a removed mission or a changed
  rule never takes one back. Only an admin does (**Take back**, with a reason) and gives it back; a
  taken-back certificate is its own stage, never "ready". Anything an admin does that would give
  certificates at once says so first, with the count (a Settings save, **Mark the batch finished** on This
  week, marking a waiting student paid, **Give their certificates**, which asks "all 5 / only the 3 paid");
  removing a mission or an assignment says it in a sentence. "Mark Riya paid and give the certificate?" is
  asked only when being paid is all that is left (the certificate is saved and they go out by themselves).
- **The certificate** is drawn in the browser (`features/success/certificate/`) from the batch's own design:
  three looks (Classic, Modern, Royal), eight colours or the studio's own, title, the two lines around the
  name, who signs (name, title, signature picture), logo, seal and its word, the check QR. Settings →
  Certificate shows it live beside the form. Number per studio from the program's initials (`WPM-0042`); a
  random ten-letter code; the name as printed (a name typed all in capitals or all in small letters gets its
  capitals). **A printed name is words only**: 2 to 60 letters of any script with their marks, spaces, and a
  dot, an apostrophe (' or ’) or a hyphen between them -- no digits, emoji, brackets or commas, and nothing
  that cannot be seen (a joiner is kept only where a script spells with one). The name typed at sign-in is
  held to the same rule and gets its capitals the same way, and so is a name an admin types (Fix name, Give
  certificate: "Type the student's own name, in letters only"). Its own fonts ship with the app (`public/fonts/certificate`, open licence): **a
  certificate is never saved in a fallback font** -- if they will not load the page says "Try again". A name
  in another script is drawn in the serif style.
- **The student**: Home's ring is the way to graduating ("7 of 12 · 5 assignments to graduate"; where an
  assignment counts only once it has passed and everything is sent: "All sent. 2 assignments are being
  checked.", never "to graduate"); the first time they open the certificate they confirm their name and may
  change the spelling **once** (the old one is kept; an admin can change it any time); then **Save to phone**
  (the picture), **Share** and "PDF for printing". **A certificate still printed without a real name**
  ("Student 2210": given before the student was ever asked) is named by the student before it is shown, the
  first time they open it. That is free -- not their one change -- and the same placeholder on their row gets
  the name too. A full-screen "You graduated!" shows once. While everything is sent but the certificate
  waits, the same sentence shows on Home, the Certificate page and Me, with **Message your coach** (WhatsApp
  to the batch's help number, else its help email) -- a student is never told about payment.
- **Anyone can check a certificate** at `/c/<code>` (the QR printed on it): the certificate, the name,
  program, batch, date and number, and Save; taken back → "This certificate is no longer valid." Nothing else
  about the student is ever sent there.
- **The admin**: Students shows each student's bar ("9 of 12 sent") and stage (Graduated · Ready · 1 to go ·
  On the way · Behind · Taken back) with **Filter** chips; the drawer holds the certificate (Issue, Download
  PDF, Fix name, Take back / Give back); the Graduated filter adds **Download all certificates** (one PDF, a
  page each) and **Export**. A design change shows on every certificate of the batch, including ones already
  given, and the save says so.
- **Photos and files are removed 7 days after a send passes** (`settings.keep_files_days`: 3 / 7 / 14 / 30
  / Never; `st_purge_files` on the hourly tick). A send still waiting -- for a check, or for the student to
  send it again -- keeps its files until that happens, 30 days at most, so a coach's "photo 3 is dark" never
  points at photos that are gone. The send, its result, its points and "3 photos · removed on 29 Dec" stay.
  A send that goes away for any reason takes its files with it (a trigger; before 0344 a removed mission
  left them in the database for ever). Work decided before the release started its days on the release.
- **This week** is the admin's first tab: one card for the current mission with four steps (Live class ·
  Attendance · Assignment · Checked), each a sentence and at most one button, the one that needs them amber;
  a "Next: Mission 10 …" line that turns amber only when something is missing; **Needs you** (from
  `overview.needs`, the first four); one Graduation line. Once the course has run the card says so and
  offers **Give certificates** and **Mark the batch finished**. The header is the batch switcher and
  "Mission 9 of 12", nothing else. Settings is a five-line rail: Batch · Student list · Assignments and
  files · Points and graduation · Certificate; leaving it (another tab, another batch) with something typed
  and not saved asks "Leave without saving?" first.
- **Old and new together.** The website updates before the API: the student app sends `X-Success-Client: 2`
  (`?client=2` on a retry that cannot carry the header) and without it `/public/success/me` answers in the old
  words; the new screens treat an empty `graduation.rule` as "server not updated yet" and show no ring, no
  certificate and no new settings.
- **Not built yet, on purpose**: Hindi for the student app; an offline shell; thumbnails kept after the
  files go; uploads that resume; WhatsApp reminders through WA Sender; a studio's own Zoom connection; one
  certificate date for a whole batch.

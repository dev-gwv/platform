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
  part 3 (0349, 26 Dec) is WhatsApp reminders from the studio's own number (its own section at the end);
  a help assistant comes later -- until then no screen shows "coming soon".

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
  row (over the list's stand-in only, never over a name a person typed), on a certificate of theirs that
  still reads the stand-in (taken back or not, without using up their one correction), and Zoom names are
  matched again. The stand-in is the word "Student", with or without four digits, and **it is nobody's
  name**: no screen greets, lists or reads it out as one (Home, the Zoom line, Me, "Message your coach", the
  leaderboard, a WhatsApp nudge -- which opens "Hi," and counts such students in the group message instead of
  naming them), also on a phone that was signed in before the name was asked; the admin's own screens show
  it as the list wrote it, since that is how the row is found. **No certificate is made under it**:
  `st_issue_certificate` gives none, **Give their certificates** passes the student over, and giving one by
  hand asks for the name first ("This student has no name yet. Type the name to print on the certificate.").
  Such a student who has finished reads **Ready** with "has no name yet", on Students and under Needs you.
  A certificate that already reads the stand-in is real, and its check page says so, but lists and draws no
  name until the student or an admin gives one. A
  number no batch knows (at the plain address only for batches running before 0344; every newer batch by its
  join link, see the next bullet) types **Your name** (first and last, one box, 2-60 letters) and **Join**: it
  becomes a student of that batch's studio, unpaid, shown on Students as **Joined themselves**, where the
  admin can edit the name, mark paid or remove them. Several open running batches → the "Which batch?" picker
  first (program · batch). No open batch → "We could not find this number. Open the join link your coach sent
  you." **Switch it off** and the old rule is back: only numbers on the student list, as paid or seen by Zoom
  at a mission. A removed (archived) student cannot sign in, nor join that batch again. **Nobody in a live
  class is ever turned away** (see "Hundreds at once" at the end); the reply to an
  unknown number names nobody; the session is a random token kept on the phone, the server keeps only its
  sha-256 (`st_sessions`, 180 days, Sign out ends it at once); a student sees only their own details --
  everyone else is a first name, a last initial and numbers, never a phone or an email; their own number shows
  masked but for the last four digits. A number in two running batches picks one.
- **Every batch has its own join link (22 Dec, 0344).** `/success?j=<code>` (Students → **Copy join link**,
  with its QR; Settings → Batch). **A join link always means its batch**: a student of it goes straight in; a
  number not in it joins it while it is open, even when the number is in another batch; a batch not started
  yet takes nobody. **A link whose batch is gone says so** (the batch was archived, or **New link** replaced
  it): "This link no longer works. Ask your coach for the new one.", and no number is taken under it -- it is
  never the plain address by another name, where a graduate of the archived batch was offered "You are
  joining Batch 7". Its one button, **Already a student? Sign in**, is a sign-in and nothing more: a number
  no batch knows is told "We could not find this number. Ask your coach for the new link." **The phone keeps
  a link's code only once a sign-in made with it has worked**, and forgets it on Sign out: a link that was
  only opened changes nothing at the plain address, and a link opened just now never falls back to another
  batch (a remembered code that has since died counts as no code). The plain
  `/success` address keeps taking new numbers only for the batches that were running before 0344
  (`st_batches.bare_join`) -- every new batch is joined by its link, and another studio's batch is never
  offered to a stranger there. A graduate signs in to a **finished** batch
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
  each by its own id and keeping them apart (`sessionsOn`): an older mission never gets another day's people.
  With no session that day it says which day Zoom's last one was, and saves nothing. One rule for a Zoom read
  and a file (0344, `success-sessions.ts`): the sessions whose first join is within 12 hours of the live (in a
  file, the room empty for 45 minutes begins another session; from Zoom, each opening of the link is one);
  several that day → the one over the planned time, else the longest. **Another session is part of the class
  only as the same class picked up again**: less than 45 minutes apart, mostly the same people (two in three),
  and inside the slot -- a later one began before the planned end, an earlier one ran past the planned start.
  So a class that restarted when the host's connection dropped is read whole, and **a Zoom session that ended
  before the planned start is not the class**, whoever was in it: a doubts session at 7 before an 8 pm class,
  or another batch's class on the same link, used to stretch the class and mark everyone who came on time
  "left early". **A class held at another time that day is scored on its own clock.** So is one held early
  that still ran into its slot (set for 8 pm, held 7 to 9): it counts as held at another time when most of the
  room (four in five of its fullest) was there 30 minutes or more ahead of the plan and half of it had gone 30
  minutes or more before the planned end -- a room opened early with people waiting is not that, even when
  half the class waits and the class then ends early. A save made by a person offers to move the mission to
  the time the class really ran: the file's preview with "Save it and move Mission 9 to 3:05 pm", **Get from
  Zoom** and **Get it now** by asking "Move Mission 9 to 3:05 pm?" once the attendance is in (the cron never
  moves a mission). The file can be uploaded up to 12 hours before the planned time (**Held earlier? Upload
  the Zoom file**), and is saved then only as a class that already ran. A file from another day is refused in
  a sentence naming both days; so is a "Show unique users" export. Dates in a Zoom file are read day-first or
  month-first per file.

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
  file onto a class closed by hand changes nobody who holds a hand mark; the dialog asks first, and the toast
  after a file is saved and **Get from Zoom**'s own sentence count the class as it is stored -- a student
  marked by hand whom Zoom never saw included -- and say how many hand marks stayed ("Saved: 6 students came.
  4 marks made by hand stayed as they were."; "Zoom is in: 6 students came. 4 marks made by hand stayed as
  they were."). **A hand mark stays with its student**: when the Zoom name on their row is taken off them or
  given to someone else (a device linked by mistake), only what Zoom saw goes, and the student keeps a row
  that holds the mark alone until someone presses Undo. Unplaced Zoom names sit on top under **Who is this?**
  with the likeliest student one tap away, Someone else, Not a student and Don't know (this mission only); a
  link saves at once; a second device linked to a student who already has a row is joined into it, **and each
  name of a joined row can be taken off alone** ("Not theirs": back under Who is this?, or to another
  student), so the student's own time stays and no name is learnt from a joined row. The one taken off is
  named by its place in the row and by its name, so a screen that is out of date cannot take the wrong one: it
  is refused, and the dialog reads the class again by itself. A name just taken off shows at once, marked
  "Saving…", with nothing to press until the class has been read again (it has no row of its own on the server
  before that). A phone-model name ("Redmi Note 9", "iPhone") is never remembered for next week; "Not a
  student" can be undone. **"Not this student · ask me again" stays undone**: the sheet, a push, a paste, a
  new student or a re-read never gives that name back to the same student by itself; only an admin's pick
  does. The "no" is kept for the very person the row stands for (their email, else the name they showed), so
  it is never said to another student's device of the same name.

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
  they paid** (`payment_status`, `transaction_status`: every one sent must be a yes); a bare `status` is read
  only when neither came (it is often the call's own "success"). `order_status` is the order's stage, not the
  payment's result: beside those it counts only against the buyer, when it says the money did not come
  (failed, cancelled, refunded, pending, on hold…) -- "paid" with an order "confirmed" is paid -- and it
  decides by itself only when nothing else came. A bare number above 1 in any of these is a code (200), not
  an amount. A field that is not a yes adds the student without marking
  them paid; no such field at all means paid. The section shows "Last: 12 min ago · 42 so far" and why the
  last one could not be read. **New address** stops the old one.

- **A removed student stays removed; paid switched off by hand stays off (22 Dec, 0344).** The sheet, a
  paste, the push and self-join all leave a removed student alone (Students → "2 removed · Show" → **Bring
  back**) -- before this the hourly sheet sync brought them back within the hour. The same for a Paid mark
  taken off by hand (`st_members.paid_off_at`), until someone marks them paid again. Removing a student or
  changing their number ends their sign-ins.

- **At risk = missed the last two lives.** Nudge opens WhatsApp (wa.me) with a message and copies it, as it
  always has; since 0349 a studio whose own number is connected can also send it from that number, to one
  student or to all of them (WhatsApp reminders, at the end). The message speaks of a recording only when a
  class they missed has a recording link ("A recording is waiting in your app"; else "Your app has what comes
  next").

- **Assignments (15 Dec, 0326; 0325 is an empty claim).** Each mission can carry one weekly assignment, and
  a batch can have monthly ones ("This month" on Home and Missions). An assignment says what to send, the
  proof asked for (photos or screenshots, fewest-most up to 10; a YouTube or Google Drive video link: no /
  if they have one / must; a written answer: no / optional / must) and the checks the AI makes -- plain
  sentences the studio writes, up to twelve, editable at any time. It is made and edited from the mission's
  row on Missions (**Assignment**), monthly ones under **Monthly assignments**; Edit is always there and
  Remove takes the students' photos with it (and says first that students who have then sent everything get
  their certificates -- only when one could really go out by itself: the course has run, the certificate is
  saved and certificates are given by themselves; `certificatesGoOut`).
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
  student the person is always "your coach" (0344), never "mentor". The AI's box holds only what the AI said:
  a score a coach gave shows with their name ("Asha decided on 22 Dec · 8/10"), and "…so this one waits for
  you" is said only while the send waits; a decided send never tells the student "Your coach will check this
  one." The queue comes 30 at a time, with a chip
  for each mission that has something waiting. A Missions row says it in one sentence ("8 came · 7 of 14 sent
  · due Thu") with **Attendance** and **Assignment** beside it.
- **Part 3 seam**: `st_assignment_pending(assignment)` (server-only; `pendingForAssignment` in
  `modules/success/work.ts`) lists who has not sent or must redo, with phone and first name. Since 0349 the
  WhatsApp reminders use it: they take who is pending and whether it is a first send or a send-again from it,
  and read the rest (the full name, paid, their join day, the number) from the student's own row -- its
  `first_name` would greet a stand-in as "Student". 0349 does not change it, nor any function of 0324, 0326,
  0327 or 0344 (the tracker's database test runs those files again last). The list never reaches a student.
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
  certificate comes once the last class's attendance is counted." Where the batch lets an assignment be
  missed and one is still open and unsent, "All sent" is never said (Home's next step under it reads "Send
  Mission 3's assignment"): "You have sent enough. …" and "2 assignments are being checked."
- **A certificate is given by itself only when all of this holds**: the work is done; no send that counts is
  still with the AI (the certificate comes with its answer, so nobody celebrates seconds before a "send it
  again"); **the course has run** (every mission the batch plans is made and its live is over, or the batch is
  Finished -- a coach who adds missions week by week does not graduate a student after mission 1); attendance,
  when asked, is in for every mission **and the last class counts for that student** (none of their classes
  still on, or still "being counted"). **A Finished batch waits too: 48 hours from the end of a class that
  has run and has no attendance saved**, and only then lets that class go -- "never recorded" and "not
  recorded yet" look the same on the evening of the class, and marking the batch finished that evening gave a
  certificate to a student below the bar (a class still to come when the batch was marked finished is not
  waited for); **the student has a name of their own**, not the list's stand-in; the student is paid, when
  that is asked; and **the studio has looked at and saved the certificate once** (an unsigned default never
  goes out). **The admin is told while a certificate waits only for attendance** (`stMember.counting`,
  `overview.graduation.counting`): the student reads **Waits for attendance** on Students ("Everything is
  sent. The certificate waits for the last class's attendance to be counted." in the drawer), and the "course
  has ended" card counts them apart ("1 waits for the last class's attendance"), never as "still to send".
- **Given once, kept.** `st_issue_certificate` (0344); a later send-again, a removed mission or a changed rule
  never takes one back. Only an admin does (**Take back**, with a reason) and gives it back; the drawer says
  when it was taken back, by whom and why, so the next admin reads it before giving it back; a taken-back
  certificate is its own stage, never "ready". Anything an admin does that would give certificates at once
  says so first, with the count (a Settings save, **Mark the batch finished** on This week, marking a waiting
  student paid, **Give their certificates**, which asks "all 5 / only the 3 paid"); removing a mission or an
  assignment says it in a sentence, when one would really be given. "Mark Riya paid and give the certificate?"
  is asked only when being paid is all that is left (the certificate is saved and they go out by themselves).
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
  the name too. **Only the list's stand-in is replaced for free**: any other name, also one a coach wrote that
  the box itself would not take ("Ravi Kumar 2", "Kiran (Pune)"), is a name -- changing it is the one
  correction, the old one is kept for the coach, and the coach's list is not touched. A full-screen "You
  graduated!" shows once. While everything is sent but the certificate waits, the same sentence shows on Home,
  the Certificate page and Me, with **Message your coach** (WhatsApp to the batch's help number, else its help
  email) -- a student is never told about payment.
- **Anyone can check a certificate** at `/c/<code>` (the QR printed on it): the certificate, the name,
  program, batch, date and number, and Save; taken back → "This certificate is no longer valid." Nothing else
  about the student is ever sent there (why it was taken back, and by whom, is for the studio alone).
- **The admin**: Students shows each student's bar ("9 of 12 sent") and stage (Graduated · Ready · 1 to go ·
  On the way · Waits for attendance · Behind · Taken back) with **Filter** chips (the stages, **Not paid**
  and, once someone did, **Joined themselves**: "See who" under Needs you opens those two together, the
  students who joined by themselves and are still to be marked paid, not the whole Not paid list); the drawer
  holds the certificate (Issue, Download PDF, Fix name, Take back / Give back); the Graduated filter adds
  **Download all certificates** (one PDF, a page each) and **Export**. Removing a student closes that
  student's drawer only, never one opened meanwhile. A design change shows on every certificate of the batch,
  including ones already given, and the save says so.
- **Photos and files are removed 7 days after a send passes** (`settings.keep_files_days`: 3 / 7 / 14 / 30
  / Never; `st_purge_files` on the hourly tick). A send still waiting -- for a check, or for the student to
  send it again -- keeps its files until that happens, 30 days at most, so a coach's "photo 3 is dark" never
  points at photos that are gone. The send, its result, its points and "3 photos · removed on 29 Dec" stay.
  A send that goes away for any reason takes its files with it (a trigger; before 0344 a removed mission
  left them in the database for ever). Work decided before the release started its days on the release.
- **This week** is the admin's first tab: one card for the current mission with four steps (Live class ·
  Attendance · Assignment · Checked), each a sentence and at most one button, the one that needs them amber;
  a "Next: Mission 10 …" line that turns amber only when something is missing; **Needs you** (from
  `overview.needs`, the first four); one Graduation line. Since 0349 whichever line names today's class also
  carries the outline button **Remind everyone**, for a studio whose own number is connected (WhatsApp
  reminders, below). Once the course has run the card says so and
  offers **Give certificates** and **Mark the batch finished**. The header is the batch switcher and
  "Mission 9 of 12", nothing else; **New batch** starts on the program of the batch that is open. Settings is
  a five-line rail: Batch · Student list · Assignments and files · Points and graduation · Certificate.
  **What is typed in a section and not saved is kept on the device** (per person, batch and section:
  `useDraft` in `admin/settings/frame.tsx`, over `shared/hooks/use-form-draft`; the designer's uploaded logo
  and signature included): a menu link, the browser's Back, a refresh or a closed tab loses nothing, and the
  section says "We brought back what you were typing" with **Start fresh**. Only the boxes that were typed
  are kept, and they are put back over the server's form as it is by then; a box follows the server until it
  is typed in -- so a section's Save never writes back what someone else changed meanwhile. The rail marks a
  section that holds some ("Not saved"), and another tab or another batch still asks "Leave without saving?"
  first, naming the sections, so nobody walks away thinking a change took effect.
- **Old and new together.** The website updates before the API: the student app sends `X-Success-Client: 2`
  (`?client=2` on a retry that cannot carry the header) and without it `/public/success/me` answers in the old
  words; the new screens treat an empty `graduation.rule` as "server not updated yet" and show no ring, no
  certificate and no new settings. **The same for what the device kept**: the app keeps what it has read
  across releases and puts it back as it was kept (`shared/api/persist-cache.ts`), so a copy from the build
  before has none of the new fields and broke the tracker ("This screen hit a problem"). `CACHE_FORMAT` was
  bumped to `v3` for this release, and every tracker query hands what the cache holds through its contract
  again (`asRead` in `features/success/api.ts`), so a missing field gets the default an older server's
  answer gets. A tracker query added later does the same; a field added without a default needs a new
  `CACHE_FORMAT`.
- **Not built yet, on purpose**: Hindi for the student app; an offline shell; thumbnails kept after the
  files go; uploads that resume; a studio's own Zoom connection; one certificate date for a whole batch.
  (WhatsApp reminders are built since 0349; what they leave out is the last bullet of their section below.)

## WhatsApp reminders (part 3, 0349)

Owner, 26 Dec: "Build student reminders". The studio's own WhatsApp number writes to the students of a batch,
one message at a time. **Every wa.me button and "Copy for the group" stays exactly as it was**: this is one
more way to send, never the only one.

- **Only from the studio's own number, and only a WasenderAPI one** (Settings → Messaging · WhatsApp, 0346).
  A studio on Meta's official number, or whose plan has ended, sees nothing new. A studio with no
  number sees one line in Settings → Batch, "Reminders go from your studio's own WhatsApp number.", with a
  solid **Connect your WhatsApp number**, and nothing else.
- **Three reminders, in our words until the studio changes them** (`packages/domain/src/success-reminders.ts`; the assignment and
  at-risk ones say the same sentences as the wa.me buttons). **Class**: to the batch's students, "Hi Priya, Mission 9 ·
  Albums that sell is today at 8 pm.", then the Zoom link (the mission's own, else the batch's) and the app,
  each on a line of its own. **Assignment**: to whoever has not sent it or was asked to send it again, never
  for one that is not open yet; each student is told THEIR OWN deadline, and the link opens that assignment's
  Send page. **At risk**: to a student with no certificate who missed the last two live classes; it speaks of
  a recording only when one of those two classes has one. A stand-in name is never greeted ("Hi,"); every
  time and day is India time; a link ends its own line with nothing after it (a full stop after a Zoom link
  travels with it); never a word about payment; "your coach", never "mentor".
- **The words are the studio's to change, in English or हिन्दी** (0352; owner, 28 Dec: "Add Hindi and let me edit
  the reminder wording"). **Edit the words** opens one window from two places: Settings → Batch → WhatsApp
  reminders, and beside the message read before Send. Four messages (Live class, Assignment, Send again, Missed
  two), each with the details it can carry as chips and what a student gets below. Per batch, each language
  keeping its own text (`st_batches.reminder_words`, a column of its own; a new batch copied from another takes
  them along); **Use our words** goes back. Words with a detail that message cannot carry are refused, never
  sent half filled. A change goes into whatever still waits. The way to stop is always added and cannot be
  taken out, and "स्टॉप" or "बंद करो" stops them too. Once the studio has changed a message, its by-hand
  WhatsApp button says the same; until then that button keeps the words it always had. "Copy for the group"
  and the drawer's list of work to go stay in English.
- **Pressed.** On **Who has not sent** and **At risk**: a solid button whose number is the rows not yet on the
  way or reminded today ("Send to all 7 from your number", then "Send to the 4 not yet reminded from
  your number"); once nobody is
  left, nothing waits and nothing failed it reads "All reminded today". On This week: **Remind everyone**, an outline button (never amber), on whichever line names TODAY's
  class (India day) that has not started -- the "Next: Mission N" line, or the Live class step when the
  card's own mission is today's. It opens the sheet "Remind everyone · Mission 10". **Before anything goes
  the admin reads** the exact message the first student gets, "N messages, one every <the studio's own
  pause> seconds; the last about 4:12 pm", and one sentence on anybody left out, all worked out on the
  server; then **Send**. After it: "3 sent · 2 on the way · 1 did not go" and **Stop the rest**
  (of that class, that assignment or that list only). A row reads
  "On the way" while it waits, "Reminded today" once sent, "Did not go: <why>" when it failed, and keeps its
  own WhatsApp button. A student who no longer needs the reminder is on no row and in no count.
- **By themselves, per batch, OFF until switched on.** Settings → Batch → **WhatsApp reminders** has three
  switches: **Before the live class** · **The day before a mission is due** · **After two missed classes**
  (`st_batches.reminders`). **A batch copied from another starts with all three off.** Switching one off
  cancels that batch's waiting reminders of that kind that went by themselves. Each one that goes by itself
  ends, on a line of its own, "Reply STOP to stop these messages."
  - *Before the live class*: from 3 hours before it (never before 8 am India time), not in its last 30 minutes.
  - *The day before an assignment is due*: the India day before THE STUDENT'S OWN deadline, from 10 am.
  - *After two missed classes*: once per run of misses (the last two classes missed, the one before not, or
    none before), from 10 am of the India day after the last missed class, and only while that class is the
    batch's latest one that has run. Never while either missed class still has Zoom names to link (the
    student may have been there), nor when the batch has no live class still to come.
- **Who gets one.** Every kind, pressed too: not removed, has a number, has not stopped them, and **could sign
  in today** (the batch lets anyone join, or they are paid, or Zoom saw them, or they hold a certificate) --
  nobody is sent a class's Zoom link and an app they cannot open. The rest come back to the admin as "Cannot
  open the app yet"; the student is told nothing. **By itself, also**: paid, or seen by Zoom at a class, or
  signed in to the app and not a student who joined by themselves -- a number somebody typed on a join link
  never gets a message nobody pressed for.
- **8 am to 9 pm by themselves.** They are lined up 8 am-8 pm and sent 8 am-9 pm India time. **A press goes at
  any hour for the two hours after it**; what still waits then keeps to 8 am-9 pm and is dropped six hours
  after the press.
- **300 a press, 500 a studio a day, two assignment reminders a number a day** (`REMINDER_LIMITS`; the day is
  India's, and class and at-risk reminders are not counted in the two). Only as many as can leave before they
  run out are lined up ("Would not reach them in time"). **Everything left out is said, with its number and
  reason; nothing is silently dropped**: after a press in the sheet, by themselves under the switches ("40
  were not reminded today: the day's limit of 500 was reached.").
- **One at a time, last in line.** They go on the studio's shared pause (`company_whatsapp.next_send_at`) as
  the last step of the five-second timer, **after crew messages and follow-ups, which they never hold up**
  (a tick takes at most 20 reminders, or about ten seconds of them). Of a studio's waiting reminders, the one
  that runs out soonest goes first.
- **Never twice a day for the same thing.** One row per student and key (`unique (member_id, dedupe_key)`),
  and a press and the scheduler both leave out a student who already has a reminder of that kind about the
  same thing (class: the mission; assignment: the assignment; at risk: the batch) made the same India day
  that waits, went or failed ("already reminded today"). A class that is moved is a new thing to say:
  everyone is told the new time. A press after **Stop the rest**, or after reminders were not sent in time,
  lines the same students up again; the scheduler never does, so Stop holds.
- **Looked at again the moment it goes, and the words are made again then**, from the mission, assignment,
  batch and student as they are (what was stored when it was lined up is only the preview; a corrected Zoom
  link or a new join link is what the student gets). It is not sent when the student is removed, has stopped
  reminders or has no number; the batch is not Running; the class moved or has started; the mission or
  assignment is gone; the assignment was sent meanwhile; the student is no longer at risk or holds a
  certificate; or, for one that went by itself, the switch is now off.
- **Never sent late.** Every reminder has an end (`expires_at`). By itself: a class reminder ends at the
  class's start, an assignment one at the student's own deadline, an at-risk one after 24 hours. Pressed: six
  hours after the press, and for a class never later than its start. Past its end it is skipped, "Not sent in
  time".
- **A student can say STOP, and the admin can stop them for one student.** A reply of at most four words
  whose first is stop or unsubscribe (any case, punctuation ignored) stops reminders to that number in that
  studio: every row of that number, removed ones too, so the next batch does not start again. The student's
  drawer has **No WhatsApp reminders**, which sets or lifts it on every row of that number and reads "Stopped
  by the student on 26 Dec" when the student did it (`st_members.no_reminders_at`, `no_reminders_by`).
- **A student's reply never makes a new lead.** A message from a number that is a not-removed student of the
  studio and is no lead there is not handed to the CRM, whatever "A new number becomes a new lead" is set to;
  a student who is already a lead goes on to the lead as before.
- **Whoever may edit the tracker may send** (`requireAction('success_tracker', 'edit')`): press, stop the
  rest, the three switches and a student's switch. The audience, the numbers and the words are made on the
  server; a page only says which reminder.
- **When the phone is unlinked** the sheet still shows the counter, "Not sending: <reason>" with the way to
  Settings → Messaging · WhatsApp, and **Stop the rest**; only Send is held back, and the switches stay so
  one can always be turned off. The 0348 rules hold here too: a send Wasender never answered is not sent
  again by itself, "too soon" waits without counting a try, and a deploy gives back what was not started.
- **Old and new together.** The page draws nothing new and sends neither `reminders` nor `no_reminders` until
  `GET /success/batches/:id/reminders` has answered and the number is a Wasender one; a 404 is an older
  server.
- **Where it is.** `st_reminders` (0349, read and written by the server alone) and `st_reminders_claim()`;
  `modules/success/routes-reminders.ts`, `reminders.ts`, `reminder-sender.ts` and `reminders-look.ts`; the
  screens are `RemindAll` and `api-reminders.ts` in `features/success/admin`.
- **Not in this build, on purpose**: a certificate-ready message; a message the moment a coach asks for a
  redo; reminders through Meta's official number; a student's own on/off switch in the app; numbers outside India (the tracker keeps ten digits and
  reminders go to +91); a STOP from a number WhatsApp hides (the drawer's switch is the way). A number
  abroad that ends in a student's ten digits is not that student: its STOP and its messages change nothing here.

## Student lists as a CSV (28 Dec)

**The importer judges a column by what is in it, not only by its heading** (`pasteRoster`): the phone column is
the one that holds phone numbers. A shop's or TagMango's export ("Order Number", "Payment ID", "Product Name"), a
title above the header, semicolons, tabs, and first and last name in two columns all read. "Payment Status" says who
is paid; a payment's ID, date or method never does. An Excel "Unicode text" file reads too. **Export list** stands beside **Import list** on Students (it was hidden
behind Filter); it exports what the list shows.

## Missions, seen and not read (28 Dec, 0353)

Owner: "You have to write not 12 assignments. You have to write 12 missions ... they will just submit their stuff
inside", and "these are in the photography industry. They want more visual things, not textual things."

- **Students complete missions; nobody is told "assignment".** "9 missions to graduate", "3 of 12 missions
  complete", "Submit my work", "Complete Mission 9". The admin's screens say **Work sent** and **What to
  submit**; a monthly one is a **Monthly mission**. The code, the tables and the routes keep the old word.
- **Every mission has a picture** (`student/cover.ts`): an icon read from its title over one of six colour
  worlds, in a viewfinder's corners. Missions is a wall of them, with a green tick on each one complete.
- **A mission opens on its picture with Play on it**, then three circles (Live class → Submit → Complete), then
  what to submit as pictures (Photos, Link, Short answer). What the coach wrote shows two lines, and the rest
  under **Read the details**; the automatic ask is not shown, because the pictures say it.
- **A mission can carry its own video in English and in हिन्दी** (`how_to_url`, `how_to_hi_url`; both boxes stand
  open in Edit mission). YouTube plays inside the page. With none, Play shows the app's own "Complete a mission".
- **Watch how**: Home has four short videos made from the real app on a phone's screen, an Indian voice in English
  or हिन्दी (`student/videos.ts`, `tools/tutorials/t-st-*.mjs`). Each tab of the admin's tracker has **Watch how** with
  its own (`success-*`). A change to a screen one of them films means recording it again, both languages.

## Hundreds at once (29 Dec)

Owner: "hundreds of people would be able to log in ... they'll be doing it live with me. Make sure you open all the
systems there. Do not put any ban."

- **No limit a live class can reach.** Phones on one mobile carrier share an address, so every per-address limit on
  a student's way (sign-in, join, Home, the board, photos, sending work) is in the thousands and only stops a script
  flooding the server: `SIGN_IN_CAPS` (`routes-student.ts`) and `studentLimiter` (`index.ts`). Never lower them to
  "tidy up". What is per student stays: 60 sign-ins an hour for one number, 8 sends a day of one mission.
- **A crowd is one read, not hundreds.** Students asking in the same moment share one read of the batch and one
  scoring (`together.ts`, `by-student.ts`, `scoreBatch`). It is never a cache: whoever asks gets a read that began
  after they asked. `loadBatch` freezes what it returns, so no request can change it for another.
- Measured with 500 new students from one address in 20 seconds, each signing in, joining, opening Home and the board
  and sending two photos: nobody refused, every step under 0.15 s. Before, sends took up to 22 s and 1.5 GB of memory.

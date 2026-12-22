# Success Tracker (IPC's course cohorts)

Owner decisions for this area. They carry the same weight as CLAUDE.md: read this file before you change
anything in the Success Tracker, and when the owner gives a new standing instruction here, add it below and
its title to the index in CLAUDE.md.

- **What it is (15 Dec, 0324).** IPC runs paid cohorts ("batches", e.g. "Batch 7 · Wedding Photography
  Mastery"). A batch has missions (weekly live Zoom sessions, 12 by default, the number is the batch's).
  Students see their own progress on their phone; owners and admins run it inside Studio AutoPilot. It is
  built for any studio or coach (company-scoped like everything else, the student app's title per program);
  IPC is the first user. Part 1 is live attendance and points; part 2 (0326) is assignments with an AI check;
  WhatsApp reminders through WA Sender (part 3) and a help assistant come later -- until then no screen
  shows "coming soon".

- **Where it lives.** The studio side is `/ai/success`, a card on the AI page (the menu stays fourteen
  lines), gated by the `success_tracker` module: owners and admins by default, nobody else unless given it.
  Tabs Overview · Missions · Students · Settings; every batch, program, mission and student keeps its Edit.
  The student app is public, outside the studio sign-in: `/success` (sign in), `/success/app` (Home),
  `/success/app/missions`, `/success/app/missions/:n`, `/success/app/leaders`, `/success/app/me`, with
  its own "Add to Home Screen" manifest (`public/success.webmanifest`).

- **Students sign in with their mobile number alone, and any number can join (owner, 15 Dec, 0327):** "For
  the time being, let any number go in. Any number does not have to be tallied with the database." No OTP, no
  password. Each batch has **Settings → Sign-in → "Anyone with a mobile number can join"**, on by default
  (existing batches too). A number already in a running batch signs in as before (in an open batch whether
  paid or not). A number no batch knows types **Your name** (first and last, one box, 2-60 letters) and
  **Join**: it becomes a student of that batch's studio, unpaid, shown on Students as **Joined
  themselves**, where the admin can edit the name, mark paid or remove them. Several open running batches
  → the "Which batch?" picker first (program · batch). No open batch → "We could not find this number in a
  running batch". **Switch it off** and the old rule is back: only numbers on the student list, as paid or
  seen by Zoom at a mission. A removed (archived) student cannot sign in, nor join that batch again.
  The limits that stay: per address 20 tries in 15 minutes, 8 unknown numbers an hour and **10 new joins an
  hour**; per number 10 tries an hour; the reply to an unknown number names nobody; the session is a random
  token kept on the phone, the server keeps only its sha-256 (`st_sessions`, 180 days, Sign out ends it at
  once); a student sees only their own details -- everyone else is a first name, a last initial and
  numbers, never a phone or an email; their own number shows masked but for the last four digits. A number
  in two running batches picks one.

- **1,000 points a mission** by default (12,000 for 12): came to the live 300, stayed till the end 100,
  assignment on time 500 (late = half), up to 100 more for the assignment's quality (part 2). A streak bonus
  exists and is off (0). Every value is in the batch's settings and editable. **Success % = points earned /
  points possible so far**: only missions whose live time has passed count, and assignment points only once
  a mission has an assignment -- so in part 1 someone who came to every live and stayed is at 100%. The
  certificate needs 80% (editable; used from part 2). The engine is `packages/domain/src/success.ts`.

- **Stayed till the end = present for at least 80% of the session AND still there when its last 10 minutes
  began** (both numbers editable per batch). The session runs from its live time to when the last person
  left (the host ending it), never more than two hours past the planned end. A rejoin counts once.

- **Attendance comes from Zoom**, two ways that store the same rows: the participants report CSV (Zoom →
  Reports → Usage → Participants; times in the account's time zone, India by default, confirmed in the
  dialog; previewed before Save), or Zoom's API with ZOOM_ACCOUNT_ID / ZOOM_CLIENT_ID / ZOOM_CLIENT_SECRET
  on the server (never in code; without them the button says "Add your Zoom keys"). The hourly cron
  (`/cron/success`) syncs each mission 30+ minutes after it ended. Matching order: registrant phone →
  student's number; email; a name an admin linked by hand before; the same name when only one student has
  it; else left "to link". "Not a student" (the host, a guest) is remembered for the batch.

- **Attendance is the live's own day** (owner, 22 Dec: "automatically, you should be able to fetch it
  date-wise"). A weekly class keeps one Zoom meeting ID and Zoom answers it with the latest session only, so
  `participantsOn` checks the first join is within 12 hours of the mission's live time; if not it finds that
  day's session (`/past_meetings/{id}/instances`, which needs a meeting-read scope) and reads it by its own id.
  With no session that day it says which day Zoom's last one was, and saves nothing.

- **The paid list is a Google Sheet** shared "anyone with the link can view", read as CSV (no Google key).
  The admin picks which column is name / phone / email / paid from a preview; Sync upserts students by
  phone and only ever turns paid on. The same hourly cron syncs it.

- **At risk = missed the last two lives.** Nudge opens WhatsApp (wa.me) with a message and copies it;
  sending through WA Sender comes in part 3.

- **Assignments (15 Dec, 0326; 0325 is an empty claim).** Each mission can carry one weekly assignment, and
  a batch can have monthly ones ("This month" on Home and Missions). An assignment says what to send, the
  proof asked for (photos or screenshots, fewest-most up to 10; a YouTube or Google Drive video link: no /
  if they have one / must; a written answer: no / optional / must) and the checks the AI makes -- plain
  sentences the studio writes, up to twelve, editable at any time. It is made and edited from the mission's
  row on Missions (**Assignment** / **+ Assignment**), monthly ones under **Monthly assignments**; Edit is
  always there and Remove takes the students' photos with it.
- **The deadline is the live day + the batch's "deadline days" (4 by default, 3/4/5 or any number in
  Settings → Assignments), at 11:59 pm India time**, worked out from the live each time (so a moved live
  moves the deadline), unless the assignment is given its own date; a monthly one always has its own. A
  weekly one opens once its live has run (or on its own "opens on" date). **On time** is the first send's,
  up to the last second of 11:59 pm; a redo someone asked for keeps it. The help email on the batch shows
  on every assignment unless the assignment names its own.
- **A student sends from the phone**: Add photos / screenshots (camera or gallery, several, made small on
  the phone and taken up to 8 MB each), a YouTube or Google Drive link checked as it is typed (Paste
  button), an optional note, one big Send with its progress. Photos are rows of the app's own `files`
  table, readable only by that student and the studio's Success Tracker people. A send replaces the last
  version (the count of sends is kept) until one has passed; after a pass it is final.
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
  never lowers anyone's %. Home's third tile is **Assignments** (passed / due so far); points stay in the
  success card's line.
- **"To check"** (a tab on `/ai/success`, its count on the tab and the strip's **Waiting for your check**)
  lists what waits for a mentor, photos large, links with what the server found, the AI's note on each
  check, then **Pass** (with an optional 0-10 score) or **Ask to redo** (a note the student reads) and
  **Check again with AI**. A mentor's decision overrides the AI's and the student sees **"Mentor <first
  name> confirmed"**. The Missions table carries Submitted / AI passed (by the AI or a mentor) / Deadline.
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
- **Points are on the student's screen** (owner, 15 Dec: "reward points are not there"). Home shows
  Points beside Attended, Stayed till end and Assignments, and a **How you earn points** card (from
  the batch's settings: live 300, till the end +100, assignment on time 500 / late 250, quality up to
  +100); each mission page shows the same for that mission.

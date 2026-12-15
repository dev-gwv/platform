# Success Tracker (IPC's course cohorts)

Owner decisions for this area. They carry the same weight as CLAUDE.md: read this file before you change
anything in the Success Tracker, and when the owner gives a new standing instruction here, add it below and
its title to the index in CLAUDE.md.

- **What it is (15 Dec, 0324).** IPC runs paid cohorts ("batches", e.g. "Batch 7 · Wedding Photography
  Mastery"). A batch has missions (weekly live Zoom sessions, 12 by default, the number is the batch's).
  Students see their own progress on their phone; owners and admins run it inside Studio AutoPilot. It is
  built for any studio or coach (company-scoped like everything else, the student app's title per program);
  IPC is the first user. Part 1 is live attendance and points; assignments with an AI check (part 2),
  WhatsApp reminders through WA Sender (part 3) and a help assistant come later -- until then no screen
  shows an assignment number or "coming soon".

- **Where it lives.** The studio side is `/ai/success`, a card on the AI page (the menu stays fourteen
  lines), gated by the `success_tracker` module: owners and admins by default, nobody else unless given it.
  Tabs Overview · Missions · Students · Settings; every batch, program, mission and student keeps its Edit.
  The student app is public, outside the studio sign-in: `/success` (sign in), `/success/app` (Home),
  `/success/app/missions`, `/success/app/missions/:n`, `/success/app/leaders`, `/success/app/me`, with
  its own "Add to Home Screen" manifest (`public/success.webmanifest`).

- **Students sign in with their mobile number alone** (the owner's explicit choice: no OTP, no password).
  The mitigations that come with it: the number must be on an **active** batch, as paid or seen by Zoom at
  a mission; per address 20 tries in 15 minutes and 8 unknown numbers an hour; per number 10 tries an hour;
  the reply to an unknown number names nobody; the session is a random token kept on the phone, the server
  keeps only its sha-256 (`st_sessions`, 180 days, Sign out ends it at once); a student sees only their own
  details -- everyone else is a first name, a last initial and numbers, never a phone or an email; their own
  number shows masked but for the last four digits. A number in two running batches picks one.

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

- **The paid list is a Google Sheet** shared "anyone with the link can view", read as CSV (no Google key).
  The admin picks which column is name / phone / email / paid from a preview; Sync upserts students by
  phone and only ever turns paid on. The same hourly cron syncs it.

- **At risk = missed the last two lives.** Nudge opens WhatsApp (wa.me) with a message and copies it;
  sending through WA Sender comes in part 3.

import type { ZoomVisit } from './success-import'

/**
 * Which of a day's Zoom sessions is this mission's live (0324, grown in
 * 0344). Apart from success-import.ts (Zoom's report, and who each person
 * is) so both stay readable; everything here is exported through it. Pure.
 */

const HOUR = 3_600_000
/** A session belongs to a live when its first join is within this long of the live's time (a weekly class reuses one link). */
export const SAME_LIVE_MS = 12 * HOUR
/** The room empty for longer than this is another session (a test in the morning, the class at night). */
const SESSION_GAP_MS = 45 * 60_000

export interface ZoomSession {
  visits: ZoomVisit[]
  /** Its first join and last leave (ms). */
  first: number
  last: number
}

export type PickedSession = { ok: true; session: ZoomSession; others: number } | { ok: false; first: number | null }

/** The visits as the sessions they were: a new one begins once the room has been empty for 45 minutes. */
export function sessionsIn(visits: ReadonlyArray<ZoomVisit>): ZoomSession[] {
  const sorted = visits
    .map((v) => ({ v, from: new Date(v.joined_at).getTime(), to: new Date(v.left_at).getTime() }))
    .filter((x) => Number.isFinite(x.from) && Number.isFinite(x.to))
    .sort((a, b) => a.from - b.from)
  const out: ZoomSession[] = []
  for (const x of sorted) {
    const cur = out[out.length - 1]
    if (cur && x.from <= cur.last + SESSION_GAP_MS) {
      cur.visits.push(x.v)
      cur.last = Math.max(cur.last, x.to)
    } else out.push({ visits: [x.v], first: x.from, last: Math.max(x.to, x.from) })
  }
  return out
}

/** Several sessions as one. */
const asOne = (parts: ReadonlyArray<ZoomSession>): ZoomSession =>
  parts.length === 1
    ? parts[0]!
    : { visits: parts.flatMap((p) => p.visits), first: Math.min(...parts.map((p) => p.first)), last: Math.max(...parts.map((p) => p.last)) }

/** Who was in a session: by their email, else by the name they showed. */
const peopleOf = (s: ZoomSession): Set<string> => new Set(s.visits.map((v) => v.email?.trim().toLowerCase() || v.name.trim().toLowerCase()))

/** Were most of `these` people -- two in three -- among `those` too? */
function mostIn(these: ReadonlySet<string>, those: ReadonlySet<string>): boolean {
  let shared = 0
  for (const k of these) if (those.has(k)) shared++
  return shared * 3 >= these.size * 2
}

/**
 * The sessions that are one class with `main`. A link opened twice is two
 * sessions: a class that began again after the host's connection dropped is
 * one class in two parts, but a doubts session before class, or another
 * batch's class on the same link, is not part of it -- taken as one, the
 * class looked longer than it was and everyone who came only to the class
 * read "left early". So another session joins only as the same class picked
 * up again: less than 45 minutes apart, and the same people (most of a later
 * session's people were in the class; most of the class's people were in an
 * earlier one). For a class on its planned time it must also lie in the
 * slot: a later one began before the planned end, an earlier one ran past
 * the planned start -- one that ended before the planned start stays its
 * own, whoever was in it. A class held at another time has no slot to go by
 * (`slot.from` null): a later session began within its planned length.
 */
function classParts(near: ReadonlyArray<ZoomSession>, main: ZoomSession, slot: { from: number | null; to: number }): ZoomSession[] {
  const sorted = [...near].sort((a, b) => a.first - b.first)
  const at = sorted.indexOf(main)
  const parts = [main]
  const people = peopleOf(main)
  let last = main.last
  for (const s of sorted.slice(at + 1)) {
    if (s.first - last > SESSION_GAP_MS || s.first >= slot.to || !mostIn(peopleOf(s), people)) break
    parts.push(s)
    last = Math.max(last, s.last)
  }
  let first = main.first
  for (const s of sorted.slice(0, at).reverse()) {
    if (first - s.last > SESSION_GAP_MS || (slot.from !== null && s.last <= slot.from) || !mostIn(people, peopleOf(s))) break
    parts.unshift(s)
    first = Math.min(first, s.first)
  }
  return parts
}

function pickAmong(sessions: ReadonlyArray<ZoomSession>, liveAt: string | null, durationMin: number): PickedSession {
  if (!sessions.length) return { ok: false, first: null }
  const live = liveAt ? new Date(liveAt).getTime() : NaN
  if (!Number.isFinite(live)) return { ok: true, session: asOne(sessions), others: 0 }
  const near = sessions.filter((s) => Math.abs(s.first - live) <= SAME_LIVE_MS)
  if (!near.length) {
    const nearest = [...sessions].sort((a, b) => Math.abs(a.first - live) - Math.abs(b.first - live))[0]!
    return { ok: false, first: nearest.first }
  }
  const end = live + durationMin * 60_000
  const overlap = (s: ZoomSession) => Math.min(s.last, end) - Math.max(s.first, live)
  const onTime = near.filter((s) => overlap(s) > 0).sort((a, b) => overlap(b) - overlap(a))[0]
  const main = onTime ?? [...near].sort((a, b) => b.last - b.first - (a.last - a.first))[0]!
  // A class held at another time has no planned slot to go by: its own start, for as long as it was planned.
  const slot = onTime ? { from: live, to: end } : { from: null, to: main.first + durationMin * 60_000 }
  const parts = classParts(near, main, slot)
  return { ok: true, session: asOne(parts), others: sessions.length - parts.length }
}

/**
 * The session that is this mission's live -- one rule for a Zoom read and an
 * uploaded file: the one whose first join is within 12 hours of the live's
 * time; several that day, the one that overlaps the planned time, else the
 * longest. `ok: false` when there is none: `first` is when the nearest one
 * began, so the admin can be told which day the file is from. A mission with
 * no time yet takes everything.
 */
export function pickSession(visits: ReadonlyArray<ZoomVisit>, liveAt: string | null, durationMin: number): PickedSession {
  return pickAmong(sessionsIn(visits), liveAt, durationMin)
}

/**
 * The same rule for a read from Zoom, which keeps each opening of the link
 * as a session of its own: `sessions` is one list of visits for each. They
 * stay apart as Zoom has them -- two of them twenty minutes apart are never
 * taken for one from the gap alone, as they would be in one list -- and a
 * second one counts as part of the class only as `classParts` says.
 */
export function pickZoomSession(sessions: ReadonlyArray<ReadonlyArray<ZoomVisit>>, liveAt: string | null, durationMin: number): PickedSession {
  return pickAmong(sessions.flatMap(sessionsIn), liveAt, durationMin)
}

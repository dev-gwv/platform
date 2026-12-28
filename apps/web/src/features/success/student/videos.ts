import { videoLink } from '@ipc/domain'
import type { StStudentMission } from '@ipc/contracts'
import type { HelpLang } from '@/features/help/tutorials'

/**
 * The student app's own videos (owner, 28 Dec: "they want more visual
 * things"): short recordings of the real app on a phone, an Indian voice
 * talking through each step, in English and हिन्दी. Made by
 * tools/tutorials/t-st-*.mjs into public/help and public/help/hi.
 */
export interface StudentVideo {
  key: 'st-tour' | 'st-live' | 'st-mission' | 'st-certificate'
  title: Record<HelpLang, string>
  seconds: Record<HelpLang, number>
}

export const STUDENT_VIDEOS: readonly StudentVideo[] = [
  { key: 'st-tour', title: { en: 'Your app in a minute', hi: 'आपका ऐप, एक मिनट में' }, seconds: { en: 33, hi: 35 } },
  { key: 'st-live', title: { en: 'Join the live class', hi: 'लाइव क्लास जॉइन करें' }, seconds: { en: 26, hi: 25 } },
  { key: 'st-mission', title: { en: 'Complete a mission', hi: 'मिशन पूरा करें' }, seconds: { en: 31, hi: 31 } },
  { key: 'st-certificate', title: { en: 'Get your certificate', hi: 'अपना सर्टिफ़िकेट पाएँ' }, seconds: { en: 30, hi: 30 } },
]
export const studentVideo = (key: StudentVideo['key']): StudentVideo => STUDENT_VIDEOS.find((v) => v.key === key)!

const dir = (lang: HelpLang) => (lang === 'hi' ? '/help/hi' : '/help')
export const studentVideoSrc = (v: StudentVideo, lang: HelpLang): string => `${dir(lang)}/${v.key}.mp4`
export const studentPoster = (v: StudentVideo, lang: HelpLang): string => `${dir(lang)}/${v.key}.jpg`

/** "0:42". */
export const clockOf = (s: number): string => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`

/** The mission's own video in this language; the other language's when that is the only one. */
export function missionVideo(m: Pick<StStudentMission, 'how_to_url' | 'how_to_hi_url'>, lang: HelpLang): { url: string; both: boolean } | null {
  const url = lang === 'hi' ? (m.how_to_hi_url ?? m.how_to_url) : (m.how_to_url ?? m.how_to_hi_url)
  return url ? { url, both: !!m.how_to_url && !!m.how_to_hi_url } : null
}

/** YouTube's own picture of a video and the address that plays it here; null for any other link. */
export function youtubeOf(url: string): { poster: string; embed: string } | null {
  if (videoLink(url)?.kind !== 'youtube') return null
  const id = /(?:youtu\.be\/|[?&]v=|\/(?:shorts|live|embed)\/)([A-Za-z0-9_-]{11})/.exec(url)?.[1]
  return id ? { poster: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`, embed: `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&playsinline=1&rel=0` } : null
}

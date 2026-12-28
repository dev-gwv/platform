import { existsSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { Album, Camera, Lightbulb } from 'lucide-react'
import { coverIcon, coverTone, COVERS } from './cover'
import { missionStage } from './missions'
import { mission, sub, work } from './test-state'
import { clockOf, missionVideo, STUDENT_VIDEOS, studentPoster, studentVideoSrc, youtubeOf } from './videos'

const pub = (p: string) => new URL(`../../../../public${p}`, import.meta.url)

describe('a mission is seen, not read (owner, 28 Dec)', () => {
  it('has a picture for its title, the camera for one nobody foresaw, and its own colours', () => {
    expect(coverIcon('Albums that sell')).toBe(Album)
    expect(coverIcon('Light that flatters')).toBe(Lightbulb)
    expect(coverIcon('Mission 4')).toBe(Camera)
    expect(new Set([1, 2, 3, 4, 5, 6].map(coverTone)).size).toBe(COVERS.length)
    expect(coverTone(7)).toBe(coverTone(1))
  })
  it('stands on one of three steps, and says "done" only for what is', () => {
    expect(missionStage(mission(9, 'next'), work(9, { open: false }), false)).toEqual({ live: 'now', work: 'later', done: 'later' })
    expect(missionStage(mission(9, 'done'), work(9), false)).toEqual({ live: 'done', work: 'now', done: 'later' })
    expect(missionStage(mission(9, 'done'), work(9, { submission: sub('needs_review') }), false)).toEqual({ live: 'done', work: 'done', done: 'now' })
    expect(missionStage(mission(9, 'done'), work(9, { submission: sub('needs_review') }), true).done).toBe('done')
    // Not counted in the class: no tick on it, and the work is still theirs to do.
    expect(missionStage(mission(5, 'missed'), work(5), false)).toEqual({ live: 'later', work: 'now', done: 'later' })
  })
  it('plays the coach’s video in the language picked, and the only one there is otherwise', () => {
    const m = { how_to_url: 'https://youtu.be/abcdefghijk', how_to_hi_url: null }
    expect(missionVideo(m, 'hi')).toEqual({ url: m.how_to_url, both: false })
    expect(missionVideo({ ...m, how_to_hi_url: 'https://youtu.be/hindihindih' }, 'hi')).toEqual({ url: 'https://youtu.be/hindihindih', both: true })
    expect(missionVideo({ how_to_url: null, how_to_hi_url: null }, 'en')).toBeNull()
    expect(youtubeOf('https://www.youtube.com/watch?v=abcdefghijk&t=3')?.embed).toContain('/embed/abcdefghijk?')
    expect(youtubeOf('https://drive.google.com/file/d/x/view')).toBeNull()
  })
  it('ships every student video and its picture, in both languages, with its length', () => {
    for (const v of STUDENT_VIDEOS)
      for (const lang of ['en', 'hi'] as const) {
        expect(existsSync(pub(studentVideoSrc(v, lang))), studentVideoSrc(v, lang)).toBe(true)
        expect(existsSync(pub(studentPoster(v, lang)))).toBe(true)
        expect(v.seconds[lang]).toBeGreaterThan(10)
      }
    expect(clockOf(62)).toBe('1:02')
  })
})

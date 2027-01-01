import type { WhatsappAsk } from '@ipc/contracts'

export interface AskedStudio {
  key: string
  studio: string
  person: string | null
  phone: string | null
  email: string | null
  /** The latest press. */
  last: string
  times: number
  /** Each thing they wanted once, latest first, with where they pressed and how often. */
  wants: { want: string; where: string; times: number }[]
}

const PAGES: [prefix: string, label: string][] = [
  ['/settings/subscription', 'Plan & billing'],
  ['/subscription', 'Plan & billing'],
  ['/settings/gallery', 'Settings → Gallery'],
  ['/galleries', 'Photo sharing'],
  ['/projects', 'a project’s Gallery tab'],
]
const FRAMELINE_PAGES: [prefix: string, label: string][] = [
  ['/plan', 'Plan page'],
  ['/events', 'a gallery'],
  ['/drive', 'Drive galleries'],
  ['/settings', 'Settings'],
]

/** Where they pressed, in words the team knows; an unlisted page by its address. */
export function askedOn(a: Pick<WhatsappAsk, 'app' | 'page'>): string {
  const at = (pages: [string, string][]) => pages.find(([p]) => a.page === p || a.page.startsWith(`${p}/`))?.[1]
  if (a.app === 'frameline') return `Frameline, ${at(FRAMELINE_PAGES) ?? (a.page === '/' || !a.page ? 'Home' : a.page)}`
  return at(PAGES) ?? (a.page || 'Studio AutoPilot')
}

/** One line a studio, the latest to press first. The items come newest first. */
export function askedStudios(items: WhatsappAsk[]): AskedStudio[] {
  const by = new Map<string, AskedStudio>()
  for (const a of items) {
    let s = by.get(a.studio_key)
    if (!s) {
      s = { key: a.studio_key, studio: a.studio, person: a.person, phone: a.phone, email: a.email, last: a.at, times: 0, wants: [] }
      by.set(a.studio_key, s)
    }
    s.times += 1
    s.person ??= a.person
    s.phone ??= a.phone
    s.email ??= a.email
    const where = askedOn(a)
    const w = s.wants.find((x) => x.want === a.want && x.where === where)
    if (w) w.times += 1
    else s.wants.push({ want: a.want, where, times: 1 })
  }
  return [...by.values()].sort((a, b) => b.last.localeCompare(a.last))
}

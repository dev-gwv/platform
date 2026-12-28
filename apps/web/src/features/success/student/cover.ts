import { Album, Aperture, Baby, BadgeIndianRupee, Camera, Clapperboard, Flower2, Gem, Heart, Image, Lightbulb, Megaphone, MonitorPlay, Mountain, Palette, PartyPopper, PersonStanding, Sparkles, Sun, Users, type LucideIcon } from 'lucide-react'

/**
 * A mission's picture (owner, 28 Dec: photographers want to see, not read):
 * an icon read from its title and one of six colour worlds by its number, so
 * twelve missions are told apart at a glance. A title nobody foresaw gets
 * the camera. Pure.
 */
const PICTURES: [RegExp, LucideIcon][] = [
  [/album|book|print/i, Album],
  [/pric|sell|money|package|quote|invoice/i, BadgeIndianRupee],
  [/client|lead|market|instagram|reel|ads?\b|brand/i, Megaphone],
  [/light|flash|expos/i, Lightbulb],
  [/pos(e|ing)|couple/i, PersonStanding],
  [/famil|group|team|guest/i, Users],
  [/haldi|outdoor|sun|golden/i, Sun],
  [/mehendi|mehndi|decor|flower/i, Flower2],
  [/getting.?ready|bride|jewel|detail/i, Gem],
  [/ceremon|wedding|love|pre.?wed/i, Heart],
  [/reception|sangeet|party|dance|baraat/i, PartyPopper],
  [/edit|colou?r|lightroom|photoshop|retouch/i, Palette],
  [/video|film|cinema|teaser/i, Clapperboard],
  [/workflow|software|laptop|system/i, MonitorPlay],
  [/baby|matern|newborn/i, Baby],
  [/landscape|travel|location/i, Mountain],
  [/lens|focus|aperture|setting/i, Aperture],
  [/style|signature|creativ|portfolio/i, Sparkles],
  [/compos|frame|photo/i, Image],
]
export const coverIcon = (title: string): LucideIcon => PICTURES.find(([re]) => re.test(title))?.[1] ?? Camera

export const COVERS = [
  'from-[#1e3a8a] via-[#4f46e5] to-[#a855f7]',
  'from-[#9a3412] via-[#ea580c] to-[#f5b942]',
  'from-[#134e4a] via-[#0d9488] to-[#7dd3a8]',
  'from-[#831843] via-[#db2777] to-[#fb923c]',
  'from-[#0c2f5c] via-[#0369a1] to-[#38bdf8]',
  'from-[#3b0764] via-[#7e22ce] to-[#ec4899]',
] as const
export const coverTone = (n: number): string => COVERS[(Math.max(1, n) - 1) % COVERS.length]!

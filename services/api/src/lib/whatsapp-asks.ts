import type { WhatsappAsk } from '@ipc/contracts'
import type { FramelineAsk } from './frameline'

interface OurAsk { at: Date | string; company_id: string; studio: string; person: string | null; phone: string | null; email: string | null; page: string | null; want: string | null }
interface KnownCompany { id: string; hidden: boolean; studio: string; phone: string | null }

/**
 * Presses on "WhatsApp us" from both apps as one list, newest first. A
 * Frameline studio joined to a company goes by the company's name and phone
 * here, so it is one studio on the list; a hidden company's are left out.
 */
export function mergeAsks(ours: OurAsk[], theirs: FramelineAsk[], known: KnownCompany[]): WhatsappAsk[] {
  const company = new Map(known.map((k) => [k.id, k]))
  const rows: WhatsappAsk[] = ours.map((o) => ({
    at: new Date(o.at).toISOString(),
    app: 'studio_autopilot',
    studio_key: o.company_id,
    company_id: o.company_id,
    studio: o.studio,
    person: o.person,
    phone: o.phone,
    email: o.email,
    page: o.page ?? '',
    want: o.want ?? '',
  }))
  for (const t of theirs) {
    const k = t.companyId ? company.get(t.companyId) : undefined
    if (k?.hidden) continue
    rows.push({
      at: new Date(t.at).toISOString(),
      app: 'frameline',
      studio_key: k?.id ?? `frameline:${t.studioId}`,
      company_id: k?.id ?? null,
      studio: k?.studio ?? t.studio,
      person: t.person,
      phone: k?.phone ?? t.phone,
      email: t.email,
      page: t.page,
      want: t.want,
    })
  }
  return rows.sort((a, b) => b.at.localeCompare(a.at))
}

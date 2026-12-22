import { useMemo, useState } from 'react'
import { Award, FolderOpen, GraduationCap, Settings2, Users, type LucideIcon } from 'lucide-react'
import type { StBatch } from '@ipc/contracts'
import { useUrlParam } from '@/shared/hooks/use-url-param'
import { SkeletonCards } from '@/shared/ui/skeleton'
import { cn } from '@/shared/ui/cn'
import { useOverview } from '../api'
import { BatchSection, type Program } from './settings/BatchSection'
import { CertificateSection } from './settings/CertificateSection'
import { FilesSection } from './settings/FilesSection'
import { UnsavedContext } from './settings/frame'
import { GraduationSection } from './settings/GraduationSection'
import { sectionOf, sectionsFor, unsavedBook, type SectionKey } from './settings/logic'
import { StudentListSection } from './settings/StudentListSection'

const ICON: Record<SectionKey, LucideIcon> = {
  batch: Settings2,
  list: Users,
  files: FolderOpen,
  points: GraduationCap,
  certificate: Award,
}

/**
 * Everything a batch is set up with, editable again at any time: a rail of
 * five sections (stacked into one picker on a phone), one Save a section.
 * Every section stays mounted, so what is typed in one survives a look at,
 * or a save of, another. The open section is in the address (`?section=`).
 * What is typed and not saved is kept on the device (`useDraft`), so it is
 * there again after the tab, the batch or the whole page was left. The rail
 * marks the sections that hold some, and `onUnsaved` names them to the page,
 * which asks before a tab or a batch switch takes them off the screen.
 */
export function SettingsTab({ batch, programs, onUnsaved }: { batch: StBatch; programs: Program[]; onUnsaved?: (sections: string[]) => void }) {
  // The sections that hold something typed and not saved, by their titles.
  const [unsaved, setUnsaved] = useState<string[]>([])
  const book = useMemo(
    () =>
      unsavedBook((sections) => {
        setUnsaved(sections)
        onUnsaved?.(sections)
      }),
    [onUnsaved],
  )
  const ov = useOverview(batch.id)
  const overview = ov.data ?? null
  const [param, setSection] = useUrlParam('section')
  // Until the server knows graduation (the website is updated first) the rail keeps to what it can save.
  const fresh = !!overview && overview.graduation.rule !== ''
  const sections = sectionsFor(fresh)
  const active = sectionOf(param, fresh)
  // The certificate waits to be looked at once: the rail says where.
  const todo = (key: SectionKey) => fresh && key === 'certificate' && !batch.certificate_saved
  // The overview says which sections this server can save: wait for it, so the rail does not change under the eye.
  if (ov.isPending) return <SkeletonCards count={3} />

  return (
    <div className="flex flex-col gap-4 md:flex-row md:items-start md:gap-6">
      <label className="md:hidden">
        <span className="sr-only">Settings section</span>
        <select value={active} onChange={(e) => setSection(e.target.value)} className="h-10 w-full rounded-lg border border-border bg-card px-3 text-sm font-medium">
          {sections.map((x) => (
            <option key={x.key} value={x.key}>
              {x.label}
              {unsaved.includes(x.label) ? ' · not saved' : ''}
            </option>
          ))}
        </select>
      </label>
      <nav aria-label="Batch settings" className="sticky top-0 hidden w-56 shrink-0 flex-col gap-0.5 rounded-xl border border-border bg-card p-2 md:flex">
        {sections.map((x) => {
          const on = x.key === active
          const Icon = ICON[x.key]
          return (
            <button
              key={x.key}
              type="button"
              aria-current={on ? 'page' : undefined}
              onClick={() => setSection(x.key)}
              className={cn(
                'flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-sm transition-colors',
                on ? 'bg-primary/10 font-semibold text-primary' : 'text-muted-foreground hover:bg-accent hover:text-foreground',
              )}
            >
              <Icon className="size-4 shrink-0" aria-hidden />
              <span className="min-w-0 flex-1">{x.label}</span>
              {todo(x.key) && <span className="size-2 shrink-0 rounded-full bg-tone-amber" title="Look at it once and save it" />}
              {/* Typed here and not saved, perhaps on an earlier visit: said where it is, since only one section is on screen. */}
              {unsaved.includes(x.label) && (
                <span className="shrink-0 rounded-full border border-border bg-card px-1.5 text-[11px] font-medium text-muted-foreground">Not saved</span>
              )}
            </button>
          )
        })}
      </nav>
      {/* Keyed by the batch: another batch starts from its own saved settings. */}
      <UnsavedContext value={book.report}>
        <div key={batch.id} className="min-w-0 flex-1">
          <div hidden={active !== 'batch'}>
            <BatchSection batch={batch} programs={programs} overview={overview} fresh={fresh} />
          </div>
          <div hidden={active !== 'list'}>
            <StudentListSection batch={batch} overview={overview} fresh={fresh} />
          </div>
          <div hidden={active !== 'files'}>
            <FilesSection batch={batch} overview={overview} fresh={fresh} />
          </div>
          <div hidden={active !== 'points'}>
            <GraduationSection batch={batch} overview={overview} fresh={fresh} />
          </div>
          {fresh && (
            <div hidden={active !== 'certificate'}>
              <CertificateSection batch={batch} overview={overview} active={active === 'certificate'} />
            </div>
          )}
        </div>
      </UnsavedContext>
    </div>
  )
}

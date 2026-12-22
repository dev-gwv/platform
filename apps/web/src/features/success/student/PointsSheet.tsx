import { useState } from 'react'
import { Award, ChevronRight } from 'lucide-react'
import { Sheet, SheetContent } from '@/shared/ui/sheet'
import { pointRules } from './missions'
import { CLOSE_44, Tile } from './ui'
import { W, num } from './words'

/**
 * "How you earn points ›": one quiet row that opens the batch's own numbers
 * (owner, 15 Dec: points must be on the student's screen; 22 Dec: nothing
 * cluttered). The numbers come from the batch's settings, never from here.
 */
export function PointsRow({ lines }: { lines: string[] }) {
  const [open, setOpen] = useState(false)
  if (!lines.length) return null
  const r = pointRules(lines)
  const rows: [string, string][] = []
  if (r.live !== null) rows.push([W.points.live, num(r.live)])
  if (r.tillEnd !== null) rows.push([W.points.tillEnd, `+${num(r.tillEnd)}`])
  if (r.work !== null) rows.push([W.points.onTime, num(r.work)])
  if (r.late !== null) rows.push([W.points.late, num(r.late)])
  if (r.bonus !== null) rows.push([W.points.bonus, `+${num(r.bonus)}`])
  if (r.streak !== null) rows.push([W.points.streak, `+${num(r.streak)}`])
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex min-h-[52px] w-full items-center gap-3 rounded-2xl border border-border bg-card px-4 text-left text-[15px] font-medium shadow-sm"
      >
        <Award className="size-5 shrink-0 text-muted-foreground" aria-hidden />
        <span className="flex-1">{W.points.title}</span>
        <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      </button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent title={W.points.title} className="sm:max-w-md" closeClassName={CLOSE_44}>
          <div className="flex-1 overflow-y-auto px-5 pb-8 pt-14">
            <div className="flex items-center gap-3">
              <Tile icon={Award} tone="blue" />
              <h2 className="text-[22px] font-bold tracking-tight">{W.points.title}</h2>
            </div>
            <ul className="mt-5 divide-y divide-border rounded-2xl border border-border bg-card">
              {rows.map(([label, value]) => (
                <li key={label} className="flex min-h-[56px] items-center justify-between gap-4 px-4 text-[16px]">
                  <span>{label}</span>
                  <span className="shrink-0 text-[18px] font-bold text-tone-blue">{value}</span>
                </li>
              ))}
              {r.other.map((line) => (
                <li key={line} className="flex min-h-[56px] items-center px-4 text-[16px]">
                  {line}
                </li>
              ))}
            </ul>
            <button type="button" onClick={() => setOpen(false)} className="mt-5 flex min-h-[52px] w-full items-center justify-center rounded-xl border border-border bg-card text-[16px] font-semibold">
              {W.common.done}
            </button>
          </div>
        </SheetContent>
      </Sheet>
    </>
  )
}

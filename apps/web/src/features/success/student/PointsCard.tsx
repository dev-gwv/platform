import { Award } from 'lucide-react'

/**
 * How a student earns points (0332), from the batch's own settings: "Come to
 * the live 300 · Stay till the end +100 · Assignment on time 500 (late 250)
 * · Quality bonus up to +100". The owner could not see where points came from.
 */
export function PointsCard({
  lines,
  title = 'How you earn points',
}: {
  lines: string[]
  title?: string
}) {
  if (!lines.length) return null
  return (
    <section className="rounded-2xl border border-tone-amber/30 bg-tone-amber-soft/40 p-4">
      <h2 className="flex items-center gap-2 text-[16px] font-semibold">
        <Award className="size-5 text-tone-amber" aria-hidden /> {title}
      </h2>
      <ul className="mt-2 space-y-1.5">
        {lines.map((l) => {
          // "Come to the live 300" -> the words and the number, so the number lines up.
          const m = /^(.*?)\s+(\+?[\d,]+(?:\s*\(.*\))?)$/.exec(l)
          return (
            <li key={l} className="flex items-baseline justify-between gap-3 text-[15px]">
              <span>{m ? m[1] : l}</span>
              {m && <span className="shrink-0 font-semibold text-tone-amber">{m[2]}</span>}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

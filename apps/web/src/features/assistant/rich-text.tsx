import { Fragment, type ReactNode } from 'react'
import { Link } from '@tanstack/react-router'

/**
 * The assistant answers in Markdown -- **bold** button names, numbered steps.
 * Shown as plain text the asterisks were left in the answer for the studio to
 * read around. This draws the little Markdown it uses: paragraphs, numbered
 * and bulleted lists, tables, **bold**, *italic*, `code` and [links](/path).
 *
 * Built from React elements, never HTML, so nothing a model writes can run.
 */
export function RichText({ text, outside = true }: { text: string; /** False: a link to another site is shown as words. The brain's answers hold text strangers typed. */ outside?: boolean }) {
  const inline = (t: string) => inlineOf(t, outside)
  const blocks = toBlocks(tidy(text))
  return (
    // break-words so a long disk name or URL wraps instead of scrolling the
    // whole panel sideways on a phone.
    <div className="flex flex-col gap-2 break-words">
      {blocks.map((b, i) =>
        b.kind === 'h' ? (
          <p key={i} className="font-semibold">
            {inline(b.lines.join(' '))}
          </p>
        ) : b.kind === 'table' ? (
          // Its own sideways scroll, so a wide table never moves the page.
          <div key={i} className="max-w-full overflow-x-auto rounded-lg border border-border">
            <table className="w-full border-collapse text-left text-[0.92em]">
              <thead className="bg-muted/60">
                <tr>
                  {cells(b.lines[0]!).map((h, j) => (
                    <th key={j} className="whitespace-nowrap px-3 py-2 font-semibold">
                      {inline(h)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {b.lines.slice(1).map((l, r) => (
                  <tr key={r} className="border-t border-border">
                    {cells(l).map((x, j) => (
                      <td key={j} className="px-3 py-2 align-top tabular-nums">
                        {inline(x)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : b.kind === 'p' ? (
          <p key={i}>{inline(b.lines.join('\n'))}</p>
        ) : b.kind === 'ol' ? (
          <ol key={i} className="flex list-decimal flex-col gap-1.5 pl-5 marker:font-semibold marker:text-muted-foreground">
            {b.lines.map((l, j) => (
              <li key={j} className="pl-0.5">
                {inline(l)}
              </li>
            ))}
          </ol>
        ) : (
          <ul key={i} className="flex list-disc flex-col gap-1.5 pl-5 marker:text-muted-foreground">
            {b.lines.map((l, j) => (
              <li key={j} className="pl-0.5">
                {inline(l)}
              </li>
            ))}
          </ul>
        ),
      )}
    </div>
  )
}

/**
 * A bare page address in prose ("open Team (screen/employees)") means nothing
 * to a studio, so it goes.
 *
 * The `(?<!\])` is the whole point: a Markdown link's target looks exactly like
 * a bare parenthetical, and stripping it turned `[Team → People](/employees)`
 * into the literal text `[Team → People]` — square brackets in the answer, and
 * the internal-link branch in `inline()` unreachable for every path a model
 * wrote.
 */
export function tidy(text: string): string {
  return text
    .replace(/(?<!\])\s*\((?:screen\/|\/)[a-z0-9_/-]+\)/gi, '')
    .replace(/\r\n/g, '\n')
    .trim()
}

type Block = { kind: 'p' | 'ol' | 'ul' | 'h' | 'table'; lines: string[] }

/** The cells of a `| a | b |` row. */
export const cells = (line: string): string[] => line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim())
const ROW = /^\s*\|.*\|\s*$/
const RULE = /^\s*\|(\s*:?-{2,}:?\s*\|)+\s*$/

export function toBlocks(text: string): Block[] {
  const blocks: Block[] = []
  for (const raw of text.split('\n')) {
    const line = raw.trimEnd()
    if (ROW.test(line)) {
      // The line of dashes under the headings only says "this is a table".
      if (RULE.test(line)) continue
      const above = blocks[blocks.length - 1]
      if (above?.kind === 'table') above.lines.push(line)
      else blocks.push({ kind: 'table', lines: [line] })
      continue
    }
    const ol = line.match(/^\s*\d+[.)]\s+(.*)$/)
    const ul = line.match(/^\s*[-*•]\s+(.*)$/)
    // The prompt hands the model `### ` headings, so it writes them back. Drawn
    // as plain text they came out as literal hashes in the answer.
    const h = line.match(/^\s*#{1,6}\s+(.*)$/)
    const kind: Block['kind'] | null = h ? 'h' : ol ? 'ol' : ul ? 'ul' : line.trim() ? 'p' : null
    if (!kind) {
      blocks.push({ kind: 'p', lines: [] }) // a blank line ends the paragraph
      continue
    }
    const content = h?.[1] ?? ol?.[1] ?? ul?.[1] ?? line.trim()
    const last = blocks[blocks.length - 1]
    // A heading never joins the one before it.
    if (last && last.kind === kind && kind !== 'h' && (kind !== 'p' || last.lines.length > 0)) last.lines.push(content)
    else blocks.push({ kind, lines: [content] })
  }
  return blocks.filter((b) => b.lines.length > 0)
}

const TOKEN = /(\*\*[^*]+\*\*|__[^_]+__|`[^`]+`|\[[^\]]+\]\([^)\s]+\)|\*[^*\s][^*]*\*|_[^_\s][^_]*_)/g

/** **bold**, *italic*, `code` and [links](...) inside one line or paragraph. */
function inlineOf(text: string, outside: boolean): ReactNode {
  const parts = text.split(TOKEN)
  return parts.map((part, i) => {
    if (!part) return null
    if ((part.startsWith('**') && part.endsWith('**')) || (part.startsWith('__') && part.endsWith('__'))) {
      return (
        <strong key={i} className="font-semibold text-foreground">
          {part.slice(2, -2)}
        </strong>
      )
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return (
        <code key={i} className="rounded bg-muted px-1 py-0.5 font-mono text-[0.85em]">
          {part.slice(1, -1)}
        </code>
      )
    }
    const link = part.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/)
    if (link) {
      const [, label, href] = link
      if (href!.startsWith('/') && !href!.startsWith('//')) {
        return (
          <Link key={i} to={href as never} className="font-medium text-primary underline-offset-4 hover:underline">
            {label}
          </Link>
        )
      }
      if (!outside && !href!.startsWith('/')) return <Fragment key={i}>{`${label} (${href})`}</Fragment>
      if (/^https?:\/\//.test(href!)) {
        return (
          <a key={i} href={href} target="_blank" rel="noopener noreferrer" className="font-medium text-primary underline-offset-4 hover:underline">
            {label}
          </a>
        )
      }
      return <Fragment key={i}>{label}</Fragment>
    }
    if ((part.startsWith('*') && part.endsWith('*')) || (part.startsWith('_') && part.endsWith('_'))) {
      return <em key={i}>{part.slice(1, -1)}</em>
    }
    return <Fragment key={i}>{part}</Fragment>
  })
}

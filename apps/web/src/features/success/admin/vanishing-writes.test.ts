import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Four writes take away the very thing that asked for them: giving the
 * certificates (nobody is "ready", so the Give dialog goes), removing a
 * student (their drawer goes), bringing back the last removed student (the
 * list goes) and deciding a send on "Waiting for your check" (its card goes).
 * The lists re-read before the write counts as done, and React Query never
 * calls the `onSuccess` handed to `mutate` once the asker is gone -- so the
 * toast and the close were lost, and the dialog later opened by itself.
 * These take their answer from the promise instead (`afterWrite`, tested in
 * `../api.test.ts`). A write added here that removes its own screen joins them.
 */
const source = (file: string) => readFileSync(join(import.meta.dirname, file), 'utf8')

const WRITES: { file: string; hook: string; what: string }[] = [
  { file: 'StudentsTab.tsx', hook: 'give', what: 'Give their certificates' },
  { file: 'StudentsTab.tsx', hook: 'edit', what: 'Bring back' },
  { file: 'StudentDrawer.tsx', hook: 'edit', what: 'Remove' },
  { file: 'ToCheckTab.tsx', hook: 'review', what: 'Pass and Send back to redo' },
]

describe('a write that takes its own screen away', () => {
  it.each(WRITES)('$what in $file takes its answer from the promise', ({ file, hook }) => {
    const text = source(file)
    expect(text).toMatch(new RegExp(`afterWrite\\(\\s*${hook}\\.mutateAsync\\(`))
  })

  it('hands no onSuccess to mutate for the ones whose asker goes', () => {
    // `give` and `review` only ever make such writes; `edit` also saves Paid, which keeps its drawer.
    expect(source('StudentsTab.tsx')).not.toMatch(/\bgive\.mutate\(/)
    expect(source('StudentsTab.tsx')).not.toMatch(/\bedit\.mutate\(/)
    expect(source('ToCheckTab.tsx')).not.toMatch(/\breview\.mutate\(/)
    expect(source('StudentDrawer.tsx')).not.toMatch(/edit\.mutate\(\s*\{ id: m\.id, archived/)
  })
})

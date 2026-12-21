import { useRef, useState } from 'react'
import { FileSpreadsheet, Loader2, Sheet, Upload } from 'lucide-react'
import { toast } from 'sonner'
import { z } from '@ipc/contracts'
import { ApiError, callApi } from '@/shared/api/client'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { readXlsxRows, rowsToTsv } from '@/shared/xlsx-read'

const sheetText = z.object({ text: z.string(), rows: z.number() })

/**
 * Bring a whole team in from a file or a Google Sheet (owner, 21 Dec: "a
 * section to import the contacts through a Google Sheet or Excel Sheet file
 * ... I have to fill up a lot of details, which is very, very time-taking").
 * Whatever comes in goes through the same parser as a paste, so a header row
 * in any order works and job roles are matched by name.
 */
export function TeamImport({ onText, disabled }: { onText: (text: string) => void; disabled?: boolean }) {
  const file = useRef<HTMLInputElement>(null)
  const [link, setLink] = useState('')
  const [linkOpen, setLinkOpen] = useState(false)
  const [busy, setBusy] = useState<'file' | 'sheet' | null>(null)

  async function readFile(f: File) {
    setBusy('file')
    try {
      const name = f.name.toLowerCase()
      if (name.endsWith('.xlsx')) onText(rowsToTsv(await readXlsxRows(f)))
      else if (name.endsWith('.csv') || name.endsWith('.tsv') || name.endsWith('.txt')) onText(await f.text())
      else toast.error('Pick an Excel (.xlsx) or CSV file. An old .xls file: open it and Save As .xlsx first.')
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'That file could not be read.')
    } finally {
      setBusy(null)
    }
  }

  async function readSheet() {
    setBusy('sheet')
    try {
      const r = await callApi('/team/members/import-sheet', { method: 'POST', body: { url: link.trim() }, responseSchema: sheetText })
      onText(r.text)
      setLink('')
      setLinkOpen(false)
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'We could not read that sheet.')
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="mt-4 rounded-xl border border-primary/30 bg-primary/5 p-3">
      <p className="text-sm font-semibold">Import your team</p>
      <p className="text-xs text-muted-foreground">Name, mobile and job roles, one person a row. A header row in any order works.</p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <input
          ref={file}
          type="file"
          accept=".xlsx,.csv,.tsv,.txt,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          className="sr-only"
          tabIndex={-1}
          aria-hidden
          onChange={(e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (f) void readFile(f)
          }}
        />
        <Button size="sm" onClick={() => file.current?.click()} disabled={disabled || !!busy}>
          {busy === 'file' ? <Loader2 className="animate-spin" /> : <FileSpreadsheet />} Upload Excel or CSV
        </Button>
        <Button size="sm" variant="outline" onClick={() => setLinkOpen((v) => !v)} disabled={disabled || !!busy}>
          <Sheet /> Google Sheet link
        </Button>
      </div>
      {linkOpen && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Input
            value={link}
            onChange={(e) => setLink(e.target.value)}
            placeholder="https://docs.google.com/spreadsheets/d/…"
            className="h-9 min-w-[16rem] flex-1"
            aria-label="Google Sheet link"
            autoFocus
          />
          <Button size="sm" onClick={() => void readSheet()} disabled={!link.trim() || !!busy}>
            {busy === 'sheet' ? <Loader2 className="animate-spin" /> : <Upload />} Read the sheet
          </Button>
          <p className="basis-full text-xs text-muted-foreground">Share the sheet as “Anyone with the link can view” first.</p>
        </div>
      )}
    </div>
  )
}

import { useState } from 'react'
import { Download } from 'lucide-react'
import { toast } from 'sonner'
import { moneyExport, type MoneyOverview } from '@ipc/contracts'
import { Button } from '@/shared/ui/button'
import { callApi } from '@/shared/api/client'
import { downloadXlsx } from '@/shared/xlsx-write'
import { moneyWorkbook } from './money-workbook'

/** Money → Overview's Excel file: this period, with the Filter that is on. */
export function MoneyDownload({ data, label, query, filter }: { data: MoneyOverview | undefined; label: string; query: string; filter: string | null }) {
  const [busy, setBusy] = useState(false)
  async function go() {
    if (!data) return
    setBusy(true)
    try {
      const rows = await callApi(`/billing/money-overview/export?from=${data.from}&to=${data.to}${query}`, { responseSchema: moneyExport })
      downloadXlsx(`money-${data.from}-to-${data.to}.xlsx`, moneyWorkbook(data, rows, { label, filter }))
    } catch {
      toast.error('We could not make the Excel file. Please try again.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Button size="sm" variant="outline" disabled={!data || busy} onClick={() => void go()}>
      <Download /> {busy ? 'Making…' : 'Excel'}
    </Button>
  )
}

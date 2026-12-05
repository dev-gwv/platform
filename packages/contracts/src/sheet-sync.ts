import { z } from 'zod'

/** 0319: the owner's Google Sheet of sales, access and support calls (Apps Script). */
const counts = z.object({ queued: z.number(), sent: z.number(), failed: z.number() })

export const sheetSyncStatus = z.object({
  on: z.boolean(),
  url: z.string().nullable(),
  track_emails: z.array(z.string()),
  checked_at: z.string().nullable(),
  error: z.string().nullable(),
  /** The script to paste into the sheet, with this server's secret in it. */
  script: z.string(),
  sales: counts,
  support: counts,
})
export type SheetSyncStatus = z.infer<typeof sheetSyncStatus>

export const sheetSyncSettings = z.object({
  on: z.boolean(),
  url: z
    .string()
    .trim()
    .regex(/^https:\/\/script\.google(usercontent)?\.com\//, 'Paste the Web app link from Apps Script (it starts https://script.google.com/).')
    .nullable(),
  track_emails: z.array(z.string().trim().toLowerCase().email()).min(1, 'Keep at least one account.').max(10),
})
export type SheetSyncSettings = z.infer<typeof sheetSyncSettings>

export const sheetBackfillRequest = z.object({ days: z.number().int().min(1).max(365) })

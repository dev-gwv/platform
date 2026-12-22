import { useCallback, useMemo, useState, type ReactNode } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { Download, Ellipsis } from 'lucide-react'
import { toast } from 'sonner'
import { ApiError } from '@/shared/api/client'
import { useAuth } from '@/shared/auth/AuthProvider'
import { Button } from '@/shared/ui/button'
import { cn } from '@/shared/ui/cn'
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui/popover'
import { downloadQrPng, qrSvg } from '@/shared/ui/qr-download'

/** Small pieces Students, a student's drawer and Settings share. */

/** A label over its box. */
export function Field({ label, hint, children, className }: { label: string; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={cn('flex min-w-0 flex-col gap-1', className)}>
      <span className="text-sm font-medium">{label}</span>
      {children}
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
    </label>
  )
}

/** A box that must be filled: amber while empty, calm green once it is. */
export const need = (filled: boolean): string => (filled ? 'border-tone-green/50' : 'border-tone-amber')

/** What the server said, when it was written for a person; else our own words. */
export const sayError = (e: unknown, fallback: string): string => (e instanceof ApiError && e.message ? e.message : fallback)

export async function copyText(text: string, done: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
    toast.success(done)
  } catch {
    toast.error('Could not copy it. Select the text and copy it by hand.')
  }
}

/**
 * Several pieces of page state at once ("Settings, on Certificate"), through
 * the router as `useUrlParam` does; an empty value takes the key out.
 */
export function useGoTo(): (params: Record<string, string>) => void {
  const navigate = useNavigate()
  return useCallback(
    (params: Record<string, string>) => {
      void navigate({
        to: '.',
        search: (prev: Record<string, unknown>) => {
          const out = { ...prev }
          for (const [k, v] of Object.entries(params)) {
            if (v) out[k] = v
            else delete out[k]
          }
          return out
        },
        replace: true,
      } as never)
    },
    [navigate],
  )
}

/** The join link as a QR a coach can show on the Zoom screen, with the print file. */
export function JoinQr({ link, title, className }: { link: string; title: string; className?: string }) {
  const svg = useMemo(() => qrSvg(link, 1), [link])
  return (
    <div className={cn('flex flex-col items-center gap-2', className)}>
      {/* Our own SVG, made from the link: nothing typed by anyone is drawn as markup. */}
      <div className="size-40 rounded-lg border border-border bg-white p-2 [&_svg]:size-full" role="img" aria-label="QR code of the join link" dangerouslySetInnerHTML={{ __html: svg }} />
      <Button
        size="sm"
        variant="outline"
        onClick={() => void downloadQrPng(link, `${title} join`, title, 'Scan to open your course').catch(() => toast.error('Could not make the picture.'))}
      >
        <Download aria-hidden /> Download QR
      </Button>
    </div>
  )
}

/** The studio's own name, from the session: for a sample certificate and a new program's app title. */
export function useStudioName(): string {
  const { session } = useAuth()
  return session?.studios.find((x) => x.company_id === session.company_id)?.company_name ?? ''
}

export interface MoreItem {
  label: string
  icon?: ReactNode
  onSelect: () => void
  disabled?: boolean
  /** Red, for the one action that takes something away. */
  danger?: boolean
  /** A thin line above this item. */
  divider?: boolean
}

/**
 * A "⋯" that also works inside a drawer or a dialog: the app's row menu is
 * drawn outside them, where a drawer lets nothing be pressed.
 */
export function MoreMenu({ label, items, className }: { label: string; items: MoreItem[]; className?: string }) {
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size="sm" variant="outline" title={label} className={className}>
          <Ellipsis aria-hidden />
          <span className="sr-only">{label}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" role="menu" className="min-w-48 p-1 text-sm">
        {items.map((item) => [
          item.divider ? <div key={`${item.label}-line`} role="separator" className="my-1 h-px bg-border" /> : null,
          <button
            key={item.label}
            type="button"
            role="menuitem"
            disabled={item.disabled}
            onClick={() => {
              setOpen(false)
              item.onSelect()
            }}
            className={cn(
              'flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left transition-colors hover:bg-muted focus-visible:bg-muted focus-visible:outline-none',
              'disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground',
              item.danger && 'text-destructive [&_svg]:text-destructive',
            )}
          >
            {item.icon}
            {item.label}
          </button>,
        ])}
      </PopoverContent>
    </Popover>
  )
}

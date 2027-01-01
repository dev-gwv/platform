import { useEffect, useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Folder, ImageIcon, Lock, Square } from 'lucide-react'
import { toast } from 'sonner'
import type { DriveExpand, ProjectGallery } from '@ipc/contracts'
import { useAuth } from '@/shared/auth/AuthProvider'
import { MOCK_ENABLED } from '@/shared/dev/mock-flag'
import { Button } from '@/shared/ui/button'
import { Dialog, DialogContent, DialogFooter } from '@/shared/ui/dialog'
import { useConfirm } from '@/shared/ui/confirm'
import { Input } from '@/shared/ui/input'
import { NewBadge } from '@/shared/ui/new-badge'
import { Segmented } from '@/shared/ui/segmented'
import { cn } from '@/shared/ui/cn'
import { useGalleryAsk } from './ask'
import { expandDrive, readDrivePicker, useDriveImports, useOpenFramelineHome, useStartDriveImport, useStopDriveImport } from './api'
import { albumGroups, finishedLine, importLine, importRequest, importShare, leftOut, LOOSE, MAX_PHOTOS, mergePicked, photosLabel } from './drive-import'
import { pickFromDrive } from './drive-picker'
import { GoogleDriveIcon } from './GoogleDriveIcon'

type Quality = 'web' | 'original'

/**
 * Import from Google Drive, here on the Gallery tab (owner, 31 Oct: "users can
 * import images directly from gdrive into the app"). Google's picker opens on
 * this page; the studio checks what will come in (each folder an album, named
 * as they like), opens any folder Google kept shut, adds more photos to the
 * same import, and presses Import; Frameline copies the photos into the
 * gallery in the background. Connecting Drive stays Frameline's: the owner's
 * press opens Frameline's Google Drive settings, anyone else is told to ask them.
 * Pro and above only (owner, 31 Oct; 0292): on Starter the button stays, with
 * a lock, and says so with Upgrade.
 */
export function DriveImportButton({
  projectId,
  projectName,
  drive,
  allowed,
  light,
}: {
  projectId: string
  projectName: string
  drive: ProjectGallery['drive']
  /** A Drive gallery: the full-size photos stay in Drive, so there is no quality to choose. */
  light: boolean
  /** The studio's plan has it (Pro and above). */
  allowed: boolean
}) {
  const ask = useGalleryAsk()
  const confirm = useConfirm()
  const { session } = useAuth()
  const owner = !!session?.is_owner
  const connect = useOpenFramelineHome()
  const [busy, setBusy] = useState(false)
  const [picked, setPicked] = useState<DriveExpand | null>(null)
  // The check window steps aside while Google's is open: an open dialog makes everything outside it unclickable.
  const [inPicker, setInPicker] = useState(false)

  if (!drive?.import_available) return null
  const ready = drive.connected && !drive.needs_reconnect

  /** Adds to what is already picked. `folder`: opens Google's window inside it. */
  const choose = async (folder?: { id: string; name: string }) => {
    setBusy(true)
    try {
      // Asked for at the press: the token lasts an hour at most.
      const cfg = await readDrivePicker(projectId)
      // The UI preview has no Google: it picks a sample folder.
      if (!MOCK_ENABLED) setInPicker(true)
      const ids = MOCK_ENABLED ? [folder ? 'samplePhotos1' : 'sampleFolder01'] : await pickFromDrive(cfg, folder).finally(() => setInPicker(false))
      if (!ids.length) return
      const got = await expandDrive(projectId, ids)
      setPicked((had) => mergePicked(had, got, folder))
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Google Drive didn’t open. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  const press = async () => {
    if (!allowed) {
      return void ask.starter()
    }
    if (ready) return void choose()
    if (!owner) {
      return void confirm({
        title: 'Google Drive isn’t connected',
        description: 'The studio owner connects it once, in Settings → Gallery. After that anyone who runs projects can import.',
        confirmLabel: 'OK',
        cancelLabel: 'Close',
      })
    }
    const yes = await confirm({
      title: drive.needs_reconnect ? 'Connect Google Drive again' : 'Connect Google Drive first',
      description: 'Frameline opens in a new tab, signed in as you: press Connect there and choose your Google account. It sees only the photos you pick. Then come back here and press Import from Google Drive.',
      confirmLabel: 'Open Frameline',
    })
    if (!yes) return
    connect.mutate('drive', { onSuccess: () => toast.info('Connect Google Drive in the tab that opened, then come back and press Import from Google Drive.') })
  }

  return (
    <>
      <Button variant="outline" onClick={() => void press()} disabled={busy || connect.isPending}>
        <GoogleDriveIcon />
        {busy ? 'Opening Google Drive…' : !allowed || ready || !owner ? 'Import from Google Drive' : drive.needs_reconnect ? 'Reconnect Google Drive' : 'Connect Google Drive'}
        {!allowed && (
          <span className="inline-flex items-center gap-0.5 rounded-full bg-muted px-1.5 text-[10px] font-bold uppercase leading-4 text-muted-foreground">
            <Lock className="size-2.5" aria-hidden /> Pro
          </span>
        )}
        <NewBadge feature="galleryDrive" />
      </Button>
      {picked && (
        <ReviewDialog
          open={!inPicker}
          busy={busy}
          projectId={projectId}
          projectName={projectName}
          picked={picked}
          driveOnly={drive.only || light}
          onAdd={(folder) => void choose(folder)}
          onClose={() => setPicked(null)}
        />
      )}
    </>
  )
}

/** What will come in: one album per folder (renamed in place), what is left out, the quality, Import. */
function ReviewDialog({
  open,
  busy,
  projectId,
  projectName,
  picked,
  driveOnly,
  onAdd,
  onClose,
}: {
  open: boolean
  /** Google's window is opening, or what was picked is being read. */
  busy: boolean
  projectId: string
  projectName: string
  picked: DriveExpand
  /** Full-size photos stay in the studio's Drive: there is no quality to choose. */
  driveOnly: boolean
  onAdd: (folder?: { id: string; name: string }) => void
  onClose: () => void
}) {
  const start = useStartDriveImport(projectId)
  const confirm = useConfirm()
  const [names, setNames] = useState<Record<string, string>>({})
  const [quality, setQuality] = useState<Quality>('web')
  const groups = useMemo(() => albumGroups(picked.items, names), [picked, names])
  const count = groups.reduce((n, g) => n + g.count, 0)
  const out = leftOut(picked.items)

  const begin = () =>
    start.mutate(importRequest(picked.items, groups, quality), {
      onSuccess: () => {
        toast.success(`Importing ${photosLabel(count)}. It keeps going if you leave this page.`)
        onClose()
      },
    })

  /** Closing loses what was picked: asked first. */
  const close = async () => {
    if (count > 0 && !start.isPending) {
      const yes = await confirm({ title: 'Close without importing?', description: `You picked ${photosLabel(count)} that haven’t been imported yet.`, confirmLabel: 'Close', cancelLabel: 'Keep them', destructive: true })
      if (!yes) return
    }
    onClose()
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !v && void close()}>
      <DialogContent className="sm:max-w-lg" title="Import from Google Drive" description={`Into ${projectName}’s gallery. Each folder becomes an album.`}>
        {groups.length === 0 ? (
          !picked.closed_folders.length && (
            <p className="rounded-md border border-warning/50 bg-warning/10 px-3 py-2 text-sm">Nothing in what you picked is a photo the gallery can take.</p>
          )
        ) : (
          <ul className="flex flex-col gap-2">
            {groups.map((g) => (
              <li key={g.key} className="flex flex-col gap-1">
                <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  {g.key === LOOSE ? <ImageIcon className="size-3.5" aria-hidden /> : <Folder className="size-3.5" aria-hidden />}
                  <span className="truncate">{g.label}</span>
                  <span className="ml-auto tabular-nums">{photosLabel(g.count)}</span>
                </span>
                <Input
                  aria-label={`Album for ${g.label}`}
                  value={names[g.key] ?? g.album}
                  maxLength={120}
                  onChange={(e) => setNames((n) => ({ ...n, [g.key]: e.target.value }))}
                />
              </li>
            ))}
          </ul>
        )}
        {picked.closed_folders.length > 0 ? (
          <div className="flex flex-col gap-2 rounded-md border border-warning/50 bg-warning/10 px-3 py-2 text-sm">
            <p>
              Google shows us only the photos you select, not whole folders. Open {picked.closed_folders.length === 1 ? 'the folder' : 'each folder'} here, click
              one photo, press <b>End</b> until you reach the last one, then <b>Ctrl+A</b> and Select.
            </p>
            <div className="flex flex-wrap gap-2">
              {picked.closed_folders.map((f) => (
                <Button key={f.id} variant="outline" size="sm" disabled={busy} onClick={() => onAdd(f)} className="max-w-full">
                  <Folder aria-hidden /> <span className="truncate">Open {f.name}</span>
                </Button>
              ))}
            </div>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">
            Some missing? Press Add more photos and open the folder. Google selects 50 at a time: click one photo, press End until the last one, then Ctrl+A.
          </p>
        )}
        {picked.unreadable > 0 && (
          <p className="rounded-md border border-warning/50 bg-warning/10 px-3 py-2 text-sm">
            Google didn’t let us open {photosLabel(picked.unreadable)} you picked. Press Add more photos and select them again.
          </p>
        )}
        {count > MAX_PHOTOS && (
          <p className="rounded-md border border-warning/50 bg-warning/10 px-3 py-2 text-sm">
            One import takes up to {photosLabel(MAX_PHOTOS)}. Close this and bring them in two or more goes.
          </p>
        )}
        {out && <p className="text-xs text-muted-foreground">Left out: {out}.</p>}
        <div className="flex flex-col gap-1.5">
          {!driveOnly && (
            <Segmented<Quality>
              label="Quality"
              value={quality}
              onChange={setQuality}
              options={[
                { value: 'web', label: 'Standard' },
                { value: 'original', label: 'Original files' },
              ]}
              className="self-start"
            />
          )}
          <p className="text-xs text-muted-foreground">
            {driveOnly
              ? 'Full-size photos stay in your Google Drive, so don’t delete them there. Guests see a sharp copy.'
              : quality === 'web' ? 'Sharp on any screen. Counts as 1 photo each in your gallery plan.' : 'Full quality to download. Counts as 2 photos each.'} Photos
            already in the gallery are skipped.
          </p>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onAdd()} disabled={busy || start.isPending}>
            {busy ? 'Opening…' : 'Add more photos'}
          </Button>
          <Button onClick={begin} disabled={count === 0 || count > MAX_PHOTOS || busy || start.isPending} className={count > 0 ? 'ipc-nudge' : undefined}>
            <GoogleDriveIcon /> {start.isPending ? 'Starting…' : `Import ${photosLabel(count)}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * Imports running for this gallery, one line each with a bar and Stop; read
 * every few seconds while any runs. When one finishes it says so once and the
 * gallery's photo count is read again.
 */
export function DriveImportProgress({ projectId, enabled }: { projectId: string; enabled: boolean }) {
  const qc = useQueryClient()
  const q = useDriveImports(projectId, enabled)
  const stop = useStopDriveImport(projectId)
  const confirm = useConfirm()
  const askStop = async (i: (typeof items)[number]) => {
    const yes = await confirm({ title: 'Stop this import?', description: `${importLine(i)}. Photos already in stay in the gallery; the rest won’t come in, but you can import them again later.`, confirmLabel: 'Stop import', cancelLabel: 'Keep going', destructive: true })
    if (yes) stop.mutate(i.id)
  }
  const items = useMemo(() => q.data?.items ?? [], [q.data])
  const running = items.filter((i) => i.status === 'running')
  // Ids seen running on this page, so a finish is told once, and never for an import that ended before.
  const seen = useRef(new Set<string>())

  useEffect(() => {
    let finished = false
    for (const i of items) {
      if (i.status === 'running') seen.current.add(i.id)
      else if (seen.current.delete(i.id)) {
        finished = true
        if (i.status === 'done') toast.success(finishedLine(i))
        else toast.info(finishedLine(i))
      }
    }
    if (finished) void qc.invalidateQueries({ queryKey: ['projects', projectId, 'gallery'], exact: true })
  }, [items, projectId, qc])

  if (!running.length) return null
  return (
    <div className="flex w-full flex-col gap-2">
      {running.map((i) => (
        <div key={i.id} className="flex flex-col gap-1.5 rounded-md border border-border bg-card px-3 py-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span className="flex min-w-0 items-center gap-1.5">
              <GoogleDriveIcon className="size-3.5" />
              <span className="truncate">
                Importing <b>{i.name}</b>
              </span>
              <span className="text-muted-foreground tabular-nums">· {importLine(i)}</span>
            </span>
            <Button variant="outline" size="sm" onClick={() => void askStop(i)} disabled={stop.isPending && stop.variables === i.id}>
              <Square /> Stop
            </Button>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={Math.round(importShare(i) * 100)} aria-valuemin={0} aria-valuemax={100}>
            <div className={cn('h-full rounded-full bg-primary transition-[width] duration-500')} style={{ width: `${Math.max(3, importShare(i) * 100)}%` }} />
          </div>
        </div>
      ))}
    </div>
  )
}

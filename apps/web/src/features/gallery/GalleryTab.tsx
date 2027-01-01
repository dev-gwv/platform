import { Link } from '@tanstack/react-router'
import { waShare } from '@ipc/domain'
import { useMemo, useState } from 'react'
import { Copy, Download, ExternalLink, Images, KeyRound, Link2, Lock, MessageCircle } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/shared/ui/button'
import { Card, CardContent } from '@/shared/ui/card'
import { SkeletonList } from '@/shared/ui/skeleton'
import { ErrorState } from '@/shared/ui/states'
import { cn } from '@/shared/ui/cn'
import { downloadQrPng, qrSvg } from '@/shared/ui/qr-download'
import { BookCallButton } from '@/features/help/BookCall'
import { SupportButtons } from '@/features/help/HelpPanel'
import { daysUntil } from '@/shared/ui/days-left'
import { useMarkPhotoSharingUsed } from '@/shared/ui/new-badge'
import { ApiError } from '@/shared/api/client'
import type { PhotosFrom, ProjectGallery } from '@ipc/contracts'
import { useGalleryAsk } from './ask'
import { useCreateGallery, useOpenGallery, useProjectGallery } from './api'
import { clientWhatsapp, galleryDate, galleryFigures } from './gallery-text'
import { GoogleDriveIcon } from './GoogleDriveIcon'
import { DriveImportButton, DriveImportProgress } from './DriveImport'
import { GalleryGuide } from './GalleryGuide'

const KINDS: { value: PhotosFrom; title: string; text: string }[] = [
  { value: 'drive', title: 'Drive gallery', text: 'Import from Google Drive. Full-size photos stay in your Drive.' },
  { value: 'computer', title: 'Storage gallery', text: 'Upload from a computer. Frameline keeps the full-size photos.' },
]

/**
 * The project's photo gallery, in Frameline (0261). Frameline is its own app
 * and add-on: the photos are uploaded there, and guests open them with the
 * PIN. Here the studio makes the gallery once, hands the guests' link and
 * PIN on, and presses Open gallery to upload -- signed in as themselves.
 * Google Drive is connected in Frameline: Import from Google Drive opens
 * Google's picker right here and Frameline copies the photos in (DriveImport),
 * and the full-size photos stay in the studio's Drive (owner, 31 Dec: `drive.only`).
 * Drive galleries and storage galleries never mix (owner, 1 Jan 2027): a studio
 * that may store in Frameline picks the kind on Create gallery.
 */
export function GalleryTab({ projectId, projectName }: { projectId: string; projectName: string }) {
  const q = useProjectGallery(projectId)
  const create = useCreateGallery(projectId)
  const open = useOpenGallery(projectId)
  const ask = useGalleryAsk()
  // The kind of gallery: from Google Drive (what this add-on is for) until the other is picked.
  const [picked, setPicked] = useState<PhotosFrom | null>(null)

  if (q.isPending) return <SkeletonList rows={2} className="mt-4" />
  if (q.isError) {
    return (
      <div className="mt-4">
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      </div>
    )
  }

  const { connected, gallery, live, client, trouble, plan_ended_on: planEnded, drive, drive_import: driveImport } = q.data

  if (!connected) {
    return (
      <Card className="mt-4">
        <CardContent className="flex flex-col gap-3 p-5">
          <p className="flex items-center gap-2 text-sm font-semibold">
            <Images className="size-4 text-tone-violet" aria-hidden /> Photo gallery
          </p>
          <p className="text-sm text-muted-foreground">The gallery add-on is not switched on for your studio yet.</p>
          <SupportButtons compact />
        </CardContent>
      </Card>
    )
  }

  if (!gallery) {
    // 502: Frameline refused us in a way only we can fix (the add-on is not linked properly).
    const mislinked = create.error instanceof ApiError && create.error.status === 502
    const choosable = !!drive?.connected && !drive.only && driveImport
    const from: PhotosFrom = picked ?? 'drive'
    // No Frameline plan of its own: the storage kind shows with a lock, and says what it takes.
    const locked = !!drive?.only
    return (
      <Card className="mt-4 border-warning/50">
        <CardContent className="flex flex-col items-start gap-3 p-5">
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <p className="flex items-center gap-2 text-sm font-semibold">
              <Images className="size-4 text-tone-violet" aria-hidden /> Photo gallery
            </p>
            <span className="flex items-center gap-3">
              <Link to="/galleries" className="text-sm font-medium text-primary hover:underline">
                See all galleries
              </Link>
              <GalleryGuide />
            </span>
          </div>
          <p className="text-sm text-muted-foreground">
            One link for {projectName}: guests open it, type the PIN, and see and download the photos.
          </p>
          {(choosable || locked) && (
            <div role="radiogroup" aria-label="Where the photos come from" className="grid w-full gap-2 sm:grid-cols-2">
              {KINDS.map((k) => (
                <button
                  key={k.value}
                  type="button"
                  role="radio"
                  aria-checked={from === k.value}
                  onClick={() => (locked && k.value === 'computer' ? void ask.storage() : setPicked(k.value))}
                  className={cn('rounded-lg border p-3 text-left', from === k.value ? 'border-primary bg-primary/5' : 'border-border hover:bg-muted/50')}
                >
                  <b className="flex items-center gap-1.5 text-sm">
                    {k.title}
                    {locked && k.value === 'computer' && <Lock className="size-3.5 text-muted-foreground" aria-hidden />}
                  </b>
                  <span className="text-xs text-muted-foreground">
                    {locked && k.value === 'computer' ? 'Upload from a computer. Needs a Frameline plan.' : k.text}
                  </span>
                </button>
              ))}
            </div>
          )}
          {locked && !driveImport && (
            <p className="text-sm text-warning">Photos are added from Google Drive, which comes with Pro and Studio Max.</p>
          )}
          <Button
            className="ipc-nudge"
            onClick={() => create.mutate(choosable ? { from } : {})}
            disabled={create.isPending}
          >
            <Images /> {create.isPending ? 'Making the gallery…' : 'Create gallery'}
          </Button>
          {mislinked && (
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm text-muted-foreground">The gallery add-on isn’t linked properly.</p>
              <BookCallButton size="sm" />
            </div>
          )}
        </CardContent>
      </Card>
    )
  }

  return (
    <GalleryReady
      projectId={projectId}
      projectName={projectName}
      gallery={gallery}
      live={live}
      trouble={trouble}
      planEnded={planEnded}
      client={client}
      drive={drive}
      driveImport={driveImport}
      onOpen={() => open.mutate('gallery')}
      opening={open.isPending}
    />
  )
}

function GalleryReady({
  projectId,
  projectName,
  gallery,
  live,
  trouble,
  planEnded,
  client,
  drive,
  driveImport,
  onOpen,
  opening,
}: {
  projectId: string
  projectName: string
  gallery: NonNullable<ProjectGallery['gallery']>
  live: ProjectGallery['live']
  trouble: ProjectGallery['trouble']
  planEnded: string | null
  client: ProjectGallery['client']
  drive: ProjectGallery['drive']
  driveImport: boolean
  onOpen: () => void
  opening: boolean
}) {
  const svg = useMemo(() => qrSvg(gallery.gallery_url), [gallery.gallery_url])
  // What Frameline says now, else what it said last time.
  const photos = live?.photo_count ?? gallery.photo_count
  const figures = galleryFigures(gallery)
  const ask = useGalleryAsk()
  // Without a Frameline plan photos come from Google Drive only, in the galleries from before too.
  const fromDrive = live?.photos_from === 'drive' || !!drive?.only
  const stuck = live?.photos_from === 'computer' && !!drive?.only
  // Green once there are photos to see; amber while the next thing is uploading them.
  const done = photos > 0

  const used = useMarkPhotoSharingUsed()
  const copy = async (text: string, what: string) => {
    used()
    try {
      await navigator.clipboard.writeText(text)
      toast.success(`${what} copied`)
    } catch {
      toast.error('Could not copy. Select it and copy by hand.')
    }
  }

  const message = `Your photos from ${projectName} are here: ${gallery.gallery_url}${gallery.pin ? `\nPIN: ${gallery.pin}` : ''}`
  const clientWa = client ? clientWhatsapp(client, projectName, gallery) : null

  return (
    <div className="mt-4 flex flex-col gap-4">
      <Card className={cn(done ? 'border-success/40 bg-success/[0.04]' : 'border-warning/50')}>
        <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
          <p className="flex items-center gap-2 text-sm">
            <Images className={cn('size-4', done ? 'text-success' : 'text-warning')} aria-hidden />
            {done ? (
              <span>
                <b>{photos}</b> {photos === 1 ? 'photo' : 'photos'} in the gallery
                {figures && <span className="text-muted-foreground"> · {figures}</span>}
              </span>
            ) : (
              <span>{stuck ? 'No photos yet.' : fromDrive ? 'No photos yet. Import them from Google Drive.' : 'No photos yet. Open the gallery to upload them.'}</span>
            )}
          </p>
          <div className="flex flex-wrap gap-2">
            <span className="flex items-center gap-3">
              <Link to="/galleries" className="text-sm font-medium text-primary hover:underline">
                See all galleries
              </Link>
              <GalleryGuide />
            </span>
            {live?.photos_from !== 'computer' && <DriveImportButton projectId={projectId} projectName={projectName} drive={drive} allowed={driveImport} light={fromDrive || (!!live && !live.photos_from && live.photo_count === 0)} />}
            <Button onClick={onOpen} disabled={opening} className={done || fromDrive ? undefined : 'ipc-nudge'}>
              <ExternalLink /> {opening ? 'Opening…' : done || fromDrive ? 'Open gallery' : 'Open gallery to upload'}
            </Button>
          </div>
          <DriveImportProgress projectId={projectId} enabled={!!drive?.import_available} />
          {live?.photos_from === 'computer' && (
            <p className="w-full text-xs text-muted-foreground">
              {stuck ? 'Storage gallery: adding photos needs a Frameline plan. ' : 'Storage gallery: photos are uploaded from a computer.'}
              {stuck && (
                <button type="button" className="font-medium text-primary hover:underline" onClick={() => void ask.storage()}>
                  How to get it
                </button>
              )}
              {!done && ' To import from Google Drive instead, change it in the gallery’s Settings while it is empty.'}
            </p>
          )}
          {live?.originals_in === 'drive' && (
            <p className={cn('flex w-full items-center gap-1.5 text-xs', drive?.needs_reconnect ? 'text-warning' : 'text-muted-foreground')}>
              <GoogleDriveIcon className="size-3.5" />
              {drive?.needs_reconnect
                ? 'Full-size photos are in Google Drive, which needs connecting again in Frameline. Until then guests get smaller copies.'
                : `Full-size photos are kept in ${drive?.email ? `${drive.email}’s` : 'your'} Google Drive.`}
            </p>
          )}
          {trouble === 'unreachable' && (
            <p className="w-full text-xs text-muted-foreground">The gallery app did not answer just now; the link below still works.</p>
          )}
          {trouble === 'misconfigured' && (
            <div className="flex w-full flex-wrap items-center gap-2">
              <p className="text-sm text-muted-foreground">The gallery add-on isn’t linked properly.</p>
              <BookCallButton size="sm" />
            </div>
          )}
          {planEnded && (
            <p className="w-full text-sm text-warning">Your Frameline plan ended on {galleryDate(planEnded)}. Renew it in Frameline.</p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="flex flex-col gap-4 p-4 sm:flex-row sm:items-start">
          <div className="flex min-w-0 flex-1 flex-col gap-3">
            <Field icon={Link2} label="Guests' link">
              <span className="truncate font-mono text-sm">{gallery.gallery_url}</span>
              <Button variant="outline" size="sm" onClick={() => void copy(gallery.gallery_url, 'Link')}>
                <Copy /> Copy
              </Button>
            </Field>
            {gallery.pin && (
              <Field icon={KeyRound} label="PIN">
                <span className="font-mono text-base font-semibold tracking-widest">{gallery.pin}</span>
                <Button variant="outline" size="sm" onClick={() => void copy(gallery.pin!, 'PIN')}>
                  <Copy /> Copy
                </Button>
              </Field>
            )}
            {gallery.full_access_pin && (
              <Field icon={KeyRound} label="Couple's PIN · shows every photo">
                <span className="font-mono text-base font-semibold tracking-widest">{gallery.full_access_pin}</span>
                <Button variant="outline" size="sm" onClick={() => void copy(gallery.full_access_pin!, 'PIN')}>
                  <Copy /> Copy
                </Button>
              </Field>
            )}
            <ExpiryLine expiresAt={gallery.expires_at} onRenew={onOpen} />
            {done ? (
              <div className="flex flex-wrap gap-2">
                {clientWa && (
                  <Button size="sm" asChild>
                    <a href={clientWa.href} target="_blank" rel="noreferrer noopener">
                      <MessageCircle /> Send to {clientWa.firstName}
                    </a>
                  </Button>
                )}
                <Button variant="outline" size="sm" asChild>
                  <a href={waShare(message)} target="_blank" rel="noreferrer noopener" onClick={() => void used()}>
                    <MessageCircle /> Send on WhatsApp
                  </a>
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    used()
                    void downloadQrPng(gallery.gallery_url, `${projectName} gallery`, projectName, gallery.pin ? `Scan for your photos · PIN ${gallery.pin}` : 'Scan for your photos').catch(() =>
                      toast.error('Could not make the QR image.'),
                    )
                  }}
                >
                  <Download /> Download QR
                </Button>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">Share once the photos are up.</p>
            )}
          </div>
          {done && (
            <span
              role="img"
              aria-label="QR code for the guests' link"
              className="size-32 shrink-0 self-center rounded-md border border-border bg-white p-1"
              // The generator's own SVG of our link: not user input.
              dangerouslySetInnerHTML={{ __html: svg }}
            />
          )}
        </CardContent>
      </Card>
    </div>
  )
}

/** "Open till 12 Oct 2027"; amber with Renew in the last 30 days, red once it has closed. */
function ExpiryLine({ expiresAt, onRenew }: { expiresAt: string | null; onRenew: () => void }) {
  if (!expiresAt) return null
  const days = daysUntil(expiresAt.slice(0, 10))
  const date = galleryDate(expiresAt)
  if (days > 30) return <p className="text-xs text-muted-foreground">Open till {date}</p>
  return (
    <p className={cn('flex flex-wrap items-center gap-2 text-sm', days < 0 ? 'text-destructive' : 'text-warning')}>
      {days < 0 ? `Closed on ${date}: guests can't open it.` : `Closes on ${date} (${days === 0 ? 'today' : `${days} ${days === 1 ? 'day' : 'days'}`}).`}
      <Button variant="outline" size="sm" onClick={onRenew}>
        Renew in Frameline
      </Button>
    </p>
  )
}

function Field({ icon: Icon, label, children }: { icon: typeof Link2; label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Icon className="size-3.5" aria-hidden /> {label}
      </span>
      <div className="flex min-w-0 items-center justify-between gap-2 rounded-md border border-border bg-card px-3 py-1.5">{children}</div>
    </div>
  )
}

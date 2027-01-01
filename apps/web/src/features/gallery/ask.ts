import { useNavigate } from '@tanstack/react-router'
import { useTalkToUs } from '@/features/billing/talk-to-us'
import { inStoreApp, upgradeWord } from '@/shared/platform/store-app'
import { useConfirm } from '@/shared/ui/confirm'

/**
 * What the gallery says when something isn't in the studio's plan, always as a
 * dialog with the next step on it (owner, 1 Jan 2027: "show some kind of
 * dialog there"). Inside the store app nothing is sold: the words alone.
 */
export function useGalleryAsk() {
  const confirm = useConfirm()
  const talk = useTalkToUs()
  const navigate = useNavigate()
  const sell = async (title: string, description: string, confirmLabel: string, go: () => void) => {
    const store = inStoreApp()
    const yes = await confirm({ title, description, confirmLabel: store ? 'OK' : confirmLabel, cancelLabel: 'Close' })
    if (yes && !store) go()
  }
  return {
    /** Uploading from a computer, storage, guest uploads: a Frameline plan of its own. */
    storage: () =>
      sell(
        'Storage needs a Frameline plan',
        'Your Studio AutoPilot plan includes galleries made from your Google Drive. Uploading from a computer, storing full-size photos in Frameline and guest uploads come with a separate Frameline plan.',
        'WhatsApp us',
        () => talk.say('Hi, I want a Frameline plan with storage and uploads from a computer.', 'Frameline plan with storage'),
      ),
    /** Starter: no Drive import. */
    starter: () =>
      sell('Import from Google Drive comes with Pro and Studio Max', 'Pick a shoot in your Google Drive and it becomes the gallery. The full-size photos stay in your Drive.', upgradeWord(), () =>
        void navigate({ to: '/settings/subscription' }),
      ),
    /** Frameline's own words when the plan's Drive gallery photos are used up. */
    full: (message: string) =>
      sell('No room for more photos', message, 'WhatsApp us', () => talk.say('Hi, please add more Google Drive gallery photos to my Studio AutoPilot plan.', 'More Google Drive gallery photos')),
  }
}

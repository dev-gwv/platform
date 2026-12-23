import { Link } from '@tanstack/react-router'
import { Sparkles } from 'lucide-react'
import { ApiKeysCard } from '@/features/brain/ApiKeysCard'
import { OwnAiCard } from '@/features/brain/OwnAiCard'
import { useBrainState } from '@/features/brain/api'
import { AuthedPage } from '@/shared/layout/AuthedPage'
import { PageHeader } from '@/shared/layout/page-header'
import { Button } from '@/shared/ui/button'
import { SkeletonList } from '@/shared/ui/skeleton'
import { EmptyState, ErrorState } from '@/shared/ui/states'

/** The studio's own AI for the brain, and the keys that take the studio into ChatGPT or Claude (0345). */
export function AiSettingsPage() {
  return (
    <AuthedPage module="settings">
      <AiSettings />
    </AuthedPage>
  )
}

function AiSettings() {
  const state = useBrainState()
  return (
    <>
      <PageHeader
        title="AI"
        actions={
          <Button asChild variant="outline">
            <Link to="/ai/brain">
              <Sparkles aria-hidden /> Open the brain
            </Link>
          </Button>
        }
      />
      {state.isLoading ? (
        <SkeletonList rows={3} />
      ) : !state.data ? (
        <ErrorState error={state.error} onRetry={() => void state.refetch()} />
      ) : !state.data.can_set_up ? (
        <EmptyState title="Only the owner or an admin can set this up" />
      ) : (
        <div className="flex max-w-3xl flex-col gap-5">
          <OwnAiCard />
          <ApiKeysCard />
        </div>
      )}
    </>
  )
}

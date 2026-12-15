import { AuthedPage } from '@/shared/layout/AuthedPage'
import { SuccessAdmin } from '@/features/success/admin/AdminPage'

/** The Success Tracker for the studio (0324): a card on AI, owners and admins only. */
export function SuccessAdminPage() {
  return (
    <AuthedPage module="success_tracker">
      <SuccessAdmin />
    </AuthedPage>
  )
}

import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { toast } from 'sonner'
import { z } from '@ipc/contracts'
import { callApi } from '@/shared/api/client'
import { useAuth } from '@/shared/auth/AuthProvider'
import { Button } from '@/shared/ui/button'
import { Card, CardContent } from '@/shared/ui/card'
import { Dialog, DialogContent } from '@/shared/ui/dialog'
import { Input, Label, Textarea } from '@/shared/ui/input'

/**
 * Delete my account, on the website too (0329): Google Play asks for a way to
 * ask for deletion without the app. The same POST /auth/delete-account as the
 * app: the login stops working at once, the data goes within 30 days (the
 * Data Deletion page), and an owner's request covers the studio's data.
 * Quiet at the foot of My profile; red only on hover (CLAUDE.md colours).
 */
export function DeleteAccountCard() {
  const { session, signOut } = useAuth()
  const [open, setOpen] = useState(false)
  const [confirm, setConfirm] = useState('')
  const [reason, setReason] = useState('')
  const owner = !!session?.is_owner
  const del = useMutation({
    mutationFn: () =>
      callApi('/auth/delete-account', { method: 'POST', body: { confirm: 'DELETE', reason: reason.trim() || undefined }, responseSchema: z.object({ ok: z.boolean() }) }),
    onSuccess: async () => {
      toast.success('Your account is being deleted. Your data will be removed within 30 days.')
      setOpen(false)
      await signOut()
    },
    onError: (e: Error) => toast.error(e.message),
  })

  return (
    <Card className="mt-6">
      <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div>
          <h2 className="font-semibold">Delete my account</h2>
          <p className="text-sm text-muted-foreground">Stops your login now; your data is removed within 30 days.</p>
        </div>
        <Button variant="outline" className="hover:border-destructive hover:bg-destructive/10 hover:text-destructive" onClick={() => setOpen(true)}>
          Delete my account
        </Button>
      </CardContent>
      <Dialog
        open={open}
        onOpenChange={(v) => {
          setOpen(v)
          // Closed: nothing stays typed, so reopening never shows DELETE ready to press.
          if (!v) {
            setConfirm('')
            setReason('')
          }
        }}
      >
        <DialogContent className="sm:max-w-md" title="Delete my account" description="Your login stops working straight away, on every phone and computer.">
          <div className="flex flex-col gap-3">
            <p className="text-sm">Your data is removed within 30 days, apart from what the law requires us to keep, such as payment records.</p>
            {owner && <p className="text-sm font-semibold">You own this studio, so its projects, clients, leads and team data are deleted too.</p>}
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="del-reason">Why are you leaving? (optional)</Label>
              <Textarea id="del-reason" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="del-confirm">Type DELETE to confirm</Label>
              <Input id="del-confirm" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" />
            </div>
            <Button variant="destructive" disabled={confirm.trim() !== 'DELETE' || del.isPending} onClick={() => del.mutate()}>
              {del.isPending ? 'Deleting…' : 'Delete my account'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </Card>
  )
}

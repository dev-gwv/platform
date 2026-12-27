/**
 * Paying for a plan on the platform's own UPI QR (0350, owner 28 Dec): the
 * words and the figure, kept apart from the dialog so they can be tested.
 */

/** The exact amount to pay, paise and all: ₹35,385.84. Never rounded, never hidden. */
export function exactRupees(amount: number): string {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount)
}

/** What the payer's UPI app shows as the note, so the payment can be matched to its studio. */
export function upiPlanNote(planName: string, studio: string): string {
  return `${planName} - ${studio}`.replace(/[^A-Za-z0-9 .-]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 50)
}

/** The line under "I've paid": what is still missing, or that it is ready. */
export function upiStepWords(hasShot: boolean, uploading: boolean): string {
  if (uploading) return 'Adding your screenshot…'
  return hasShot ? 'Screenshot added · press I\'ve paid' : 'Pay first, then add the payment screenshot here.'
}

import type { UpiPayment } from '@ipc/contracts'

/** How many QR payments still wait for the owner to look at PhonePe. */
export function upiWaiting(rows: Pick<UpiPayment, 'check_result'>[]): number {
  return rows.filter((r) => !r.check_result).length
}

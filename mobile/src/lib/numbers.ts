/** Small number rules the phone screens share; plain functions, tested. */

/** "1,50,000", "₹ 15,000", "15000.50" -> a number; anything else -> null (the website's parseAmount). */
export function parseAmount(raw: string): number | null {
  const t = raw.replace(/[₹,\s]/g, '').replace(/^rs\.?/i, '')
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null
  const n = Number(t)
  return n > 0 ? n : null
}

/** A number as WhatsApp wants it: digits, India's 91 in front of a 10-digit number. */
export function waNumber(phone: string | null | undefined): string | null {
  const d = (phone ?? '').replace(/\D/g, '').replace(/^0+/, '')
  if (d.length === 10) return `91${d}`
  return d.length >= 11 && d.length <= 15 ? d : null
}

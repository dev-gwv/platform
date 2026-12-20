import { Lock } from 'lucide-react'
import { ENQUIRY_FIELD_KEYS, type EnquiryFieldSetting, type EnquiryFields, type QrFieldKey, type QrFields } from '@ipc/contracts'
import { cn } from '@/shared/ui/cn'
import { LIST_LABEL } from './form-fields'

/** What a wedding QR asks when it has made no choice of its own (0313). */
export const WEDDING_BASE_FIELDS: EnquiryFields = {
  email: 'optional',
  event_type: 'off',
  event_date: 'optional',
  city: 'optional',
  services: 'off',
  guests: 'off',
  budget: 'off',
  message: 'off',
}

const WORDS: Record<EnquiryFieldSetting, string> = { off: "Don't ask", optional: 'Optional', required: 'Must answer' }

/** This QR's setting for one fixed question: its own choice, else the base. */
export function qrSetting(k: QrFieldKey, own: QrFields, base: EnquiryFields): EnquiryFieldSetting {
  return own[k] ?? (k === 'name' || k === 'wedding_soon' ? 'required' : base[k])
}

/**
 * Which fixed questions one QR asks (owner, 20 Dec: "whatever they want to
 * remove, they should be able to remove"; 0333). Every one can be switched
 * off, made optional or must-answer; only the mobile number stays, because a
 * lead is followed up on it.
 */
export function QrFieldsEditor({
  value,
  onChange,
  base,
  wedding,
}: {
  value: QrFields
  onChange: (v: QrFields) => void
  /** The form's fields (a partner QR) or a wedding QR's few. */
  base: EnquiryFields
  wedding: boolean
}) {
  const rows: { key: QrFieldKey; label: string; choices: EnquiryFieldSetting[] }[] = [
    { key: 'name', label: 'Name', choices: ['off', 'optional', 'required'] },
    ...(wedding ? [{ key: 'wedding_soon' as const, label: 'Do you have a wedding in the coming months?', choices: ['off', 'required'] as EnquiryFieldSetting[] }] : []),
    ...ENQUIRY_FIELD_KEYS.map((k) => ({
      key: k,
      label: wedding && k === 'event_date' ? 'When is the wedding?' : wedding && k === 'city' ? 'Where is it?' : LIST_LABEL[k],
      choices: ['off', 'optional', 'required'] as EnquiryFieldSetting[],
    })),
  ]
  return (
    <ul className="flex flex-col divide-y divide-border rounded-xl border border-border">
      <li className="flex items-center justify-between gap-3 px-3 py-2.5">
        <span className="text-sm font-medium">Mobile number</span>
        <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
          <Lock className="size-3.5" aria-hidden /> Always asked
        </span>
      </li>
      {rows.map((r) => {
        const cur = qrSetting(r.key, value, base)
        return (
          <li key={r.key} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
            <span className="text-sm font-medium">
              {r.label}
              {wedding && (r.key === 'event_date' || r.key === 'city') && cur !== 'off' && qrSetting('wedding_soon', value, base) !== 'off' && (
                <span className="block text-xs font-normal text-muted-foreground">Asked after a Yes to the wedding question</span>
              )}
            </span>
            <span className="inline-flex rounded-lg border border-border bg-muted/40 p-0.5" role="radiogroup" aria-label={r.label}>
              {r.choices.map((s) => (
                <button
                  key={s}
                  type="button"
                  role="radio"
                  aria-checked={cur === s}
                  onClick={() => onChange({ ...value, [r.key]: s })}
                  className={cn(
                    'rounded-md px-2.5 py-1 text-xs font-semibold transition-colors',
                    cur === s ? (s === 'off' ? 'bg-foreground/80 text-background' : 'bg-primary text-primary-foreground') : 'text-muted-foreground hover:bg-accent',
                  )}
                >
                  {r.key === 'wedding_soon' && s === 'required' ? 'Ask' : WORDS[s]}
                </button>
              ))}
            </span>
          </li>
        )
      })}
    </ul>
  )
}

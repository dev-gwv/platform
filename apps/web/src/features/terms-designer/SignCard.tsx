import { useState } from 'react'
import { CheckCircle2, Loader2 } from 'lucide-react'
import type { TermsLang } from '@ipc/contracts'
import { ApiError } from '@/shared/api/client'
import { Button } from '@/shared/ui/button'
import { Input, Label } from '@/shared/ui/input'
import { SignaturePad } from '@/shared/ui/signature-pad'
import type { SignInput } from './api'

const WORDS = {
  en: { name: 'Your full name', sign: 'Sign with your finger', agree: 'I agree', record: 'Your name, signature, time and IP address are kept as proof of your agreement.', fail: 'We could not record your signature. Please try again.' },
  hi: { name: 'आपका पूरा नाम', sign: 'उँगली से साइन करें', agree: 'मुझे मंज़ूर है', record: 'आपकी सहमति के सबूत के तौर पर आपका नाम, साइन, समय और IP पता रखा जाता है।', fail: 'आपका साइन दर्ज नहीं हो पाया। कृपया फिर से कोशिश करें।' },
} as const

const HI_PAD = { hint: 'उँगली से लिखें', signed: 'साइन हो गया', clear: 'मिटाएँ' }

/** Name, finger signature, I agree: on the client's phone or the studio's own. */
export function SignCard({ name: known, lang, onSign }: { name: string; lang: TermsLang; onSign: (s: SignInput) => Promise<unknown> }) {
  const w = WORDS[lang]
  const [name, setName] = useState(known)
  const [signature, setSignature] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function agree() {
    if (!signature) return
    setBusy(true)
    setError(null)
    try {
      await onSign({ name: name.trim(), signature, lang })
    } catch (e) {
      setError(e instanceof ApiError && lang === 'en' ? e.message : w.fail)
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 shadow-lg sm:p-6" lang={lang}>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="sign-name">{w.name}</Label>
        <Input id="sign-name" className="h-12 text-[16px]" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <SignaturePad onChange={setSignature} label={w.sign} {...(lang === 'hi' ? { words: HI_PAD } : {})} />
      {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
      <Button size="lg" className="h-12 text-base" disabled={busy || name.trim().length < 2 || !signature} onClick={() => void agree()}>
        {busy ? <Loader2 className="animate-spin" /> : <CheckCircle2 />} {w.agree}
      </Button>
      <p className="text-center text-xs text-muted-foreground">{w.record}</p>
    </section>
  )
}

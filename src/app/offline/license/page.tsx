'use client'
// Licence status and renewal for the offline edition. The code comes from the
// seller (signed by the cloud) and is checked on this PC with no internet.
import { Loader2, ShieldCheck, ShieldAlert, Copy, Check, RefreshCw } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { licenseLine } from '@/components/offline/licenseLine'
import {
  OfflineShell,
  ErrorNote,
  inputCls,
  buttonCls,
  fill,
  fetchOfflineStatus,
  type OfflineStatus,
} from '@/components/offline/OfflineShell'
import { useLanguage } from '@/lib/i18n/LanguageContext'

export default function OfflineLicensePage() {
  const { t } = useLanguage()
  const router = useRouter()
  const [status, setStatus] = useState<OfflineStatus | null>(null)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  const [copied, setCopied] = useState<string | null>(null)
  const [checking, setChecking] = useState(false)

  // The PC asks the online system for its code (the seller made one for this Install ID).
  const checkOnline = async () => {
    setChecking(true)
    setError(null)
    setSaved(null)
    try {
      const before = status?.license.validUntil
      const res = await fetch('/offline/v1/check-in', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json) {
        setError(json?.error ?? t.rl_failed)
        return
      }
      setStatus(json)
      if (!json.checkedIn) setError(t.off_lic_check_offline)
      else if (json.license?.validUntil && json.license.validUntil !== before)
        setSaved(fill(t.off_lic_applied, { date: json.license.validUntil }))
      else setSaved(t.off_lic_check_none)
    } catch {
      setError(t.rl_failed)
    } finally {
      setChecking(false)
    }
  }

  const copyId = async (id: string) => {
    await navigator.clipboard?.writeText(id).catch(() => {})
    setCopied(id)
    setTimeout(() => setCopied(null), 2000)
  }

  useEffect(() => {
    fetchOfflineStatus().then(s => {
      if (s && !s.activated) router.replace('/offline/setup')
      else setStatus(s)
    })
  }, [router])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    setSaved(null)
    try {
      const res = await fetch('/offline/v1/license', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok) {
        setError(json?.error ?? t.rl_failed)
        return
      }
      setStatus(json)
      setCode('')
      setSaved(fill(t.off_lic_applied, { date: json.license.validUntil }))
    } catch {
      setError(t.rl_failed)
    } finally {
      setBusy(false)
    }
  }

  const usable =
    status &&
    (status.license.state === 'valid' || status.license.state === 'ending' || status.license.state === 'grace')
  const good = status?.license.state === 'valid'

  return (
    <OfflineShell title={t.off_lic_title} subtitle={status?.restaurant?.name}>
      {status && (
        <p className={`flex items-start gap-2 text-sm ${good ? 'text-emerald-300' : 'text-amber-300'}`}>
          {good ? <ShieldCheck className="w-5 h-5 shrink-0" /> : <ShieldAlert className="w-5 h-5 shrink-0" />}
          {licenseLine(t, status.license)}
        </p>
      )}
      {status?.restaurant && (
        <div className="rounded-xl bg-white/[0.04] border border-white/10 px-4 py-3 space-y-2.5">
          <p className="text-xs text-white/55">{t.off_lic_id}</p>
          {[
            { label: t.off_lic_rid, value: status.restaurant.id },
            { label: t.off_lic_iid, value: status.install.id },
          ].map(({ label, value }) => (
            <div key={label} className="space-y-1">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-white/40">{label}</p>
              <div className="flex items-center gap-2">
                <span className="flex-1 font-mono text-xs text-white break-all select-all" dir="ltr">
                  {value}
                </span>
                <button
                  type="button"
                  onClick={() => copyId(value)}
                  className="shrink-0 flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 text-xs text-white/70 border border-white/10"
                >
                  {copied === value ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copied === value ? t.off_copied : t.off_copy}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
      <form onSubmit={submit} className="space-y-3">
        <label className="block text-xs font-medium text-white/55">{t.off_lic_code}</label>
        <textarea
          value={code}
          onChange={e => setCode(e.target.value)}
          rows={3}
          dir="ltr"
          spellCheck={false}
          placeholder="CG2-XXXXX-XXXXX-…"
          className={`${inputCls} font-mono resize-none`}
        />
        {error && <ErrorNote text={error} />}
        {saved && <p className="text-xs text-emerald-300">{saved}</p>}
        <button type="submit" disabled={busy || code.trim().length < 20} className={buttonCls}>
          {busy && <Loader2 className="w-4 h-4 animate-spin" />}
          {t.off_lic_apply}
        </button>
      </form>
      <button
        type="button"
        onClick={checkOnline}
        disabled={checking}
        className="w-full py-2.5 rounded-2xl bg-white/5 hover:bg-white/10 disabled:opacity-40 text-white/70 text-sm font-semibold transition-colors flex items-center justify-center gap-2"
      >
        {checking ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
        {t.off_lic_check}
      </button>
      {usable && (
        <button
          onClick={() => router.replace('/dashboard')}
          className="w-full py-2.5 rounded-2xl bg-white/5 hover:bg-white/10 text-white/70 text-sm font-semibold transition-colors"
        >
          {t.off_continue}
        </button>
      )}
    </OfflineShell>
  )
}

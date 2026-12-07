'use client'
import { motion, type Variants } from 'framer-motion'
import { KeyRound, Loader2, Check, AlertTriangle } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useLanguage } from '@/lib/i18n/LanguageContext'
import { cn } from '@/lib/utils'
import { backupErrorText } from './backupErrors'

// Settings → Database → Backup Password. The password itself never leaves
// this form except to the server over HTTPS; it is not stored anywhere — the
// server keeps only a key that the password opens.

type Mode = 'set' | 'change' | 'new'

const inputCn =
  'w-full px-3.5 py-2.5 rounded-xl bg-white/5 border border-white/10 text-sm text-white placeholder-white/25 focus:outline-none focus:border-emerald-500/50 transition-all'

export function BackupPasswordCard({ variants }: { variants?: Variants }) {
  const { t } = useLanguage()
  const [loading, setLoading] = useState(true)
  const [isSet, setIsSet] = useState(false)
  const [mode, setMode] = useState<Mode | null>(null)
  const [current, setCurrent] = useState('')
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [pin, setPin] = useState('')
  const [understood, setUnderstood] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => {
    fetch('/api/settings/database/backup-key', { cache: 'no-store' })
      .then(r => r.json())
      .then(j => setIsSet(!!j?.set))
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [])

  const open = (m: Mode) => {
    setMode(m)
    setCurrent('')
    setPw('')
    setPw2('')
    setPin('')
    setUnderstood(false)
    setMsg(null)
  }

  const tooShort = pw.length > 0 && pw.length < 8
  const mismatch = pw2.length > 0 && pw !== pw2
  const canSave =
    !!mode && pw.length >= 8 && pw === pw2 && pin.length >= 4 && understood && (mode !== 'change' || current.length > 0)

  const save = async () => {
    if (!canSave || !mode) return
    setBusy(true)
    setMsg(null)
    try {
      const res = await fetch('/api/settings/database/backup-key', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: mode, pin, password: pw, currentPassword: current }),
      })
      const j = await res.json().catch(() => null)
      if (!res.ok) throw new Error(backupErrorText(t, j?.code))
      setIsSet(true)
      setMode(null)
      setMsg({ ok: true, text: t.db_backup_pw_saved })
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : t.db_err_generic })
    }
    setBusy(false)
  }

  return (
    <motion.div
      variants={variants}
      className="rounded-2xl border border-white/10 bg-white/3 backdrop-blur-xl overflow-hidden"
    >
      <div className="px-5 py-4 border-b border-white/8 flex items-center gap-3">
        <KeyRound className="w-4 h-4 text-emerald-400" />
        <p className="text-sm font-semibold text-white">{t.db_backup_pw_title}</p>
      </div>
      <div className="px-5 py-4 space-y-3">
        <p className="text-xs text-white/40">{t.db_backup_pw_desc}</p>
        <div className="flex items-start gap-2 p-3 rounded-xl bg-amber-500/8 border border-amber-500/20">
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <p className="text-xs text-amber-300/90 leading-relaxed font-medium">{t.db_backup_pw_warning}</p>
        </div>

        {loading ? (
          <div className="h-10 rounded-xl bg-white/5 animate-pulse" />
        ) : mode === null ? (
          <div className="flex flex-wrap items-center gap-2">
            <p className={cn('text-sm flex-1 min-w-[12rem]', isSet ? 'text-emerald-400' : 'text-rose-400')}>
              {isSet ? t.db_backup_pw_is_set : t.db_backup_pw_not_set}
            </p>
            {isSet ? (
              <>
                <button
                  onClick={() => open('change')}
                  className="px-4 py-2 rounded-xl bg-emerald-500/15 border border-emerald-500/25 text-emerald-400 text-sm font-medium hover:bg-emerald-500/25 transition-all"
                >
                  {t.db_backup_pw_change_btn}
                </button>
                <button onClick={() => open('new')} className="text-xs text-white/40 hover:text-white/70 underline">
                  {t.db_backup_pw_forgot}
                </button>
              </>
            ) : (
              <button
                onClick={() => open('set')}
                className="px-4 py-2 rounded-xl bg-emerald-500/15 border border-emerald-500/25 text-emerald-400 text-sm font-medium hover:bg-emerald-500/25 transition-all"
              >
                {t.db_backup_pw_set_btn}
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-2.5">
            {mode === 'new' && (
              <p className="text-xs bg-rose-500/10 border border-rose-500/20 text-rose-300 px-3 py-2 rounded-lg">
                {t.db_backup_pw_forgot_warn}
              </p>
            )}
            {mode === 'change' && (
              <input
                type="password"
                autoComplete="off"
                value={current}
                onChange={e => setCurrent(e.target.value)}
                placeholder={t.db_backup_pw_current}
                className={inputCn}
              />
            )}
            <input
              type="password"
              autoComplete="new-password"
              value={pw}
              onChange={e => setPw(e.target.value)}
              placeholder={t.db_backup_pw_new}
              className={inputCn}
            />
            <input
              type="password"
              autoComplete="new-password"
              value={pw2}
              onChange={e => setPw2(e.target.value)}
              placeholder={t.db_backup_pw_repeat}
              className={inputCn}
            />
            <p className={cn('text-[11px]', tooShort || mismatch ? 'text-rose-400' : 'text-white/30')}>
              {mismatch ? t.db_backup_pw_mismatch : t.db_backup_pw_min}
            </p>
            <input
              type="password"
              inputMode="numeric"
              autoComplete="off"
              maxLength={8}
              value={pin}
              onChange={e => setPin(e.target.value.replace(/\D/g, ''))}
              placeholder={t.db_owner_pin}
              className={cn(inputCn, 'tracking-[0.3em]')}
            />
            <label className="flex items-start gap-2 text-xs text-white/60 cursor-pointer">
              <input
                type="checkbox"
                checked={understood}
                onChange={e => setUnderstood(e.target.checked)}
                className="mt-0.5 accent-emerald-500"
              />
              {t.db_backup_pw_understood}
            </label>
            <div className="flex gap-2 pt-1">
              <button
                onClick={() => setMode(null)}
                className="flex-1 py-2.5 rounded-xl bg-white/5 border border-white/10 text-white/50 text-sm hover:bg-white/8 transition-all"
              >
                {t.cancel}
              </button>
              <button
                onClick={save}
                disabled={!canSave || busy}
                className="flex-1 py-2.5 rounded-xl bg-emerald-500/20 border border-emerald-500/30 text-emerald-300 text-sm font-medium hover:bg-emerald-500/30 disabled:opacity-40 disabled:cursor-not-allowed transition-all flex items-center justify-center gap-2"
              >
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                {mode === 'change' ? t.db_backup_pw_change_btn : t.db_backup_pw_set_btn}
              </button>
            </div>
          </div>
        )}

        {msg && (
          <p
            className={cn(
              'text-xs px-3 py-2 rounded-lg border',
              msg.ok
                ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400'
                : 'bg-rose-500/10 border-rose-500/20 text-rose-400',
            )}
          >
            {msg.text}
          </p>
        )}
      </div>
    </motion.div>
  )
}

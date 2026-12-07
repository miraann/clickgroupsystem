'use client'
import { motion, type Variants } from 'framer-motion'
import { Upload, Loader2, Check, AlertTriangle, FileLock2, Search } from 'lucide-react'
import { useRef, useState } from 'react'
import { useLanguage } from '@/lib/i18n/LanguageContext'
import { cn } from '@/lib/utils'
import { backupErrorText } from './backupErrors'

// Settings → Database → Restore from Backup (.cgbak day-close files).
// 1. choose the file + its backup password → "Check File" shows what would change
// 2. owner PIN + the restaurant's sign-in password → restore (one transaction)

type Counts = Record<string, { insert: number; update: number; skip: number }>
interface Preview {
  business_date: string | null
  counts: Counts
  skipped: { table: string; reason: string }[]
}
type Step = 'pick' | 'checking' | 'preview' | 'restoring' | 'done'

const MAIN_TABLES = ['orders', 'order_items', 'invoices', 'expenses', 'customers', 'menu_items', 'staff'] as const
const LABEL_KEY = {
  orders: 'db_tbl_orders',
  order_items: 'db_tbl_order_items',
  invoices: 'db_tbl_invoices',
  expenses: 'db_tbl_expenses',
  customers: 'db_tbl_customers',
  menu_items: 'db_tbl_menu_items',
  staff: 'db_tbl_staff',
} as const

const inputCn =
  'w-full px-3.5 py-2.5 rounded-xl bg-white/5 border border-white/10 text-sm text-white placeholder-white/25 focus:outline-none focus:border-violet-500/50 transition-all'

export function RestoreBackupCard({ variants }: { variants?: Variants }) {
  const { t } = useLanguage()
  const fileRef = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [backupPw, setBackupPw] = useState('')
  const [pin, setPin] = useState('')
  const [password, setPassword] = useState('')
  const [step, setStep] = useState<Step>('pick')
  const [preview, setPreview] = useState<Preview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)

  const reset = () => {
    setFile(null)
    setBackupPw('')
    setPin('')
    setPassword('')
    setPreview(null)
    setError(null)
    setDone(null)
    setStep('pick')
    if (fileRef.current) fileRef.current.value = ''
  }

  const send = async (s: 'preview' | 'apply') => {
    const form = new FormData()
    form.append('file', file!)
    form.append('step', s)
    form.append('backupPassword', backupPw)
    if (s === 'apply') {
      form.append('pin', pin)
      form.append('password', password)
    }
    const res = await fetch('/api/settings/database/restore', { method: 'POST', body: form })
    const j = await res.json().catch(() => null)
    if (!res.ok) throw new Error(backupErrorText(t, j?.code, j?.detail))
    return j as Preview & { applied: boolean }
  }

  const check = async () => {
    if (!file || !backupPw) return
    setError(null)
    setStep('checking')
    try {
      setPreview(await send('preview'))
      setStep('preview')
    } catch (e) {
      setError(e instanceof Error ? e.message : t.db_err_generic)
      setStep('pick')
    }
  }

  const restore = async () => {
    if (pin.length < 4 || !password) return
    setError(null)
    setStep('restoring')
    try {
      const r = await send('apply')
      const all = Object.values(r.counts)
      setDone(
        t.db_restore_done_counts
          .replace('{n}', String(all.reduce((s, c) => s + c.insert, 0)))
          .replace('{u}', String(all.reduce((s, c) => s + c.update, 0))),
      )
      setStep('done')
    } catch (e) {
      setError(e instanceof Error ? e.message : t.db_err_generic)
      setStep('preview')
    }
  }

  const counts = preview?.counts ?? {}
  const other = Object.entries(counts)
    .filter(([k]) => !(MAIN_TABLES as readonly string[]).includes(k))
    .reduce((s, [, c]) => ({ insert: s.insert + c.insert, update: s.update + c.update }), { insert: 0, update: 0 })
  const skipped = Object.values(counts).reduce((s, c) => s + c.skip, 0)
  const total = Object.values(counts).reduce((s, c) => s + c.insert + c.update, 0)
  const line = (label: string, c: { insert: number; update: number }) =>
    t.db_restore_line.replace('{label}', label).replace('{new}', String(c.insert)).replace('{upd}', String(c.update))

  return (
    <motion.div
      variants={variants}
      className="rounded-2xl border border-white/10 bg-white/3 backdrop-blur-xl overflow-hidden"
    >
      <div className="px-5 py-4 border-b border-white/8 flex items-center gap-3">
        <Upload className="w-4 h-4 text-violet-400" />
        <p className="text-sm font-semibold text-white">{t.db_restore_title}</p>
      </div>
      <div className="px-5 py-4 space-y-3">
        <p className="text-xs text-white/40 leading-relaxed">{t.db_restore_cgbak_hint}</p>

        {(step === 'pick' || step === 'checking') && (
          <>
            <button
              onClick={() => fileRef.current?.click()}
              className={cn(
                'w-full py-5 rounded-xl border-2 border-dashed transition-all flex flex-col items-center gap-1.5 text-sm',
                file
                  ? 'border-violet-500/40 text-violet-300'
                  : 'border-white/12 text-white/35 hover:text-white/55 hover:border-white/22',
              )}
            >
              <FileLock2 className="w-5 h-5" />
              <span dir="ltr" className="truncate max-w-full px-3">
                {file ? file.name : t.db_restore_pick}
              </span>
            </button>
            <input
              type="password"
              autoComplete="off"
              value={backupPw}
              onChange={e => setBackupPw(e.target.value)}
              placeholder={t.db_restore_backup_pw}
              className={inputCn}
            />
            <button
              onClick={check}
              disabled={!file || !backupPw || step === 'checking'}
              className="w-full py-2.5 rounded-xl bg-violet-500/20 border border-violet-500/30 text-violet-300 text-sm font-medium hover:bg-violet-500/30 disabled:opacity-40 disabled:cursor-not-allowed transition-all flex items-center justify-center gap-2"
            >
              {step === 'checking' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
              {t.db_restore_check}
            </button>
          </>
        )}

        {(step === 'preview' || step === 'restoring') && preview && (
          <div className="space-y-3">
            {preview.business_date && (
              <p className="text-xs font-semibold text-white/60">
                {t.db_restore_from.replace('{date}', preview.business_date)}
              </p>
            )}
            {total === 0 ? (
              <p className="text-sm text-white/60">{t.db_restore_nothing}</p>
            ) : (
              <div className="rounded-xl bg-white/5 border border-white/8 px-3.5 py-3 space-y-1">
                <p className="text-xs font-semibold text-white/50 mb-1">{t.db_restore_preview_title}</p>
                {MAIN_TABLES.filter(k => counts[k] && counts[k].insert + counts[k].update > 0).map(k => (
                  <p key={k} className="text-sm text-white/80">
                    {line(t[LABEL_KEY[k]], counts[k])}
                  </p>
                ))}
                {other.insert + other.update > 0 && (
                  <p className="text-sm text-white/60">{line(t.db_tbl_other, other)}</p>
                )}
              </div>
            )}
            {skipped > 0 && (
              <p className="flex items-start gap-1.5 text-xs text-amber-400/90">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-px" />
                {t.db_restore_skip_note.replace('{n}', String(skipped))}
              </p>
            )}
            {total > 0 && (
              <>
                <p className="text-xs text-white/40">{t.db_restore_confirm_hint}</p>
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
                <input
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  placeholder={t.db_account_password}
                  className={inputCn}
                />
              </>
            )}
            <div className="flex gap-3 pt-1">
              <button
                onClick={reset}
                className="flex-1 py-2.5 rounded-xl bg-white/5 border border-white/10 text-white/50 text-sm hover:bg-white/8 transition-all"
              >
                {t.cancel}
              </button>
              {total > 0 && (
                <button
                  onClick={restore}
                  disabled={pin.length < 4 || !password || step === 'restoring'}
                  className="flex-1 py-2.5 rounded-xl bg-violet-500/20 border border-violet-500/30 text-violet-300 text-sm font-medium hover:bg-violet-500/30 disabled:opacity-40 disabled:cursor-not-allowed transition-all flex items-center justify-center gap-2"
                >
                  {step === 'restoring' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
                  {step === 'restoring' ? t.db_restoring : t.db_restore_now}
                </button>
              )}
            </div>
          </div>
        )}

        {step === 'done' && (
          <div className="py-4 flex flex-col items-center gap-2 text-emerald-400 text-sm text-center">
            <div className="w-10 h-10 rounded-full bg-emerald-500/15 border border-emerald-500/25 flex items-center justify-center">
              <Check className="w-5 h-5" />
            </div>
            {t.db_restore_complete}
            {done && <p className="text-xs text-white/50">{done}</p>}
            <button onClick={reset} className="text-xs text-white/35 hover:text-white/55 transition-colors">
              {t.db_restore_another}
            </button>
          </div>
        )}

        {error && (
          <p className="text-xs bg-rose-500/10 border border-rose-500/20 text-rose-400 px-3 py-2 rounded-lg">{error}</p>
        )}

        <input
          ref={fileRef}
          type="file"
          accept=".cgbak"
          className="hidden"
          onChange={e => {
            setFile(e.target.files?.[0] ?? null)
            setError(null)
          }}
        />
      </div>
    </motion.div>
  )
}

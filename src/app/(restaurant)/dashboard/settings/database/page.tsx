'use client'
import { useState, useEffect, useRef, useMemo } from 'react'
import { motion, AnimatePresence, type Variants } from 'framer-motion'
import {
  Database, Download, Upload, Trash2, ShieldAlert,
  Clock, HardDrive, FileJson, AlertTriangle, Check,
  Loader2, RefreshCw, Users, ShoppingCart,
  UtensilsCrossed, CalendarDays, UserCheck, Package, FolderOpen,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { backupMode, getBackupFolder, chooseBackupFolder, clearBackupFolder, type BackupMode } from '@/lib/backupFolder'
import { useLanguage } from '@/lib/i18n/LanguageContext'
import { createClient } from '@/lib/supabase/client'
import { useRestaurantSettings } from '@/hooks/useRestaurantSettings'
import { SaveButton } from '@/components/ui/SaveButton'
import { ToggleSwitch } from '@/components/ui/ToggleSwitch'

// ── Types ────────────────────────────────────────────────────────
interface DbSettings {
  retention_enabled: boolean
  retention_days:    number
}

const DEFAULTS: DbSettings = {
  retention_enabled: false,
  retention_days:    90,
}

const RETENTION_OPTIONS = [
  { value: 30,  labelKey: 'db_ret_30'  as const },
  { value: 60,  labelKey: 'db_ret_60'  as const },
  { value: 90,  labelKey: 'db_ret_90'  as const },
  { value: 180, labelKey: 'db_ret_6mo' as const },
  { value: 365, labelKey: 'db_ret_1yr' as const },
]

// ── Animation ────────────────────────────────────────────────────
const CONTAINER: Variants = {
  hidden: {},
  show:   { transition: { staggerChildren: 0.07 } },
}
const ITEM: Variants = {
  hidden: { opacity: 0, y: 16 },
  show:   { opacity: 1, y: 0, transition: { duration: 0.4, ease: 'circOut' as const } },
}

// ── Page ─────────────────────────────────────────────────────────
export default function DatabasePage() {
  const { t } = useLanguage()
  const supabase = useMemo(() => createClient(), [])
  const { restaurantId, settings, setSettings, loading, saveState, save } =
    useRestaurantSettings<DbSettings>(DEFAULTS, '@owner')

  // Storage counts
  type StatKey = 'db_orders' | 'db_customers' | 'db_menu_items' | 'db_staff' | 'db_members' | 'db_reservations'
  const [stats, setStats] = useState<{ labelKey: StatKey; count: number; icon: React.ReactNode; color: string }[]>([])
  const [statsLoading, setStatsLoading] = useState(true)

  // Export
  const [exporting, setExporting] = useState(false)

  // Backup folder on this device (used by Daily Report → Close Day & Backup)
  const [folderMode, setFolderMode]   = useState<BackupMode | null>(null) // null until checked on this device
  const [folderLabel, setFolderLabel] = useState<string | null>(null)
  const [folderBusy, setFolderBusy]   = useState(false)
  const [folderMsg, setFolderMsg]     = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => {
    getBackupFolder()
      .catch(() => null)
      .then(label => {
        setFolderMode(backupMode())
        setFolderLabel(label)
      })
  }, [])

  const handleChooseFolder = async () => {
    setFolderBusy(true)
    setFolderMsg(null)
    try {
      const label = await chooseBackupFolder()
      if (label) {
        setFolderLabel(label)
        setFolderMsg({ ok: true, text: t.db_backup_folder_saved })
      }
    } catch (e) {
      setFolderMsg({ ok: false, text: e instanceof Error ? e.message : String(e) })
    }
    setFolderBusy(false)
  }

  const handleClearFolder = async () => {
    await clearBackupFolder()
    setFolderLabel(null)
    setFolderMsg(null)
  }

  // Retention cleanup
  const [cleaning,     setCleaning]     = useState(false)
  const [cleanResult,  setCleanResult]  = useState<string | null>(null)
  const [cleanError,   setCleanError]   = useState(false)

  // GDPR modal — PIN is verified server-side by /api/settings/database
  const [gdprModal,    setGdprModal]    = useState(false)
  const [gdprConfirm,  setGdprConfirm]  = useState('')
  const [gdprDeleting, setGdprDeleting] = useState(false)
  const [gdprDone,     setGdprDone]     = useState(false)
  const [gdprError,    setGdprError]    = useState(false)

  // Restore
  const fileRef = useRef<HTMLInputElement>(null)
  type RestoreState = 'idle' | 'parsing' | 'preview' | 'restoring' | 'done' | 'error'
  const [restoreState,   setRestoreState]   = useState<RestoreState>('idle')
  const [restorePreview, setRestorePreview] = useState<Record<string, number>>({})
  const [restoreData,    setRestoreData]    = useState<Record<string, unknown[]> | null>(null)
  const [restoreError,   setRestoreError]   = useState<string | null>(null)
  const [restorePin,     setRestorePin]     = useState('')

  // ── Load storage counts ─────────────────────────────────────────
  useEffect(() => {
    if (!restaurantId) return
    const load = async () => {
      setStatsLoading(true)
      const [orders, customers, menu, staff, members, reservations] = await Promise.all([
        supabase.from('orders').select('*', { count: 'exact', head: true }).eq('restaurant_id', restaurantId),
        supabase.from('customers').select('*', { count: 'exact', head: true }).eq('restaurant_id', restaurantId),
        supabase.from('menu_items').select('*', { count: 'exact', head: true }).eq('restaurant_id', restaurantId),
        supabase.from('staff').select('*', { count: 'exact', head: true }).eq('restaurant_id', restaurantId),
        supabase.from('members').select('*', { count: 'exact', head: true }).eq('restaurant_id', restaurantId),
        supabase.from('reservations').select('*', { count: 'exact', head: true }).eq('restaurant_id', restaurantId),
      ])
      setStats([
        { labelKey: 'db_orders',       count: orders.count       ?? 0, icon: <ShoppingCart   className="w-4 h-4" />, color: 'text-white bg-amber-500/70   border-amber-500/40'   },
        { labelKey: 'db_customers',    count: customers.count    ?? 0, icon: <Users           className="w-4 h-4" />, color: 'text-white bg-indigo-500/70  border-indigo-500/40'  },
        { labelKey: 'db_menu_items',   count: menu.count         ?? 0, icon: <UtensilsCrossed className="w-4 h-4" />, color: 'text-white bg-emerald-500/70 border-emerald-500/40' },
        { labelKey: 'db_staff',        count: staff.count        ?? 0, icon: <UserCheck       className="w-4 h-4" />, color: 'text-white bg-violet-500/70  border-violet-500/40'  },
        { labelKey: 'db_members',      count: members.count      ?? 0, icon: <Package         className="w-4 h-4" />, color: 'text-white bg-cyan-500/70    border-cyan-500/40'    },
        { labelKey: 'db_reservations', count: reservations.count ?? 0, icon: <CalendarDays    className="w-4 h-4" />, color: 'text-white bg-rose-500/70    border-rose-500/40'    },
      ])
      setStatsLoading(false)
    }
    load()
  }, [restaurantId, supabase])

  // ── Export backup ───────────────────────────────────────────────
  const handleExport = async () => {
    if (!restaurantId) return
    setExporting(true)
    try {
      const res = await fetch('/api/settings/database', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'export' }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error ?? 'Export failed')

      const blob = new Blob([JSON.stringify(json, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a   = document.createElement('a')
      a.href     = url
      a.download = `backup-${restaurantId}-${new Date().toISOString().slice(0, 10)}.json`
      a.click()
      URL.revokeObjectURL(url)
    } catch { /* silent — button returns to idle */ }
    setExporting(false)
  }

  // ── Retention cleanup ───────────────────────────────────────────
  const handleCleanup = async () => {
    if (!restaurantId || !settings.retention_enabled) return
    setCleaning(true)
    setCleanResult(null)
    setCleanError(false)
    try {
      const res = await fetch('/api/settings/database', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'wipe-orders', retention_days: settings.retention_days }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error ?? 'Cleanup failed')
      setCleanResult(t.db_removed_records.replace('{n}', String(json.deleted ?? 0)))
    } catch (e) {
      setCleanError(true)
      setCleanResult(t.db_cleanup_error.replace('{msg}', e instanceof Error ? e.message : 'error'))
    }
    setCleaning(false)
  }

  // ── GDPR delete ─────────────────────────────────────────────────
  const handleGdprDelete = async () => {
    if (!restaurantId || gdprConfirm.length < 4) return
    setGdprError(false)
    setGdprDeleting(true)
    try {
      const res = await fetch('/api/settings/database', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'gdpr-delete', pin: gdprConfirm }),
      })
      if (!res.ok) { setGdprError(true); setGdprDeleting(false); return }
      setGdprDeleting(false)
      setGdprModal(false)
      setGdprDone(true)
      setTimeout(() => setGdprDone(false), 5000)
    } catch {
      setGdprError(true); setGdprDeleting(false)
    }
  }

  // ── Restore: parse file ─────────────────────────────────────────
  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    setRestoreState('parsing')
    setRestoreError(null)
    const reader = new FileReader()
    reader.onload = (ev) => {
      try {
        const json = JSON.parse(ev.target?.result as string)
        if (!json.tables || typeof json.tables !== 'object') throw new Error('Invalid backup format')
        const preview: Record<string, number> = {}
        for (const [k, v] of Object.entries(json.tables)) {
          if (Array.isArray(v)) preview[k] = v.length
        }
        setRestorePreview(preview)
        setRestoreData(json.tables as Record<string, unknown[]>)
        setRestoreState('preview')
      } catch (err) {
        setRestoreError(err instanceof Error ? err.message : 'Failed to parse file')
        setRestoreState('error')
      }
    }
    reader.readAsText(file)
  }

  // ── Restore: upsert (server-side, owner PIN required) ───────────
  const handleRestore = async () => {
    if (!restoreData || !restaurantId || restorePin.length < 4) return
    setRestoreState('restoring')
    setRestoreError(null)
    try {
      const res = await fetch('/api/settings/database', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'restore', pin: restorePin, tables: restoreData }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(
          json?.code === 'restore_unavailable' ? t.db_restore_unavailable : (json?.error ?? 'Restore failed'),
        )
      }
      setRestoreState('done')
    } catch (err) {
      setRestoreError(err instanceof Error ? err.message : 'Restore failed')
      setRestoreState('error')
    }
  }

  const resetRestore = () => {
    setRestoreState('idle')
    setRestoreData(null)
    setRestoreError(null)
    setRestorePin('')
    if (fileRef.current) fileRef.current.value = ''
  }

  // ── Skeleton ────────────────────────────────────────────────────
  if (loading) return (
    <div className="max-w-2xl space-y-5 animate-pulse">
      {[80, 100, 140, 120].map((h, i) => (
        <div key={i} className={`h-${h === 80 ? '12' : h === 100 ? '24' : h === 140 ? '36' : '28'} rounded-2xl bg-white/5`} />
      ))}
    </div>
  )

  return (
    <motion.div variants={CONTAINER} initial="hidden" animate="show" className="max-w-2xl space-y-6 pb-10">

      {/* Header */}
      <motion.div variants={ITEM} className="flex items-start gap-4">
        <div className="w-12 h-12 rounded-2xl bg-cyan-500/15 border border-cyan-500/25 flex items-center justify-center shrink-0">
          <Database className="w-5 h-5 text-cyan-400" />
        </div>
        <div>
          <h1 className="text-2xl font-bold text-white">{t.db_title}</h1>
          <p className="text-sm text-white/40 mt-1">{t.db_subtitle}</p>
        </div>
      </motion.div>

      <motion.div variants={ITEM} className="h-px bg-white/8" />

      {/* Storage Overview */}
      <motion.div variants={ITEM} className="space-y-3">
        <p className="text-xs font-semibold text-white/30 uppercase tracking-widest flex items-center gap-2">
          <HardDrive className="w-3.5 h-3.5" /> {t.db_storage_overview}
        </p>
        <div className="grid grid-cols-3 gap-3">
          {statsLoading
            ? Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="h-16 rounded-xl bg-white/5 animate-pulse" />
              ))
            : stats.map(s => (
                <div key={s.labelKey} className={cn('rounded-xl border px-4 py-3 flex items-center gap-3', s.color)}>
                  {s.icon}
                  <div>
                    <p className="text-lg font-bold text-white leading-none">{s.count.toLocaleString()}</p>
                    <p className="text-[11px] text-white/60 mt-0.5">{t[s.labelKey]}</p>
                  </div>
                </div>
              ))
          }
        </div>
      </motion.div>

      {/* Export & Backup */}
      <motion.div variants={ITEM} className="rounded-2xl border border-white/10 bg-white/3 backdrop-blur-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-white/8 flex items-center gap-3">
          <FileJson className="w-4 h-4 text-cyan-400" />
          <p className="text-sm font-semibold text-white">{t.db_export_backup}</p>
        </div>
        <div className="px-5 py-4 flex items-center justify-between gap-4">
          <div>
            <p className="text-sm text-white/70">{t.db_download_full_backup}</p>
            <p className="text-xs text-white/35 mt-0.5">
              {t.db_download_full_backup_desc}
            </p>
          </div>
          <button
            onClick={handleExport}
            disabled={exporting}
            className="shrink-0 flex items-center gap-2 px-4 py-2 rounded-xl bg-cyan-500/15 border border-cyan-500/25 text-cyan-400 text-sm font-medium hover:bg-cyan-500/25 transition-all disabled:opacity-50 disabled:cursor-wait"
          >
            {exporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
            {exporting ? t.db_exporting : t.db_download}
          </button>
        </div>
      </motion.div>

      {/* Backup Folder (this device) */}
      <motion.div variants={ITEM} className="rounded-2xl border border-white/10 bg-white/3 backdrop-blur-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-white/8 flex items-center gap-3">
          <FolderOpen className="w-4 h-4 text-emerald-400" />
          <p className="text-sm font-semibold text-white">{t.db_backup_folder}</p>
        </div>
        <div className="px-5 py-4 space-y-3">
          <p className="text-xs text-white/35">{t.db_backup_folder_desc}</p>

          {folderMode === null ? null : folderMode === 'download' ? (
            <p className="text-xs bg-amber-500/8 border border-amber-500/15 text-amber-400/80 px-3 py-2 rounded-lg">
              {t.db_backup_folder_unsupported}
            </p>
          ) : (
            <>
              <div className="flex items-center gap-2">
                <div
                  dir="ltr"
                  title={folderLabel ?? undefined}
                  className={cn(
                    'flex-1 min-w-0 px-3 py-2.5 rounded-xl border text-sm truncate font-mono',
                    folderLabel ? 'bg-white/5 border-white/10 text-white/80' : 'bg-white/3 border-dashed border-white/12 text-white/35 font-sans',
                  )}
                >
                  {folderLabel ?? t.db_backup_folder_none}
                </div>
                <button
                  onClick={handleChooseFolder}
                  disabled={folderBusy}
                  className="shrink-0 flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-500/15 border border-emerald-500/25 text-emerald-400 text-sm font-medium hover:bg-emerald-500/25 transition-all disabled:opacity-50 disabled:cursor-wait"
                >
                  {folderBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <FolderOpen className="w-4 h-4" />}
                  {folderLabel ? t.db_backup_folder_change : t.db_backup_folder_choose}
                </button>
                {folderLabel && (
                  <button
                    onClick={handleClearFolder}
                    className="shrink-0 px-3 py-2.5 rounded-xl bg-white/5 border border-white/10 text-white/45 text-sm hover:text-rose-400 hover:border-rose-500/25 transition-all"
                  >
                    {t.db_backup_folder_clear}
                  </button>
                )}
              </div>
              {folderMode === 'browser' && <p className="text-[11px] text-white/30">{t.db_backup_folder_browser_note}</p>}
            </>
          )}

          {folderMsg && (
            <p
              className={cn(
                'text-xs px-3 py-2 rounded-lg border',
                folderMsg.ok ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400' : 'bg-rose-500/10 border-rose-500/20 text-rose-400',
              )}
            >
              {folderMsg.text}
            </p>
          )}
        </div>
      </motion.div>

      {/* Data Retention */}
      <motion.div variants={ITEM} className="rounded-2xl border border-white/10 bg-white/3 backdrop-blur-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-white/8 flex items-center gap-3">
          <Clock className="w-4 h-4 text-amber-400" />
          <p className="text-sm font-semibold text-white">{t.db_data_retention}</p>
        </div>
        <div className="px-5 py-4 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm text-white/70">{t.db_auto_cleanup}</p>
              <p className="text-xs text-white/35 mt-0.5">
                {t.db_auto_cleanup_desc}
              </p>
            </div>
            <ToggleSwitch
              on={settings.retention_enabled}
              onChange={v => setSettings(s => ({ ...s, retention_enabled: v }))}
              activeColor="bg-amber-500"
            />
          </div>

          <AnimatePresence>
            {settings.retention_enabled && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.25 }}
                className="overflow-hidden space-y-4"
              >
                <div>
                  <p className="text-xs text-white/40 font-medium mb-2">{t.db_keep_records_for}</p>
                  <div className="flex flex-wrap gap-2">
                    {RETENTION_OPTIONS.map(o => (
                      <button key={o.value}
                        onClick={() => setSettings(s => ({ ...s, retention_days: o.value }))}
                        className={cn(
                          'px-3 py-1.5 rounded-lg text-xs font-medium border transition-all',
                          settings.retention_days === o.value
                            ? 'bg-amber-500/20 border-amber-500/40 text-amber-300'
                            : 'bg-white/5 border-white/10 text-white/50 hover:text-white/70 hover:bg-white/8'
                        )}
                      >
                        {t[o.labelKey]}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <button
                    onClick={handleCleanup}
                    disabled={cleaning}
                    className="flex items-center gap-2 px-4 py-2 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-400 text-sm font-medium hover:bg-amber-500/20 transition-all disabled:opacity-50 disabled:cursor-wait"
                  >
                    {cleaning ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
                    {cleaning ? t.db_running : t.db_run_cleanup}
                  </button>

                  <AnimatePresence>
                    {cleanResult && (
                      <motion.p
                        initial={{ opacity: 0, x: -8 }}
                        animate={{ opacity: 1, x: 0 }}
                        exit={{ opacity: 0 }}
                        className={cn(
                          'text-xs px-3 py-1.5 rounded-lg border',
                          cleanError
                            ? 'bg-rose-500/10 border-rose-500/20 text-rose-400'
                            : 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400'
                        )}
                      >
                        {cleanResult}
                      </motion.p>
                    )}
                  </AnimatePresence>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          <div className="flex justify-end pt-1 border-t border-white/6">
            <SaveButton state={saveState} onClick={save} />
          </div>
        </div>
      </motion.div>

      {/* GDPR / Customer Data */}
      <motion.div variants={ITEM} className="rounded-2xl border border-rose-500/20 bg-rose-500/5 backdrop-blur-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-rose-500/15 flex items-center gap-3">
          <ShieldAlert className="w-4 h-4 text-rose-400" />
          <p className="text-sm font-semibold text-white">{t.db_gdpr_title}</p>
        </div>
        <div className="px-5 py-4 space-y-3">
          <p className="text-sm text-white/60 leading-relaxed">
            {t.db_gdpr_desc_1}{' '}
            <span className="text-rose-400 font-medium">{t.db_gdpr_cannot_undo}</span>
          </p>
          <p className="text-xs text-white/35">
            {t.db_gdpr_desc_2}
          </p>

          <AnimatePresence>
            {gdprDone && (
              <motion.p
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                className="text-xs bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 px-3 py-2 rounded-lg flex items-center gap-2"
              >
                <Check className="w-3.5 h-3.5" /> {t.db_gdpr_deleted_ok}
              </motion.p>
            )}
          </AnimatePresence>

          <button
            onClick={() => { setGdprModal(true); setGdprConfirm(''); setGdprError(false) }}
            className="flex items-center gap-2 px-4 py-2 rounded-xl bg-rose-500/15 border border-rose-500/25 text-rose-400 text-sm font-medium hover:bg-rose-500/25 transition-all"
          >
            <Trash2 className="w-4 h-4" />
            {t.db_delete_all_customer_data}
          </button>
        </div>
      </motion.div>

      {/* Restore from Backup */}
      <motion.div variants={ITEM} className="rounded-2xl border border-white/10 bg-white/3 backdrop-blur-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-white/8 flex items-center gap-3">
          <Upload className="w-4 h-4 text-violet-400" />
          <p className="text-sm font-semibold text-white">{t.db_restore_title}</p>
        </div>
        <div className="px-5 py-4 space-y-4">
          <div className="flex items-start gap-2 p-3 rounded-xl bg-amber-500/8 border border-amber-500/15">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <p className="text-xs text-amber-400/80 leading-relaxed">
              {t.db_restore_warning}
            </p>
          </div>

          {(restoreState === 'idle' || restoreState === 'error') && (
            <button
              onClick={() => fileRef.current?.click()}
              className="w-full py-8 rounded-xl border-2 border-dashed border-white/12 text-white/35 hover:text-white/55 hover:border-white/22 transition-all flex flex-col items-center gap-2 text-sm"
            >
              <Upload className="w-5 h-5" />
              {t.db_restore_select}
            </button>
          )}

          {restoreState === 'parsing' && (
            <div className="py-8 flex items-center justify-center gap-2 text-white/40 text-sm">
              <Loader2 className="w-4 h-4 animate-spin" /> {t.db_parsing}
            </div>
          )}

          {restoreState === 'preview' && (
            <div className="space-y-3">
              <p className="text-xs font-semibold text-white/35 uppercase tracking-widest">{t.db_found_in_backup}</p>
              <div className="grid grid-cols-2 gap-2">
                {Object.entries(restorePreview).map(([table, count]) => (
                  <div key={table} className="flex items-center justify-between px-3 py-2 rounded-lg bg-white/5 border border-white/8">
                    <span className="text-xs text-white/55 capitalize">{table.replace(/_/g, ' ')}</span>
                    <span className="text-xs font-medium text-white/80">{count.toLocaleString()} {t.db_rows}</span>
                  </div>
                ))}
              </div>
              <input
                type="password"
                inputMode="numeric"
                autoComplete="off"
                maxLength={8}
                value={restorePin}
                onChange={e => setRestorePin(e.target.value.replace(/\D/g, ''))}
                placeholder={t.db_modal_enter_pin}
                className="w-full px-4 py-2.5 rounded-xl bg-white/5 border border-white/10 text-sm text-white placeholder-white/25 focus:outline-none focus:border-violet-500/50 transition-all tracking-[0.4em]"
              />
              <div className="flex gap-3 pt-1">
                <button onClick={resetRestore}
                  className="flex-1 py-2.5 rounded-xl bg-white/5 border border-white/10 text-white/50 text-sm hover:bg-white/8 transition-all">
                  {t.cancel}
                </button>
                <button onClick={handleRestore}
                  disabled={restorePin.length < 4}
                  className="flex-1 py-2.5 rounded-xl bg-violet-500/20 border border-violet-500/30 text-violet-300 text-sm font-medium hover:bg-violet-500/30 disabled:opacity-40 disabled:cursor-not-allowed transition-all flex items-center justify-center gap-2">
                  <Upload className="w-4 h-4" /> {t.db_restore_now}
                </button>
              </div>
            </div>
          )}

          {restoreState === 'restoring' && (
            <div className="py-8 flex items-center justify-center gap-2 text-violet-400 text-sm">
              <Loader2 className="w-4 h-4 animate-spin" /> {t.db_restoring}
            </div>
          )}

          {restoreState === 'done' && (
            <div className="py-6 flex flex-col items-center gap-3 text-emerald-400 text-sm">
              <div className="w-10 h-10 rounded-full bg-emerald-500/15 border border-emerald-500/25 flex items-center justify-center">
                <Check className="w-5 h-5" />
              </div>
              {t.db_restore_complete}
              <button onClick={resetRestore} className="text-xs text-white/35 hover:text-white/55 transition-colors">
                {t.db_restore_another}
              </button>
            </div>
          )}

          {restoreError && (
            <p className="text-xs bg-rose-500/10 border border-rose-500/20 text-rose-400 px-3 py-2 rounded-lg">
              {restoreError}
            </p>
          )}
        </div>
      </motion.div>

      {/* Hidden file input */}
      <input ref={fileRef} type="file" accept=".json" className="hidden" onChange={handleFileChange} />

      {/* GDPR Confirmation Modal */}
      <AnimatePresence>
        {gdprModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center p-4"
            onClick={() => setGdprModal(false)}
          >
            <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" />
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 8 }}
              animate={{ opacity: 1, scale: 1,    y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 8 }}
              transition={{ duration: 0.22 }}
              className="relative w-full max-w-sm rounded-2xl border border-rose-500/25 bg-[#0d1526]/95 backdrop-blur-2xl shadow-2xl p-6 space-y-4"
              onClick={e => e.stopPropagation()}
            >
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-rose-500/15 border border-rose-500/25 flex items-center justify-center">
                  <Trash2 className="w-5 h-5 text-rose-400" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-white">{t.db_modal_title}</h2>
                  <p className="text-xs text-white/40">{t.db_modal_subtitle}</p>
                </div>
              </div>

              <p className="text-sm text-white/55 leading-relaxed">
                {t.db_modal_will_delete}{' '}
                <span className="text-white/80">{t.db_modal_tables}</span>.
              </p>

              <div>
                <label className="text-xs text-white/40 block mb-1.5">
                  {t.db_modal_enter_pin}
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={8}
                  value={gdprConfirm}
                  onChange={e => { setGdprConfirm(e.target.value.replace(/\D/g, '')); setGdprError(false) }}
                  placeholder={t.db_modal_pin_ph}
                  autoFocus
                  className="w-full px-4 py-2.5 rounded-xl bg-white/5 border border-white/10 text-sm text-white placeholder-white/20 focus:outline-none focus:border-rose-500/50 transition-all tracking-[0.4em]"
                />
                {gdprError && (
                  <p className="text-xs text-rose-400 mt-1.5">{t.db_modal_pin_wrong}</p>
                )}
              </div>

              <div className="flex gap-3">
                <button onClick={() => setGdprModal(false)}
                  className="flex-1 py-2.5 rounded-xl bg-white/5 border border-white/10 text-white/50 text-sm hover:bg-white/8 transition-all">
                  {t.cancel}
                </button>
                <button
                  onClick={handleGdprDelete}
                  disabled={gdprConfirm.length < 4 || gdprDeleting}
                  className="flex-1 py-2.5 rounded-xl bg-rose-500 hover:bg-rose-600 disabled:opacity-40 disabled:cursor-not-allowed text-white text-sm font-medium transition-all flex items-center justify-center gap-2"
                >
                  {gdprDeleting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                  {gdprDeleting ? t.db_deleting : t.db_delete_all}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

    </motion.div>
  )
}

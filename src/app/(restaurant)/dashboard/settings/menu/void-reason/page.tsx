'use client'
import { motion, type Variants } from 'framer-motion'
import { Plus, Trash2, XCircle, ToggleLeft, ToggleRight, Loader2, AlertCircle } from 'lucide-react'
import { useState } from 'react'
import { useVoidReasons, type CachedVoidReason } from '@/hooks/useVoidReasons'
import { useLanguage } from '@/lib/i18n/LanguageContext'
import { createClient } from '@/lib/supabase/client'
import { cn } from '@/lib/utils'

type VoidReason = CachedVoidReason

const PAGE: Variants = {
  hidden: { opacity: 0, y: 20 },
  show: { opacity: 1, y: 0, transition: { duration: 0.55, ease: 'circOut' as const } },
  exit: { opacity: 0, y: -10, transition: { duration: 0.3 } },
}
const LIST: Variants = {
  hidden: {},
  visible: { transition: { staggerChildren: 0.08, delayChildren: 0.15 } },
}
const ITEM_VAR: Variants = {
  hidden: { opacity: 0, y: 30 },
  visible: { opacity: 1, y: 0, transition: { duration: 0.45, ease: 'circOut' as const } },
}

export default function VoidReasonPage() {
  const supabase = createClient()
  const { t } = useLanguage()

  const [restaurantId] = useState<string | null>(() =>
    typeof window !== 'undefined' ? localStorage.getItem('restaurant_id') : null,
  )

  const { data: swrReasons, error: swrError, mutate } = useVoidReasons(restaurantId)

  const reasons = swrReasons ?? []
  const error = swrError ? (swrError as Error).message : null

  const [newText, setNewText] = useState('')
  const [adding, setAdding] = useState(false)
  const [deleteId, setDeleteId] = useState<string | null>(null)

  // ── Add ────────────────────────────────────────────────────
  const add = async () => {
    if (!newText.trim() || !restaurantId) return
    setAdding(true)
    const nextOrder = reasons.length > 0 ? Math.max(...reasons.map(r => r.sort_order)) + 1 : 0
    const { data, error } = await supabase
      .from('void_reasons')
      .insert({ restaurant_id: restaurantId, text: newText.trim(), active: true, sort_order: nextOrder })
      .select()
      .single()
    if (!error && data) mutate([...reasons, data as VoidReason], false)
    setNewText('')
    setAdding(false)
  }

  // ── Toggle ─────────────────────────────────────────────────
  const toggle = async (r: VoidReason) => {
    const newVal = !r.active
    mutate(
      reasons.map(x => (x.id === r.id ? { ...x, active: newVal } : x)),
      false,
    )
    await supabase.from('void_reasons').update({ active: newVal }).eq('id', r.id)
  }

  // ── Delete ─────────────────────────────────────────────────
  const handleDelete = async (id: string) => {
    if (deleteId !== id) {
      setDeleteId(id)
      setTimeout(() => setDeleteId(d => (d === id ? null : d)), 3000)
      return
    }
    const { error } = await supabase.from('void_reasons').delete().eq('id', id)
    if (!error)
      mutate(
        reasons.filter(r => r.id !== id),
        false,
      )
    setDeleteId(null)
  }

  // ── Render ─────────────────────────────────────────────────
  if (error)
    return (
      <div className="flex items-start gap-3 p-4 rounded-2xl bg-rose-500/10 border border-rose-500/20 max-w-md">
        <AlertCircle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
        <div>
          <p className="text-sm text-rose-400 font-semibold">Failed to load</p>
          <p className="text-xs text-white/40 mt-1 font-mono">{error}</p>
          <p className="text-xs text-white/30 mt-1">
            Run <code className="text-amber-400">supabase-menu-schema.sql</code> first.
          </p>
          <button
            onClick={() => mutate()}
            className="mt-2 px-3 py-1.5 rounded-lg bg-white/8 text-xs text-white/50 hover:bg-white/12 active:scale-95 transition-all"
          >
            Retry
          </button>
        </div>
      </div>
    )

  return (
    <motion.div
      key="menu-void-reason-page"
      variants={PAGE}
      initial="hidden"
      animate="show"
      exit="exit"
      className="max-w-5xl mx-auto"
    >
      {/* Header */}
      <div className="flex items-center gap-3 mb-6">
        <div className="w-9 h-9 rounded-xl bg-rose-500/15 flex items-center justify-center">
          <XCircle className="w-5 h-5 text-rose-400" />
        </div>
        <div>
          <h1 className="text-lg font-semibold text-white">{t.vr_title}</h1>
          <p className="text-xs text-white/40">{t.vr_subtitle}</p>
        </div>
        <span className="px-2 py-0.5 rounded-full bg-white/8 text-xs text-white/50">{reasons.length}</span>
      </div>

      {/* Add row */}
      <div className="flex gap-2 mb-5">
        <input
          value={newText}
          onChange={e => setNewText(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && add()}
          placeholder="Type a void reason and press Enter..."
          className="flex-1 bg-white/5 border border-white/10 rounded-xl px-4 py-2.5 text-sm text-white placeholder-white/25 focus:outline-none focus:border-amber-500/50 transition-colors"
        />
        <button
          onClick={add}
          disabled={!newText.trim() || adding}
          className="px-4 py-2.5 bg-amber-500 hover:bg-amber-600 disabled:opacity-40 text-white text-sm font-medium rounded-xl active:scale-95 transition-all flex items-center gap-1.5"
        >
          {adding ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
          {t.vr_add}
        </button>
      </div>

      <motion.div
        variants={LIST}
        initial="hidden"
        animate="visible"
        className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2.5"
      >
        {reasons.map(r => {
          const armed = deleteId === r.id
          return (
            <motion.div
              key={r.id}
              variants={ITEM_VAR}
              className={cn(
                'flex flex-col items-center rounded-xl border bg-white/5 px-2.5 py-3 text-center transition-colors',
                r.active ? 'border-white/10 hover:border-white/20' : 'border-white/5 opacity-55',
              )}
            >
              <p
                className={cn(
                  'flex-1 flex items-center w-full justify-center text-sm font-semibold line-clamp-3',
                  r.active ? 'text-white' : 'text-white/40',
                )}
              >
                {r.text}
              </p>

              <span className="my-2 h-px w-full bg-white/8" />

              <div className="flex items-start justify-center gap-2 card-actions">
                <div className="flex flex-col items-center gap-1">
                  <button
                    onClick={() => handleDelete(r.id)}
                    className={cn(
                      'w-8 h-8 rounded-lg flex items-center justify-center transition-all active:scale-95',
                      armed ? 'bg-rose-500/90 text-white' : 'bg-rose-500/15 text-rose-400 hover:bg-rose-500/25',
                    )}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                  <span className={cn('text-[9px] font-medium', armed ? 'text-rose-400' : 'text-white/40')}>
                    {armed ? t.confirm_delete : t.delete}
                  </span>
                </div>
                <div className="flex flex-col items-center gap-1">
                  <button
                    onClick={() => toggle(r)}
                    className={cn(
                      'w-8 h-8 rounded-lg flex items-center justify-center transition-all active:scale-95',
                      r.active
                        ? 'bg-emerald-500/15 text-emerald-400 hover:bg-emerald-500/25'
                        : 'bg-white/5 text-white/30 hover:bg-white/10',
                    )}
                  >
                    {r.active ? <ToggleRight className="w-4 h-4" /> : <ToggleLeft className="w-4 h-4" />}
                  </button>
                  <span className="text-[9px] font-medium text-white/40">{t.active}</span>
                </div>
              </div>
            </motion.div>
          )
        })}
        {reasons.length === 0 && (
          <div className="col-span-full text-center py-12 text-white/25 text-sm">{t.vr_no_data}</div>
        )}
      </motion.div>
    </motion.div>
  )
}

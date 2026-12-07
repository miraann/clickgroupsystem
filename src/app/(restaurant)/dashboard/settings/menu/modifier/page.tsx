'use client'
import { motion, type Variants } from 'framer-motion'
import { Plus, Pencil, Trash2, Sliders, X, ToggleLeft, ToggleRight, Loader2, AlertCircle } from 'lucide-react'
import { useState } from 'react'
import { useDefaultCurrency } from '@/hooks/useDefaultCurrency'
import { useMenuModifiers, type CachedModifier, type CachedModOption } from '@/hooks/useMenuModifiers'
import { itemName } from '@/lib/i18n/itemName'
import { useLanguage } from '@/lib/i18n/LanguageContext'
import { logAudit } from '@/lib/logAudit'
import { createClient } from '@/lib/supabase/client'
import { cn } from '@/lib/utils'

type ModOption = CachedModOption
type Modifier = CachedModifier

const EMPTY_FORM = { name: '', name_en: '', name_ar: '', required: false, min_select: 0, max_select: 1 }

// Empty translation boxes are stored as null (= use the main name).
const trOrNull = (v: string | null | undefined) => v?.trim() || null

const INPUT_SM =
  'w-full bg-white/5 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white placeholder-white/25 focus:outline-none focus:border-amber-500/50 transition-colors'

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

export default function ModifierPage() {
  const supabase = createClient()
  const { formatPrice } = useDefaultCurrency()
  const { t, lang } = useLanguage()

  const [restaurantId] = useState<string | null>(() =>
    typeof window !== 'undefined' ? localStorage.getItem('restaurant_id') : null,
  )

  const { data: swrMods, error: swrError, mutate } = useMenuModifiers(restaurantId)

  const mods = swrMods ?? []
  const error = swrError ? (swrError as Error).message : null

  const [modal, setModal] = useState(false)
  const [editId, setEditId] = useState<string | null>(null)
  const [form, setForm] = useState(EMPTY_FORM)
  const [draftOptions, setDraftOptions] = useState<ModOption[]>([])
  const [newOpt, setNewOpt] = useState({ name: '', price: 0 })
  const [saving, setSaving] = useState(false)
  const [deleteId, setDeleteId] = useState<string | null>(null)

  // ── Open add/edit ──────────────────────────────────────────
  const openAdd = () => {
    setEditId(null)
    setForm(EMPTY_FORM)
    setDraftOptions([])
    setNewOpt({ name: '', price: 0 })
    setModal(true)
  }

  const openEdit = (m: Modifier) => {
    setEditId(m.id)
    setForm({
      name: m.name,
      name_en: m.name_en ?? '',
      name_ar: m.name_ar ?? '',
      required: m.required,
      min_select: m.min_select,
      max_select: m.max_select,
    })
    setDraftOptions([...m.modifier_options])
    setNewOpt({ name: '', price: 0 })
    setModal(true)
  }

  // ── Add option to draft ────────────────────────────────────
  const addDraftOption = () => {
    if (!newOpt.name.trim()) return
    setDraftOptions(os => [
      ...os,
      {
        id: `new-${Date.now()}`,
        name: newOpt.name,
        name_en: null,
        name_ar: null,
        price: newOpt.price,
        sort_order: os.length,
      },
    ])
    setNewOpt({ name: '', price: 0 })
  }

  // ── Save modifier + options ────────────────────────────────
  const handleSave = async () => {
    if (!form.name.trim() || !restaurantId) return
    setSaving(true)

    if (editId) {
      // Update modifier
      await supabase
        .from('menu_modifiers')
        .update({
          name: form.name,
          name_en: trOrNull(form.name_en),
          name_ar: trOrNull(form.name_ar),
          required: form.required,
          min_select: form.min_select,
          max_select: form.max_select,
          updated_at: new Date().toISOString(),
        })
        .eq('id', editId)

      // Delete all old options, re-insert
      await supabase.from('modifier_options').delete().eq('modifier_id', editId)
      if (draftOptions.length > 0) {
        await supabase.from('modifier_options').insert(
          draftOptions.map((o, i) => ({
            modifier_id: editId,
            name: o.name,
            name_en: trOrNull(o.name_en),
            name_ar: trOrNull(o.name_ar),
            price: o.price,
            sort_order: i,
          })),
        )
      }
    } else {
      const nextOrder = mods.length > 0 ? Math.max(...mods.map(m => m.sort_order)) + 1 : 0
      const { data: newMod, error } = await supabase
        .from('menu_modifiers')
        .insert({
          restaurant_id: restaurantId,
          name: form.name,
          name_en: trOrNull(form.name_en),
          name_ar: trOrNull(form.name_ar),
          required: form.required,
          min_select: form.min_select,
          max_select: form.max_select,
          sort_order: nextOrder,
        })
        .select()
        .single()

      if (!error && newMod && draftOptions.length > 0) {
        await supabase.from('modifier_options').insert(
          draftOptions.map((o, i) => ({
            modifier_id: newMod.id,
            name: o.name,
            name_en: trOrNull(o.name_en),
            name_ar: trOrNull(o.name_ar),
            price: o.price,
            sort_order: i,
          })),
        )
      }
    }

    logAudit(
      restaurantId,
      editId ? 'edit' : 'add',
      { entity: 'modifier', name: form.name, options: draftOptions.length },
      editId ?? undefined,
    )
    setSaving(false)
    setModal(false)
    mutate() // refetch to get fresh modifier_options from DB
  }

  // ── Delete modifier ────────────────────────────────────────
  const handleDelete = async (id: string) => {
    if (deleteId !== id) {
      setDeleteId(id)
      setTimeout(() => setDeleteId(d => (d === id ? null : d)), 3000)
      return
    }
    const name = mods.find(m => m.id === id)?.name
    // modifier_options cascade on delete
    const { error } = await supabase.from('menu_modifiers').delete().eq('id', id)
    if (!error) {
      logAudit(restaurantId!, 'delete', { entity: 'modifier', name }, id)
      mutate(
        mods.filter(m => m.id !== id),
        false,
      )
    }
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
      key="menu-modifier-page"
      variants={PAGE}
      initial="hidden"
      animate="show"
      exit="exit"
      className="max-w-5xl mx-auto"
    >
      {/* Header */}
      <div className="flex items-center gap-3 mb-6">
        <div className="w-9 h-9 rounded-xl bg-amber-500/15 flex items-center justify-center">
          <Sliders className="w-5 h-5 text-amber-400" />
        </div>
        <div>
          <h1 className="text-lg font-semibold text-white">{t.mod_title}</h1>
          <p className="text-xs text-white/40">{t.mod_subtitle}</p>
        </div>
        <span className="px-2 py-0.5 rounded-full bg-white/8 text-xs text-white/50">{mods.length}</span>
      </div>

      <motion.div
        variants={LIST}
        initial="hidden"
        animate="visible"
        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3"
      >
        {/* Add-new card */}
        <button
          onClick={openAdd}
          className="min-h-[150px] rounded-2xl border-2 border-dashed border-white/15 hover:border-amber-500/40 hover:bg-amber-500/[0.04] flex flex-col items-center justify-center gap-2 text-white/40 hover:text-amber-400 transition-all active:scale-95"
        >
          <span className="w-10 h-10 rounded-full bg-white/5 flex items-center justify-center">
            <Plus className="w-4 h-4" />
          </span>
          <span className="text-[11px] font-semibold">{t.mod_add}</span>
        </button>
        {mods.map(m => {
          const armed = deleteId === m.id
          return (
            <motion.div
              key={m.id}
              variants={ITEM_VAR}
              className="flex flex-col rounded-2xl border bg-white/5 border-white/10 p-3 hover:border-white/20 transition-colors"
            >
              <div className="flex items-center gap-2 flex-wrap">
                <p className="text-sm font-bold text-white">{itemName(m, lang)}</p>
                <span
                  className={cn(
                    'text-[10px] px-1.5 py-0.5 rounded-md font-medium',
                    m.required ? 'bg-rose-500/15 text-rose-400' : 'bg-white/8 text-white/40',
                  )}
                >
                  {m.required ? t.mod_required : t.mod_multi}
                </span>
                <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-white/8 text-white/40">
                  Pick {m.min_select}–{m.max_select}
                </span>
              </div>

              <div className="mt-2.5 flex flex-1 flex-wrap gap-1.5 content-start">
                {m.modifier_options.map(o => (
                  <span
                    key={o.id}
                    className="px-2 py-1 rounded-lg bg-white/5 border border-white/8 text-[11px] text-white/60"
                  >
                    {itemName(o, lang)}
                    {o.price > 0 && <span className="text-amber-400 ms-1">+{formatPrice(Number(o.price))}</span>}
                  </span>
                ))}
                {m.modifier_options.length === 0 && <span className="text-xs text-white/25">{t.mod_no_data}</span>}
              </div>

              <span className="my-2.5 h-px w-full bg-white/8" />

              <div className="flex items-start justify-center gap-2 card-actions">
                <div className="flex flex-col items-center gap-1">
                  <button
                    onClick={() => handleDelete(m.id)}
                    className={cn(
                      'w-9 h-9 rounded-xl flex items-center justify-center transition-all active:scale-95',
                      armed ? 'bg-rose-500/90 text-white' : 'bg-rose-500/15 text-rose-400 hover:bg-rose-500/25',
                    )}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                  <span className={cn('text-[9px] font-medium', armed ? 'text-rose-400' : 'text-white/40')}>
                    {armed ? t.confirm_delete : t.delete}
                  </span>
                </div>
                <div className="flex flex-col items-center gap-1">
                  <button
                    onClick={() => openEdit(m)}
                    className="w-9 h-9 rounded-xl bg-sky-500/15 text-sky-400 hover:bg-sky-500/25 flex items-center justify-center transition-all active:scale-95"
                  >
                    <Pencil className="w-4 h-4" />
                  </button>
                  <span className="text-[9px] font-medium text-white/40">{t.edit}</span>
                </div>
              </div>
            </motion.div>
          )
        })}
        {mods.length === 0 && (
          <div className="col-span-full text-center py-12 text-white/25 text-sm">{t.mod_no_data}</div>
        )}
      </motion.div>

      {/* Modal */}
      {modal && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="w-full max-w-md bg-[#0d1220]/95 backdrop-blur-2xl border border-white/15 rounded-3xl p-6 shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-5">
              <h2 className="text-base font-semibold text-white">
                {editId ? `${t.edit} ${t.mod_title}` : `${t.add} ${t.mod_title}`}
              </h2>
              <button
                onClick={() => setModal(false)}
                className="w-8 h-8 rounded-xl bg-white/5 hover:bg-white/10 flex items-center justify-center text-white/50 hover:text-white transition-all active:scale-95"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-4">
              <div>
                <label className="block text-xs text-white/50 mb-1.5 font-medium">{t.mod_group_name} *</label>
                <input
                  value={form.name}
                  onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
                  placeholder="e.g. Size"
                  className="w-full bg-white/5 border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-white/25 focus:outline-none focus:border-amber-500/50 transition-colors"
                />
              </div>

              {/* English / Arabic names (optional) */}
              <div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-white/50 mb-1.5 font-medium">{t.item_name_en}</label>
                    <input
                      dir="ltr"
                      value={form.name_en}
                      onChange={e => setForm(f => ({ ...f, name_en: e.target.value }))}
                      placeholder={form.name || t.item_name_en}
                      className="w-full bg-white/5 border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-white/25 focus:outline-none focus:border-amber-500/50 transition-colors"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-white/50 mb-1.5 font-medium">{t.item_name_ar}</label>
                    <input
                      dir="rtl"
                      lang="ar"
                      value={form.name_ar}
                      onChange={e => setForm(f => ({ ...f, name_ar: e.target.value }))}
                      placeholder={form.name || t.item_name_ar}
                      className="w-full bg-white/5 border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-white/25 focus:outline-none focus:border-amber-500/50 transition-colors"
                    />
                  </div>
                </div>
                <p className="mt-1.5 text-[11px] text-white/35">{t.item_name_tr_hint}</p>
              </div>

              <div className="flex items-center justify-between p-3 bg-white/3 rounded-xl">
                <span className="text-sm text-white/70">{t.mod_required}</span>
                <button onClick={() => setForm(f => ({ ...f, required: !f.required }))} className="active:scale-95">
                  {form.required ? (
                    <ToggleRight className="w-6 h-6 text-amber-400" />
                  ) : (
                    <ToggleLeft className="w-6 h-6 text-white/25" />
                  )}
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-white/50 mb-1.5 font-medium">Min Select</label>
                  <input
                    type="number"
                    min="0"
                    value={form.min_select}
                    onChange={e => setForm(f => ({ ...f, min_select: parseInt(e.target.value) || 0 }))}
                    className="w-full bg-white/5 border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-amber-500/50 transition-colors"
                  />
                </div>
                <div>
                  <label className="block text-xs text-white/50 mb-1.5 font-medium">Max Select</label>
                  <input
                    type="number"
                    min="1"
                    value={form.max_select}
                    onChange={e => setForm(f => ({ ...f, max_select: parseInt(e.target.value) || 1 }))}
                    className="w-full bg-white/5 border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-amber-500/50 transition-colors"
                  />
                </div>
              </div>

              {/* Options */}
              <div>
                <label className="block text-xs text-white/50 mb-2 font-medium">{t.mod_option}</label>
                <div className="space-y-2 mb-3">
                  {draftOptions.map((o, idx) => (
                    <div key={o.id} className="px-3 py-2 bg-white/5 rounded-xl">
                      <div className="flex items-center gap-2">
                        <span className="flex-1 text-sm text-white">{o.name}</span>
                        {o.price > 0 && <span className="text-xs text-amber-400">+{formatPrice(Number(o.price))}</span>}
                        <button
                          onClick={() => setDraftOptions(os => os.filter((_, i) => i !== idx))}
                          className="w-5 h-5 rounded flex items-center justify-center text-white/30 hover:text-rose-400 transition-colors active:scale-95"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                      <div className="mt-1.5 grid grid-cols-2 gap-2">
                        <input
                          dir="ltr"
                          aria-label={`${o.name} — ${t.item_name_en}`}
                          value={o.name_en ?? ''}
                          placeholder={t.item_name_en}
                          onChange={e =>
                            setDraftOptions(os => os.map((x, i) => (i === idx ? { ...x, name_en: e.target.value } : x)))
                          }
                          className={INPUT_SM}
                        />
                        <input
                          dir="rtl"
                          lang="ar"
                          aria-label={`${o.name} — ${t.item_name_ar}`}
                          value={o.name_ar ?? ''}
                          placeholder={t.item_name_ar}
                          onChange={e =>
                            setDraftOptions(os => os.map((x, i) => (i === idx ? { ...x, name_ar: e.target.value } : x)))
                          }
                          className={INPUT_SM}
                        />
                      </div>
                    </div>
                  ))}
                  {draftOptions.length === 0 && <p className="text-xs text-white/25 py-1">{t.mod_no_data}</p>}
                </div>
                <div className="flex gap-2">
                  <input
                    value={newOpt.name}
                    onChange={e => setNewOpt(n => ({ ...n, name: e.target.value }))}
                    onKeyDown={e => e.key === 'Enter' && addDraftOption()}
                    placeholder={t.mod_option}
                    className="flex-1 bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-sm text-white placeholder-white/25 focus:outline-none focus:border-amber-500/50 transition-colors"
                  />
                  <input
                    type="number"
                    min="0"
                    step="0.25"
                    value={newOpt.price}
                    onChange={e => setNewOpt(n => ({ ...n, price: parseFloat(e.target.value) || 0 }))}
                    placeholder="+$"
                    className="w-16 bg-white/5 border border-white/10 rounded-xl px-2 py-2 text-sm text-white focus:outline-none focus:border-amber-500/50 transition-colors"
                  />
                  <button
                    onClick={addDraftOption}
                    className="px-3 py-2 bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/30 text-amber-400 rounded-xl text-sm transition-all active:scale-95"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>

            <div className="flex gap-3 mt-6">
              <button
                onClick={() => setModal(false)}
                className="flex-1 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 text-white/60 text-sm font-medium transition-all active:scale-95"
              >
                {t.cancel}
              </button>
              <button
                onClick={handleSave}
                disabled={!form.name.trim() || saving}
                className="flex-1 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 disabled:opacity-40 disabled:cursor-not-allowed text-white text-sm font-medium transition-all active:scale-95 flex items-center justify-center gap-2"
              >
                {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                {editId ? t.save_changes : t.mod_add}
              </button>
            </div>
          </div>
        </div>
      )}
    </motion.div>
  )
}

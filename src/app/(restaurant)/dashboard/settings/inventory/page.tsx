'use client'
import { motion, AnimatePresence, type Variants } from 'framer-motion'
import {
  Package,
  Plus,
  Pencil,
  Trash2,
  X,
  Loader2,
  Check,
  ToggleLeft,
  ToggleRight,
  AlertTriangle,
  Tag,
  Ruler,
  ShoppingCart,
  TrendingDown,
  Archive,
  Settings,
  Save,
} from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useState, useEffect } from 'react'
import {
  useInventoryData,
  type CachedInvCategory,
  type CachedInvUnit,
  type CachedInvItem,
} from '@/hooks/useInventoryData'
import { useLanguage } from '@/lib/i18n/LanguageContext'
import { logAudit } from '@/lib/logAudit'
import { createClient } from '@/lib/supabase/client'
import { cn } from '@/lib/utils'

const CONTAINER: Variants = {
  hidden: {},
  show: { transition: { staggerChildren: 0.07 } },
}
const ITEM: Variants = {
  hidden: { opacity: 0, y: 18 },
  show: { opacity: 1, y: 0, transition: { duration: 0.42, ease: 'circOut' as const } },
}

// ── Types ──────────────────────────────────────────────────────
type InvCategory = CachedInvCategory
type InvUnit = CachedInvUnit
type InvItem = CachedInvItem

// ── Constants ──────────────────────────────────────────────────
const COLOR_PRESETS = ['#10b981', '#f59e0b', '#3b82f6', '#8b5cf6', '#ef4444', '#ec4899', '#f97316', '#14b8a6']
const DEFAULT_UNITS = [
  { name: 'Kilogram', abbreviation: 'kg' },
  { name: 'Gram', abbreviation: 'g' },
  { name: 'Litre', abbreviation: 'L' },
  { name: 'Millilitre', abbreviation: 'mL' },
  { name: 'Piece', abbreviation: 'pc' },
  { name: 'Box', abbreviation: 'bx' },
  { name: 'Bottle', abbreviation: 'bt' },
  { name: 'Bag', abbreviation: 'bg' },
]
const EMPTY_ITEM: Omit<InvItem, 'id' | 'sort_order'> = {
  name: '',
  sku: '',
  category_id: null,
  unit_id: null,
  current_stock: 0,
  min_stock: 5,
  cost_price: 0,
  active: true, // cost_price kept at 0 — field removed from UI
}

// ── Stock badge ────────────────────────────────────────────────
function StockBadge({
  current,
  min,
  labels,
}: {
  current: number
  min: number
  labels: { outOfStock: string; lowStock: string; inStock: string }
}) {
  if (current <= 0)
    return (
      <span className="text-[10px] px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-400 font-medium">
        {labels.outOfStock}
      </span>
    )
  if (current <= min)
    return (
      <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-400 font-medium">
        {labels.lowStock}
      </span>
    )
  return (
    <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 font-medium">
      {labels.inStock}
    </span>
  )
}

// ══════════════════════════════════════════════════════════════
export default function InventoryPage() {
  const { t } = useLanguage()
  const supabase = createClient()
  const router = useRouter()

  const [restaurantId, setRestaurantId] = useState<string | null>(null)
  const [mounted, setMounted] = useState(false)
  const [synced, setSynced] = useState(false)

  useEffect(() => {
    setRestaurantId(localStorage.getItem('restaurant_id'))
    setMounted(true)
    const p = new URLSearchParams(window.location.search).get('tab') as typeof tab | null
    if (p && ['settings', 'items', 'categories', 'units'].includes(p)) setTab(p)
  }, [])

  const { data: swrData, isLoading: swrLoading, mutate } = useInventoryData(restaurantId)
  // Keep loading until SWR data has been synced into local state at least once.
  // Without this, cached SWR data (swrLoading=false) causes one render where
  // `enabled=false` before the sync effect fires — if Save is clicked then it
  // writes inventory_enabled:false to the DB.
  const loading = !mounted || swrLoading || !synced

  const [tab, setTab] = useState<'settings' | 'items' | 'categories' | 'units'>('settings')

  const switchTab = (key: typeof tab) => {
    setTab(key)
    const url = new URL(window.location.href)
    if (key === 'settings') url.searchParams.delete('tab')
    else url.searchParams.set('tab', key)
    router.replace(url.pathname + url.search)
  }

  // Feature flags
  const [enabled, setEnabled] = useState(false)
  const [showOnDash, setShowOnDash] = useState(false)
  const [autoDeduct, setAutoDeduct] = useState(false)
  const [lowThreshold, setLowThreshold] = useState(5)
  const [flagSaving, setFlagSaving] = useState(false)
  const [flagSaved, setFlagSaved] = useState(false)
  const [flagErr, setFlagErr] = useState(false)

  // Data
  const [categories, setCategories] = useState<InvCategory[]>([])
  const [units, setUnits] = useState<InvUnit[]>([])
  const [items, setItems] = useState<InvItem[]>([])

  // Category modal
  const [catModal, setCatModal] = useState(false)
  const [catEditId, setCatEditId] = useState<string | null>(null)
  const [catForm, setCatForm] = useState({ name: '', color: '#10b981' })
  const [catSaving, setCatSaving] = useState(false)
  const [catDelId, setCatDelId] = useState<string | null>(null)

  // Unit modal
  const [unitModal, setUnitModal] = useState(false)
  const [unitEditId, setUnitEditId] = useState<string | null>(null)
  const [unitForm, setUnitForm] = useState({ name: '', abbreviation: '' })
  const [unitSaving, setUnitSaving] = useState(false)
  const [unitDelId, setUnitDelId] = useState<string | null>(null)

  // Item modal
  const [itemModal, setItemModal] = useState(false)
  const [itemEditId, setItemEditId] = useState<string | null>(null)
  const [itemForm, setItemForm] = useState(EMPTY_ITEM)
  const [itemSaving, setItemSaving] = useState(false)
  const [itemDelId, setItemDelId] = useState<string | null>(null)
  const [itemSearch, setItemSearch] = useState('')

  // Sync local state from SWR cache
  useEffect(() => {
    if (!swrData) return
    setEnabled(swrData.flags.enabled)
    setShowOnDash(swrData.flags.showOnDash)
    setAutoDeduct(swrData.flags.autoDeduct)
    setLowThreshold(swrData.flags.lowThreshold)
    setCategories(swrData.categories)
    setUnits(swrData.units)
    setItems(swrData.items)
    setSynced(true)
  }, [swrData])

  // ── Save settings ─────────────────────────────────────────
  const saveSettings = async () => {
    if (!restaurantId) return
    setFlagSaving(true)
    setFlagErr(false)
    const { data: rest } = await supabase.from('restaurants').select('settings').eq('id', restaurantId).maybeSingle()
    const merged = {
      ...(rest?.settings ?? {}),
      inventory_enabled: enabled,
      inventory_on_dashboard: showOnDash,
      inventory_auto_deduct: autoDeduct,
      inventory_low_threshold: lowThreshold,
    }
    const { error } = await supabase.from('restaurants').update({ settings: merged }).eq('id', restaurantId)
    setFlagSaving(false)
    if (error) {
      setFlagErr(true)
      setTimeout(() => setFlagErr(false), 3000)
      return
    }
    // Revalidate from DB to confirm write persisted
    await mutate()
    setFlagSaved(true)
    setTimeout(() => setFlagSaved(false), 2000)
  }

  // ── Category CRUD ─────────────────────────────────────────
  const openCatAdd = () => {
    setCatEditId(null)
    setCatForm({ name: '', color: '#10b981' })
    setCatModal(true)
  }
  const openCatEdit = (c: InvCategory) => {
    setCatEditId(c.id)
    setCatForm({ name: c.name, color: c.color })
    setCatModal(true)
  }
  const saveCat = async () => {
    if (!catForm.name.trim() || !restaurantId) return
    setCatSaving(true)
    const payload = { name: catForm.name.trim(), color: catForm.color }
    if (catEditId) {
      await supabase.from('inventory_categories').update(payload).eq('id', catEditId)
    } else {
      const nextOrder = categories.length > 0 ? Math.max(...categories.map(c => c.sort_order)) + 1 : 0
      await supabase
        .from('inventory_categories')
        .insert({ restaurant_id: restaurantId, ...payload, sort_order: nextOrder })
    }
    logAudit(
      restaurantId,
      catEditId ? 'edit' : 'add',
      { entity: 'inventory_category', name: catForm.name },
      catEditId ?? undefined,
    )
    setCatSaving(false)
    setCatModal(false)
    mutate()
  }
  const deleteCat = async (id: string) => {
    if (catDelId !== id) {
      setCatDelId(id)
      setTimeout(() => setCatDelId(d => (d === id ? null : d)), 3000)
      return
    }
    const name = categories.find(c => c.id === id)?.name
    await supabase.from('inventory_categories').delete().eq('id', id)
    logAudit(restaurantId!, 'delete', { entity: 'inventory_category', name }, id)
    setCatDelId(null)
    mutate()
  }

  // ── Unit CRUD ─────────────────────────────────────────────
  const openUnitAdd = () => {
    setUnitEditId(null)
    setUnitForm({ name: '', abbreviation: '' })
    setUnitModal(true)
  }
  const openUnitEdit = (u: InvUnit) => {
    setUnitEditId(u.id)
    setUnitForm({ name: u.name, abbreviation: u.abbreviation })
    setUnitModal(true)
  }
  const saveUnit = async () => {
    if (!unitForm.name.trim() || !restaurantId) return
    setUnitSaving(true)
    const payload = { name: unitForm.name.trim(), abbreviation: unitForm.abbreviation.trim() }
    if (unitEditId) {
      await supabase.from('inventory_units').update(payload).eq('id', unitEditId)
    } else {
      const nextOrder = units.length > 0 ? Math.max(...units.map(u => u.sort_order)) + 1 : 0
      await supabase.from('inventory_units').insert({ restaurant_id: restaurantId, ...payload, sort_order: nextOrder })
    }
    logAudit(
      restaurantId,
      unitEditId ? 'edit' : 'add',
      { entity: 'inventory_unit', name: unitForm.name },
      unitEditId ?? undefined,
    )
    setUnitSaving(false)
    setUnitModal(false)
    mutate()
  }
  const deleteUnit = async (id: string) => {
    if (unitDelId !== id) {
      setUnitDelId(id)
      setTimeout(() => setUnitDelId(d => (d === id ? null : d)), 3000)
      return
    }
    const name = units.find(u => u.id === id)?.name
    await supabase.from('inventory_units').delete().eq('id', id)
    logAudit(restaurantId!, 'delete', { entity: 'inventory_unit', name }, id)
    setUnitDelId(null)
    mutate()
  }
  const seedUnits = async () => {
    if (!restaurantId) return
    let order = units.length > 0 ? Math.max(...units.map(u => u.sort_order)) + 1 : 0
    const toInsert = DEFAULT_UNITS.filter(d => !units.find(u => u.abbreviation === d.abbreviation))
    if (!toInsert.length) return
    await supabase
      .from('inventory_units')
      .insert(toInsert.map(u => ({ restaurant_id: restaurantId, ...u, sort_order: order++ })))
    mutate()
  }

  // ── Item CRUD ─────────────────────────────────────────────
  const openItemAdd = () => {
    setItemEditId(null)
    setItemForm(EMPTY_ITEM)
    setItemModal(true)
  }
  const openItemEdit = (it: InvItem) => {
    setItemEditId(it.id)
    setItemForm({
      name: it.name,
      sku: it.sku ?? '',
      category_id: it.category_id,
      unit_id: it.unit_id,
      current_stock: it.current_stock,
      min_stock: it.min_stock,
      cost_price: it.cost_price,
      active: it.active,
    })
    setItemModal(true)
  }
  const saveItem = async () => {
    if (!itemForm.name.trim() || !restaurantId) return
    setItemSaving(true)
    const payload = {
      name: itemForm.name.trim(),
      sku: itemForm.sku || null,
      category_id: itemForm.category_id,
      unit_id: itemForm.unit_id,
      current_stock: itemForm.current_stock,
      min_stock: itemForm.min_stock,
      cost_price: itemForm.cost_price,
      active: itemForm.active,
    }
    if (itemEditId) {
      await supabase.from('inventory_items').update(payload).eq('id', itemEditId)
    } else {
      const nextOrder = items.length > 0 ? Math.max(...items.map(i => i.sort_order)) + 1 : 0
      await supabase.from('inventory_items').insert({ restaurant_id: restaurantId, ...payload, sort_order: nextOrder })
    }
    logAudit(
      restaurantId,
      itemEditId ? 'edit' : 'add',
      { entity: 'inventory_item', name: itemForm.name, unit_id: itemForm.unit_id },
      itemEditId ?? undefined,
    )
    setItemSaving(false)
    setItemModal(false)
    mutate()
  }
  const deleteItem = async (id: string) => {
    if (itemDelId !== id) {
      setItemDelId(id)
      setTimeout(() => setItemDelId(d => (d === id ? null : d)), 3000)
      return
    }
    const name = items.find(i => i.id === id)?.name
    await supabase.from('inventory_items').delete().eq('id', id)
    logAudit(restaurantId!, 'delete', { entity: 'inventory_item', name }, id)
    setItemDelId(null)
    mutate()
  }
  const toggleItem = async (it: InvItem) => {
    const v = !it.active
    setItems(is => is.map(i => (i.id === it.id ? { ...i, active: v } : i))) // optimistic
    await supabase.from('inventory_items').update({ active: v }).eq('id', it.id)
    logAudit(restaurantId!, 'toggle', { entity: 'inventory_item', name: it.name, active: v }, it.id)
  }

  // ── Derived ───────────────────────────────────────────────
  const filteredItems = items.filter(
    i =>
      i.name.toLowerCase().includes(itemSearch.toLowerCase()) ||
      (i.sku ?? '').toLowerCase().includes(itemSearch.toLowerCase()),
  )
  const outCount = items.filter(i => i.current_stock <= 0).length
  const lowCount = items.filter(i => i.current_stock > 0 && i.current_stock <= i.min_stock).length
  const okCount = items.filter(i => i.current_stock > i.min_stock).length

  return (
    <div>
      {/* Page header */}
      <motion.div
        initial={{ opacity: 0, y: 18 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.42, ease: 'circOut', delay: 0.05 }}
        className="flex items-center justify-between mb-6"
      >
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-emerald-500/15 flex items-center justify-center">
            <Package className="w-5 h-5 text-emerald-400" />
          </div>
          <div>
            <h1 className="text-lg font-semibold text-white">{t.inv_title}</h1>
            <p className="text-xs text-white/40">{t.inv_subtitle}</p>
          </div>
          <span
            className={cn(
              'px-2 py-0.5 rounded-full text-xs font-medium',
              enabled ? 'bg-emerald-500/15 text-emerald-400' : 'bg-white/8 text-white/30',
            )}
          >
            {enabled ? t.inv_active : t.inv_inactive}
          </span>
        </div>
      </motion.div>

      {/* Tab bar */}
      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.42, ease: 'circOut', delay: 0.12 }}
        className="flex gap-2 mb-6 overflow-x-auto scrollbar-touch"
      >
        {(
          [
            {
              key: 'settings',
              label: t.inv_tab_settings,
              icon: <Settings className="w-4 h-4" />,
              base: 'bg-emerald-500/70',
              active: 'bg-emerald-500 shadow-lg shadow-emerald-500/30',
            },
            {
              key: 'items',
              label: t.inv_tab_items,
              icon: <Archive className="w-4 h-4" />,
              base: 'bg-violet-500/70',
              active: 'bg-violet-500 shadow-lg shadow-violet-500/30',
            },
            {
              key: 'categories',
              label: t.inv_tab_categories,
              icon: <Tag className="w-4 h-4" />,
              base: 'bg-amber-500/70',
              active: 'bg-amber-500 shadow-lg shadow-amber-500/30',
            },
            {
              key: 'units',
              label: t.inv_tab_units,
              icon: <Ruler className="w-4 h-4" />,
              base: 'bg-blue-500/70',
              active: 'bg-blue-500 shadow-lg shadow-blue-500/30',
            },
          ] as const
        ).map(({ key, label, icon, base, active }) => (
          <button
            key={key}
            onClick={() => switchTab(key)}
            className={cn(
              'flex shrink-0 items-center gap-2 px-3 sm:px-4 py-2.5 rounded-xl text-sm font-semibold whitespace-nowrap transition-all active:scale-95 text-white',
              tab === key ? active : base,
            )}
          >
            {icon}
            {label}
            {key === 'items' && items.length > 0 && (
              <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-white/20">{items.length}</span>
            )}
          </button>
        ))}
      </motion.div>

      {/* Tab content */}
      <AnimatePresence mode="wait">
        {loading ? (
          <motion.div
            key="loading"
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.3, ease: 'circOut' }}
            className="space-y-3"
          >
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="h-[72px] rounded-2xl bg-white/5 border border-white/8 animate-pulse" />
            ))}
          </motion.div>
        ) : (
          <motion.div
            key={tab}
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10, transition: { duration: 0.15 } }}
            transition={{ duration: 0.38, ease: 'circOut' }}
          >
            {/* ══ SETTINGS TAB ══ */}
            {tab === 'settings' && (
              <motion.div variants={CONTAINER} initial="hidden" animate="show" className="max-w-4xl mx-auto space-y-5">
                {/* Master toggle card */}
                <motion.div
                  variants={ITEM}
                  className={cn(
                    'p-5 rounded-2xl border transition-all',
                    enabled ? 'bg-emerald-500/8 border-emerald-500/25' : 'bg-white/3 border-white/8',
                  )}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <div
                        className={cn(
                          'w-10 h-10 rounded-xl flex items-center justify-center',
                          enabled ? 'bg-emerald-500/20' : 'bg-white/8',
                        )}
                      >
                        <Package className={cn('w-5 h-5', enabled ? 'text-emerald-400' : 'text-white/30')} />
                      </div>
                      <div>
                        <p className="text-sm font-semibold text-white">{t.inv_module}</p>
                        <p className="text-xs text-white/40">{t.inv_module_desc}</p>
                      </div>
                    </div>
                    <button onClick={() => setEnabled(e => !e)} className="active:scale-95 shrink-0">
                      {enabled ? (
                        <ToggleRight className="w-8 h-8 text-emerald-400" />
                      ) : (
                        <ToggleLeft className="w-8 h-8 text-white/25" />
                      )}
                    </button>
                  </div>
                </motion.div>

                {/* Sub-settings */}
                <motion.div
                  variants={ITEM}
                  className={cn(
                    'rounded-2xl border divide-y divide-white/5 overflow-hidden transition-all',
                    enabled ? 'bg-white/3 border-white/8' : 'bg-white/2 border-white/5 opacity-40 pointer-events-none',
                  )}
                >
                  <div className="flex items-center justify-between px-5 py-4">
                    <div>
                      <p className="text-sm font-medium text-white">{t.inv_show_on_dash}</p>
                      <p className="text-xs text-white/35 mt-0.5">{t.inv_show_on_dash_desc}</p>
                    </div>
                    <button onClick={() => setShowOnDash(v => !v)} className="active:scale-95 shrink-0">
                      {showOnDash ? (
                        <ToggleRight className="w-6 h-6 text-emerald-400" />
                      ) : (
                        <ToggleLeft className="w-6 h-6 text-white/25" />
                      )}
                    </button>
                  </div>
                  <div className="flex items-center justify-between px-5 py-4">
                    <div>
                      <p className="text-sm font-medium text-white">{t.inv_auto_deduct}</p>
                      <p className="text-xs text-white/35 mt-0.5">{t.inv_auto_deduct_desc}</p>
                    </div>
                    <button onClick={() => setAutoDeduct(v => !v)} className="active:scale-95 shrink-0">
                      {autoDeduct ? (
                        <ToggleRight className="w-6 h-6 text-emerald-400" />
                      ) : (
                        <ToggleLeft className="w-6 h-6 text-white/25" />
                      )}
                    </button>
                  </div>
                  <div className="flex items-center justify-between px-5 py-4">
                    <div>
                      <p className="text-sm font-medium text-white">{t.inv_threshold_label}</p>
                      <p className="text-xs text-white/35 mt-0.5">{t.inv_threshold_desc}</p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        onClick={() => setLowThreshold(v => Math.max(0, v - 1))}
                        className="w-7 h-7 rounded-lg bg-white/8 hover:bg-white/12 text-white/60 flex items-center justify-center text-lg active:scale-95"
                      >
                        −
                      </button>
                      <span className="w-10 text-center text-sm font-bold text-white">{lowThreshold}</span>
                      <button
                        onClick={() => setLowThreshold(v => v + 1)}
                        className="w-7 h-7 rounded-lg bg-white/8 hover:bg-white/12 text-white/60 flex items-center justify-center text-lg active:scale-95"
                      >
                        +
                      </button>
                    </div>
                  </div>
                </motion.div>

                {/* Stock summary */}
                {enabled && items.length > 0 && (
                  <motion.div variants={ITEM} className="grid grid-cols-3 gap-3">
                    {[
                      {
                        label: t.inv_in_stock,
                        count: okCount,
                        color: 'emerald',
                        icon: <ShoppingCart className="w-4 h-4" />,
                      },
                      {
                        label: t.inv_low_stock,
                        count: lowCount,
                        color: 'amber',
                        icon: <TrendingDown className="w-4 h-4" />,
                      },
                      {
                        label: t.inv_out_of_stock,
                        count: outCount,
                        color: 'rose',
                        icon: <AlertTriangle className="w-4 h-4" />,
                      },
                    ].map(({ label, count, color, icon }) => (
                      <div key={label} className={`p-4 rounded-2xl border bg-${color}-500/8 border-${color}-500/20`}>
                        <div className={`text-${color}-400 mb-2`}>{icon}</div>
                        <p className="text-2xl font-black text-white">{count}</p>
                        <p className="text-xs text-white/40 mt-0.5">{label}</p>
                      </div>
                    ))}
                  </motion.div>
                )}

                {/* Save button */}
                <motion.div variants={ITEM}>
                  <button
                    onClick={saveSettings}
                    disabled={flagSaving}
                    className={cn(
                      'flex items-center gap-2 px-5 py-2.5 disabled:opacity-50 text-white text-sm font-semibold rounded-xl active:scale-95 transition-all shadow-lg',
                      flagErr
                        ? 'bg-red-500 hover:bg-red-600 shadow-red-500/20'
                        : 'bg-emerald-500 hover:bg-emerald-600 shadow-emerald-500/20',
                    )}
                  >
                    {flagSaving ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : flagSaved ? (
                      <Check className="w-4 h-4" />
                    ) : flagErr ? (
                      <AlertTriangle className="w-4 h-4" />
                    ) : (
                      <Save className="w-4 h-4" />
                    )}
                    {flagSaved ? t.inv_saved : flagErr ? t.inv_save_failed : t.inv_save_settings}
                  </button>
                </motion.div>
              </motion.div>
            )}

            {/* ══ ITEMS TAB ══ */}
            {tab === 'items' && (
              <div>
                <motion.div
                  initial={{ opacity: 0, y: 16 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.42, ease: 'circOut' }}
                  className="flex items-center gap-3 mb-4"
                >
                  <div className="w-9 h-9 rounded-xl bg-emerald-500/15 flex items-center justify-center">
                    <Archive className="w-5 h-5 text-emerald-400" />
                  </div>
                  <div>
                    <h2 className="text-base font-semibold text-white">{t.inv_items_title}</h2>
                    <p className="text-xs text-white/40">{t.inv_items_subtitle}</p>
                  </div>
                  <span className="px-2 py-0.5 rounded-full bg-white/8 text-xs text-white/50">{items.length}</span>
                </motion.div>

                {items.length > 0 && (
                  <motion.div
                    initial={{ opacity: 0, y: 14 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.38, ease: 'circOut', delay: 0.07 }}
                  >
                    <input
                      value={itemSearch}
                      onChange={e => setItemSearch(e.target.value)}
                      placeholder={t.inv_search_ph}
                      className="w-full sm:max-w-md mb-4 bg-white/5 border border-white/10 rounded-xl px-4 py-2.5 text-sm text-white placeholder-white/25 focus:outline-none focus:border-emerald-500/50 transition-colors"
                    />
                  </motion.div>
                )}

                {/* Fluid columns: 2 on phones, as many ~200px cards as fit on wider screens */}
                <motion.div
                  variants={CONTAINER}
                  initial="hidden"
                  animate="show"
                  className="grid grid-cols-2 sm:grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-3"
                >
                  <button
                    onClick={openItemAdd}
                    className="min-h-[170px] rounded-2xl border-2 border-dashed border-white/15 hover:border-emerald-500/40 hover:bg-emerald-500/[0.04] flex flex-col items-center justify-center gap-2 text-white/40 hover:text-emerald-400 transition-all active:scale-95"
                  >
                    <span className="w-11 h-11 rounded-full bg-white/5 flex items-center justify-center">
                      <Plus className="w-4 h-4" />
                    </span>
                    <span className="text-[11px] font-semibold">{t.inv_add_item}</span>
                  </button>
                  {filteredItems.map(it => {
                    const cat = categories.find(c => c.id === it.category_id)
                    const unit = units.find(u => u.id === it.unit_id)
                    const armed = itemDelId === it.id
                    return (
                      <motion.div
                        variants={ITEM}
                        key={it.id}
                        className={cn(
                          'flex flex-col items-center rounded-2xl border px-3 py-3 text-center transition-all',
                          it.active
                            ? 'bg-white/5 border-white/10 hover:border-white/20'
                            : 'bg-white/2 border-white/5 opacity-55',
                        )}
                      >
                        <div className="w-11 h-11 rounded-xl bg-emerald-500/15 border border-emerald-500/20 flex items-center justify-center shrink-0">
                          <Package className="w-5 h-5 text-emerald-400" />
                        </div>
                        <p className="mt-1.5 w-full text-sm font-bold text-white line-clamp-1">{it.name}</p>
                        {it.sku && (
                          <span className="text-[9px] px-1.5 py-0.5 rounded bg-white/8 text-white/35 font-mono line-clamp-1 max-w-full">
                            {it.sku}
                          </span>
                        )}
                        <div className="mt-1">
                          <StockBadge
                            current={it.current_stock}
                            min={it.min_stock}
                            labels={{
                              outOfStock: t.inv_out_of_stock,
                              lowStock: t.inv_low_stock,
                              inStock: t.inv_in_stock,
                            }}
                          />
                        </div>
                        <p className="mt-1 text-[11px] text-white/40 tabular-nums">
                          <span className="font-semibold text-white/70">{it.current_stock}</span>
                          {unit ? ` ${unit.abbreviation}` : ''}
                          <span className="text-white/25">
                            {' '}
                            · {t.inv_min_prefix} {it.min_stock}
                          </span>
                        </p>
                        {cat && (
                          <span
                            className="mt-0.5 text-[10px] px-1.5 py-0.5 rounded-full font-medium"
                            style={{ backgroundColor: cat.color + '22', color: cat.color }}
                          >
                            {cat.name}
                          </span>
                        )}

                        <span className="my-2 h-px w-full bg-white/8" />

                        <div className="flex items-start justify-center gap-2 card-actions">
                          <div className="flex flex-col items-center gap-1">
                            <button
                              onClick={() => deleteItem(it.id)}
                              className={cn(
                                'w-8 h-8 rounded-lg flex items-center justify-center transition-all active:scale-95',
                                armed
                                  ? 'bg-rose-500/90 text-white'
                                  : 'bg-rose-500/15 text-rose-400 hover:bg-rose-500/25',
                              )}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                            <span className={cn('text-[9px] font-medium', armed ? 'text-rose-400' : 'text-white/40')}>
                              {armed ? t.inv_confirm_q : t.delete}
                            </span>
                          </div>
                          <div className="flex flex-col items-center gap-1">
                            <button
                              onClick={() => toggleItem(it)}
                              className={cn(
                                'w-8 h-8 rounded-lg flex items-center justify-center transition-all active:scale-95',
                                it.active
                                  ? 'bg-emerald-500/15 text-emerald-400 hover:bg-emerald-500/25'
                                  : 'bg-white/5 text-white/30 hover:bg-white/10',
                              )}
                            >
                              {it.active ? <ToggleRight className="w-4 h-4" /> : <ToggleLeft className="w-4 h-4" />}
                            </button>
                            <span className="text-[9px] font-medium text-white/40">{t.active}</span>
                          </div>
                          <div className="flex flex-col items-center gap-1">
                            <button
                              onClick={() => openItemEdit(it)}
                              className="w-8 h-8 rounded-lg bg-sky-500/15 text-sky-400 hover:bg-sky-500/25 flex items-center justify-center transition-all active:scale-95"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <span className="text-[9px] font-medium text-white/40">{t.edit}</span>
                          </div>
                        </div>
                      </motion.div>
                    )
                  })}
                </motion.div>
                {filteredItems.length === 0 && (
                  <p className="text-center py-10 text-white/25 text-sm">
                    {items.length === 0 ? t.inv_no_items_yet : t.inv_no_results}
                  </p>
                )}
              </div>
            )}

            {/* ══ CATEGORIES TAB ══ */}
            {tab === 'categories' && (
              <div>
                <motion.div
                  initial={{ opacity: 0, y: 16 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.42, ease: 'circOut' }}
                  className="flex items-center gap-3 mb-6"
                >
                  <div className="w-9 h-9 rounded-xl bg-purple-500/15 flex items-center justify-center">
                    <Tag className="w-5 h-5 text-purple-400" />
                  </div>
                  <div>
                    <h2 className="text-base font-semibold text-white">{t.inv_categories_title}</h2>
                    <p className="text-xs text-white/40">{t.inv_categories_subtitle}</p>
                  </div>
                  <span className="px-2 py-0.5 rounded-full bg-white/8 text-xs text-white/50">{categories.length}</span>
                </motion.div>

                <motion.div
                  variants={CONTAINER}
                  initial="hidden"
                  animate="show"
                  className="grid grid-cols-2 sm:grid-cols-[repeat(auto-fill,minmax(170px,1fr))] gap-2.5"
                >
                  <button
                    onClick={openCatAdd}
                    className="min-h-[150px] rounded-xl border-2 border-dashed border-white/15 hover:border-emerald-500/40 hover:bg-emerald-500/[0.04] flex flex-col items-center justify-center gap-2 text-white/40 hover:text-emerald-400 transition-all active:scale-95"
                  >
                    <span className="w-9 h-9 rounded-full bg-white/5 flex items-center justify-center">
                      <Plus className="w-4 h-4" />
                    </span>
                    <span className="text-[11px] font-semibold">{t.inv_add_category}</span>
                  </button>
                  {categories.map(c => {
                    const armed = catDelId === c.id
                    return (
                      <motion.div
                        variants={ITEM}
                        key={c.id}
                        className="flex flex-col items-center rounded-xl bg-white/5 border border-white/10 hover:border-white/20 px-2.5 py-2.5 text-center transition-colors"
                      >
                        <div
                          className="w-11 h-11 rounded-xl flex items-center justify-center shrink-0"
                          style={{ backgroundColor: c.color + '22', border: `1.5px solid ${c.color}55` }}
                        >
                          <Tag className="w-5 h-5" style={{ color: c.color }} />
                        </div>
                        <p className="mt-1.5 w-full text-sm font-bold text-white line-clamp-1">{c.name}</p>
                        <p className="text-[10px] text-white/35">
                          {items.filter(i => i.category_id === c.id).length} {t.inv_items_count_suffix}
                        </p>

                        <span className="my-2 h-px w-full bg-white/8" />

                        <div className="flex items-start justify-center gap-2 card-actions">
                          <div className="flex flex-col items-center gap-1">
                            <button
                              onClick={() => deleteCat(c.id)}
                              className={cn(
                                'w-8 h-8 rounded-lg flex items-center justify-center transition-all active:scale-95',
                                armed
                                  ? 'bg-rose-500/90 text-white'
                                  : 'bg-rose-500/15 text-rose-400 hover:bg-rose-500/25',
                              )}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                            <span className={cn('text-[9px] font-medium', armed ? 'text-rose-400' : 'text-white/40')}>
                              {armed ? t.inv_confirm_q : t.delete}
                            </span>
                          </div>
                          <div className="flex flex-col items-center gap-1">
                            <button
                              onClick={() => openCatEdit(c)}
                              className="w-8 h-8 rounded-lg bg-sky-500/15 text-sky-400 hover:bg-sky-500/25 flex items-center justify-center transition-all active:scale-95"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <span className="text-[9px] font-medium text-white/40">{t.edit}</span>
                          </div>
                        </div>
                      </motion.div>
                    )
                  })}
                </motion.div>
                {categories.length === 0 && (
                  <p className="text-center py-10 text-white/25 text-sm">{t.inv_no_categories}</p>
                )}
              </div>
            )}

            {/* ══ UNITS TAB ══ */}
            {tab === 'units' && (
              <div>
                <motion.div
                  initial={{ opacity: 0, y: 16 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.42, ease: 'circOut' }}
                  className="flex items-center gap-3 mb-6"
                >
                  <div className="w-9 h-9 rounded-xl bg-blue-500/15 flex items-center justify-center">
                    <Ruler className="w-5 h-5 text-blue-400" />
                  </div>
                  <div>
                    <h2 className="text-base font-semibold text-white">{t.inv_units_title}</h2>
                    <p className="text-xs text-white/40">{t.inv_units_subtitle}</p>
                  </div>
                  <span className="px-2 py-0.5 rounded-full bg-white/8 text-xs text-white/50">{units.length}</span>
                  {units.length === 0 && (
                    <button
                      onClick={seedUnits}
                      className="ms-auto flex items-center gap-2 px-4 py-2 bg-white/8 hover:bg-white/12 text-white/70 text-sm font-medium rounded-xl active:scale-95 transition-all"
                    >
                      {t.inv_import_defaults}
                    </button>
                  )}
                </motion.div>

                <motion.div
                  variants={CONTAINER}
                  initial="hidden"
                  animate="show"
                  className="grid grid-cols-2 sm:grid-cols-[repeat(auto-fill,minmax(170px,1fr))] gap-2.5"
                >
                  <button
                    onClick={openUnitAdd}
                    className="min-h-[130px] rounded-xl border-2 border-dashed border-white/15 hover:border-emerald-500/40 hover:bg-emerald-500/[0.04] flex flex-col items-center justify-center gap-2 text-white/40 hover:text-emerald-400 transition-all active:scale-95"
                  >
                    <span className="w-9 h-9 rounded-full bg-white/5 flex items-center justify-center">
                      <Plus className="w-4 h-4" />
                    </span>
                    <span className="text-[11px] font-semibold">{t.inv_add_unit}</span>
                  </button>
                  {units.map(u => {
                    const armed = unitDelId === u.id
                    return (
                      <motion.div
                        variants={ITEM}
                        key={u.id}
                        className="flex flex-col items-center rounded-xl bg-white/5 border border-white/10 hover:border-white/20 px-2.5 py-2.5 text-center transition-colors"
                      >
                        <div className="w-11 h-11 rounded-xl bg-blue-500/15 border border-blue-500/20 flex items-center justify-center shrink-0">
                          <span className="text-xs font-black text-blue-400">{u.abbreviation}</span>
                        </div>
                        <p className="mt-1.5 w-full text-sm font-bold text-white line-clamp-1">{u.name}</p>
                        <p className="text-[10px] text-white/35">{u.abbreviation}</p>

                        <span className="my-2 h-px w-full bg-white/8" />

                        <div className="flex items-start justify-center gap-2 card-actions">
                          <div className="flex flex-col items-center gap-1">
                            <button
                              onClick={() => deleteUnit(u.id)}
                              className={cn(
                                'w-8 h-8 rounded-lg flex items-center justify-center transition-all active:scale-95',
                                armed
                                  ? 'bg-rose-500/90 text-white'
                                  : 'bg-rose-500/15 text-rose-400 hover:bg-rose-500/25',
                              )}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                            <span className={cn('text-[9px] font-medium', armed ? 'text-rose-400' : 'text-white/40')}>
                              {armed ? t.inv_del_q : t.delete}
                            </span>
                          </div>
                          <div className="flex flex-col items-center gap-1">
                            <button
                              onClick={() => openUnitEdit(u)}
                              className="w-8 h-8 rounded-lg bg-sky-500/15 text-sky-400 hover:bg-sky-500/25 flex items-center justify-center transition-all active:scale-95"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <span className="text-[9px] font-medium text-white/40">{t.edit}</span>
                          </div>
                        </div>
                      </motion.div>
                    )
                  })}
                </motion.div>
                {units.length === 0 && <p className="text-center py-10 text-white/25 text-sm">{t.inv_no_units}</p>}
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* ══ CATEGORY MODAL ══ */}
      {catModal && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="w-full max-w-sm bg-[#0d1220]/95 backdrop-blur-2xl border border-white/15 rounded-3xl p-6 shadow-2xl">
            <div className="flex items-center justify-between mb-5">
              <h2 className="text-base font-semibold text-white">
                {catEditId ? t.inv_edit_category : t.inv_add_category}
              </h2>
              <button
                onClick={() => setCatModal(false)}
                className="w-8 h-8 rounded-xl bg-white/5 hover:bg-white/10 flex items-center justify-center text-white/50 hover:text-white transition-all active:scale-95"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-4">
              <div>
                <label className="block text-xs text-white/50 mb-1.5 font-medium">{t.inv_name_req}</label>
                <input
                  value={catForm.name}
                  onChange={e => setCatForm(f => ({ ...f, name: e.target.value }))}
                  placeholder={t.inv_name_ph}
                  className="w-full bg-white/5 border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-white/25 focus:outline-none focus:border-emerald-500/50 transition-colors"
                />
              </div>
              <div>
                <label className="block text-xs text-white/50 mb-2 font-medium">{t.inv_color}</label>
                <div className="flex items-center gap-2 flex-wrap">
                  {COLOR_PRESETS.map(c => (
                    <button
                      key={c}
                      onClick={() => setCatForm(f => ({ ...f, color: c }))}
                      className="w-7 h-7 rounded-lg transition-all active:scale-95 flex items-center justify-center"
                      style={{ backgroundColor: c }}
                    >
                      {catForm.color === c && <Check className="w-4 h-4 text-white drop-shadow" />}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <div className="flex gap-3 mt-6">
              <button
                onClick={() => setCatModal(false)}
                className="flex-1 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 text-white/60 text-sm font-medium transition-all active:scale-95"
              >
                {t.inv_cancel}
              </button>
              <button
                onClick={saveCat}
                disabled={!catForm.name.trim() || catSaving}
                className="flex-1 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-600 disabled:opacity-40 text-white text-sm font-medium transition-all active:scale-95 flex items-center justify-center gap-2"
              >
                {catSaving && <Loader2 className="w-4 h-4 animate-spin" />}
                {catEditId ? t.inv_save : t.inv_add}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ══ UNIT MODAL ══ */}
      {unitModal && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="w-full max-w-sm bg-[#0d1220]/95 backdrop-blur-2xl border border-white/15 rounded-3xl p-6 shadow-2xl">
            <div className="flex items-center justify-between mb-5">
              <h2 className="text-base font-semibold text-white">{unitEditId ? t.inv_edit_unit : t.inv_add_unit}</h2>
              <button
                onClick={() => setUnitModal(false)}
                className="w-8 h-8 rounded-xl bg-white/5 hover:bg-white/10 flex items-center justify-center text-white/50 hover:text-white transition-all active:scale-95"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-white/50 mb-1.5 font-medium">{t.inv_unit_name_req}</label>
                <input
                  value={unitForm.name}
                  onChange={e => setUnitForm(f => ({ ...f, name: e.target.value }))}
                  placeholder="Kilogram"
                  className="w-full bg-white/5 border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-white/25 focus:outline-none focus:border-emerald-500/50 transition-colors"
                />
              </div>
              <div>
                <label className="block text-xs text-white/50 mb-1.5 font-medium">{t.inv_abbreviation_req}</label>
                <input
                  value={unitForm.abbreviation}
                  onChange={e => setUnitForm(f => ({ ...f, abbreviation: e.target.value }))}
                  placeholder="kg"
                  className="w-full bg-white/5 border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-white/25 focus:outline-none focus:border-emerald-500/50 transition-colors font-mono"
                />
              </div>
            </div>
            <div className="flex gap-3 mt-6">
              <button
                onClick={() => setUnitModal(false)}
                className="flex-1 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 text-white/60 text-sm font-medium transition-all active:scale-95"
              >
                {t.inv_cancel}
              </button>
              <button
                onClick={saveUnit}
                disabled={!unitForm.name.trim() || !unitForm.abbreviation.trim() || unitSaving}
                className="flex-1 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-600 disabled:opacity-40 text-white text-sm font-medium transition-all active:scale-95 flex items-center justify-center gap-2"
              >
                {unitSaving && <Loader2 className="w-4 h-4 animate-spin" />}
                {unitEditId ? t.inv_save : t.inv_add}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ══ ITEM MODAL ══ */}
      {itemModal && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="w-full max-w-md bg-[#0d1220]/95 backdrop-blur-2xl border border-white/15 rounded-3xl p-6 shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-5">
              <h2 className="text-base font-semibold text-white">{itemEditId ? t.inv_edit_item : t.inv_add_item}</h2>
              <button
                onClick={() => setItemModal(false)}
                className="w-8 h-8 rounded-xl bg-white/5 hover:bg-white/10 flex items-center justify-center text-white/50 hover:text-white transition-all active:scale-95"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-4">
              {/* Name + SKU */}
              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-2">
                  <label className="block text-xs text-white/50 mb-1.5 font-medium">{t.inv_item_name_req}</label>
                  <input
                    value={itemForm.name}
                    onChange={e => setItemForm(f => ({ ...f, name: e.target.value }))}
                    placeholder="e.g. Tomato, Olive Oil…"
                    className="w-full bg-white/5 border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-white/25 focus:outline-none focus:border-emerald-500/50 transition-colors"
                  />
                </div>
                <div>
                  <label className="block text-xs text-white/50 mb-1.5 font-medium">{t.inv_sku}</label>
                  <input
                    value={itemForm.sku ?? ''}
                    onChange={e => setItemForm(f => ({ ...f, sku: e.target.value }))}
                    placeholder="TOM-001"
                    className="w-full bg-white/5 border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-white/25 focus:outline-none focus:border-emerald-500/50 transition-colors font-mono"
                  />
                </div>
              </div>

              {/* Category + Unit */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-white/50 mb-1.5 font-medium">{t.inv_category}</label>
                  <select
                    value={itemForm.category_id ?? ''}
                    onChange={e => setItemForm(f => ({ ...f, category_id: e.target.value || null }))}
                    className="w-full bg-[#0d1220] border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-emerald-500/50 transition-colors"
                  >
                    <option value="">{t.inv_none}</option>
                    {categories.map(c => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-white/50 mb-1.5 font-medium">{t.inv_unit}</label>
                  <select
                    value={itemForm.unit_id ?? ''}
                    onChange={e => setItemForm(f => ({ ...f, unit_id: e.target.value || null }))}
                    className="w-full bg-[#0d1220] border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-emerald-500/50 transition-colors"
                  >
                    <option value="">{t.inv_none}</option>
                    {units.map(u => (
                      <option key={u.id} value={u.id}>
                        {u.name} ({u.abbreviation})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Stock + Min stock */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-white/50 mb-1.5 font-medium">{t.inv_current_stock}</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={itemForm.current_stock}
                    onChange={e => setItemForm(f => ({ ...f, current_stock: parseFloat(e.target.value) || 0 }))}
                    className="w-full bg-white/5 border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-emerald-500/50 transition-colors"
                  />
                </div>
                <div>
                  <label className="block text-xs text-white/50 mb-1.5 font-medium">{t.inv_min_stock}</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={itemForm.min_stock}
                    onChange={e => setItemForm(f => ({ ...f, min_stock: parseFloat(e.target.value) || 0 }))}
                    className="w-full bg-white/5 border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-emerald-500/50 transition-colors"
                  />
                </div>
              </div>

              {/* Active */}
              <div className="flex items-center justify-between p-3 bg-white/3 rounded-xl">
                <span className="text-sm text-white/70">{t.inv_active_label}</span>
                <button onClick={() => setItemForm(f => ({ ...f, active: !f.active }))} className="active:scale-95">
                  {itemForm.active ? (
                    <ToggleRight className="w-6 h-6 text-emerald-400" />
                  ) : (
                    <ToggleLeft className="w-6 h-6 text-white/25" />
                  )}
                </button>
              </div>
            </div>

            <div className="flex gap-3 mt-6">
              <button
                onClick={() => setItemModal(false)}
                className="flex-1 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 text-white/60 text-sm font-medium transition-all active:scale-95"
              >
                {t.inv_cancel}
              </button>
              <button
                onClick={saveItem}
                disabled={!itemForm.name.trim() || itemSaving}
                className="flex-1 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-600 disabled:opacity-40 text-white text-sm font-medium transition-all active:scale-95 flex items-center justify-center gap-2"
              >
                {itemSaving && <Loader2 className="w-4 h-4 animate-spin" />}
                {itemEditId ? t.inv_save_changes : t.inv_add_item}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

'use client'
import { motion, type Variants } from 'framer-motion'
import {
  Plus,
  Pencil,
  Trash2,
  CreditCard,
  X,
  ToggleLeft,
  ToggleRight,
  Star,
  Loader2,
  AlertCircle,
  Coins,
} from 'lucide-react'
import { useState, useEffect } from 'react'
import { usePaymentMethods, type CachedPayMethod, type CachedCurrency } from '@/hooks/usePaymentMethods'
import { useLanguage } from '@/lib/i18n/LanguageContext'
import { createClient } from '@/lib/supabase/client'
import { cn } from '@/lib/utils'

// ── Types ──────────────────────────────────────────────────────
type IconType = 'cash' | 'card' | 'online' | 'wallet' | 'other'
type PayMethod = CachedPayMethod & { icon_type: IconType }
type Currency = CachedCurrency

// ── Constants ──────────────────────────────────────────────────
const ICONS: { value: IconType; labelKey: 'pm_cash' | 'pm_card' | 'pm_online' | string; emoji: string }[] = [
  { value: 'cash', labelKey: 'pm_cash', emoji: '💵' },
  { value: 'card', labelKey: 'pm_card', emoji: '💳' },
  { value: 'online', labelKey: 'pm_online', emoji: '🌐' },
  { value: 'wallet', labelKey: 'wallet', emoji: '👛' },
  { value: 'other', labelKey: 'other', emoji: '🏦' },
]

const DECIMAL_OPTIONS = [
  { value: 0, label: '0', example: '1,000' },
  { value: 2, label: '2', example: '1,000.00' },
  { value: 3, label: '3', example: '1,000.000' },
]

const PRESET_CURRENCIES = [
  { name: 'Iraqi Dinar', symbol: 'IQD', decimal_places: 0 },
  { name: 'US Dollar', symbol: '$', decimal_places: 2 },
  { name: 'Euro', symbol: '€', decimal_places: 2 },
  { name: 'British Pound', symbol: '£', decimal_places: 2 },
  { name: 'Turkish Lira', symbol: '₺', decimal_places: 2 },
  { name: 'Saudi Riyal', symbol: 'SAR', decimal_places: 2 },
]

const EMPTY_PAY = { name: '', icon_type: 'cash' as IconType, active: true, is_default: false }
const IQD_DEFAULT = { name: 'Iraqi Dinar', symbol: 'IQD', decimal_places: 0, is_default: true }
const EMPTY_CUR = { name: '', symbol: '', decimal_places: 2, is_default: false }

function getEmoji(type: IconType) {
  return ICONS.find(i => i.value === type)?.emoji ?? '💳'
}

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

// ── Main Page ──────────────────────────────────────────────────
export default function PaymentMethodPage() {
  const { t } = useLanguage()
  const supabase = createClient()

  const [tab, setTab] = useState<'currency' | 'payment'>('currency')
  const [restaurantId] = useState<string | null>(() =>
    typeof window !== 'undefined' ? localStorage.getItem('restaurant_id') : null,
  )

  const { data: swrData, error: swrError, mutate } = usePaymentMethods(restaurantId)
  const methods = (swrData?.methods ?? []) as PayMethod[]
  const currencies = swrData?.currencies ?? []
  const error = swrError ? (swrError as Error).message : null

  // Auto-seed IQD currency and Cash payment method for restaurants that have none
  useEffect(() => {
    if (!swrData || !restaurantId) return
    const toInsert: PromiseLike<unknown>[] = []
    if ((swrData.currencies ?? []).length === 0) {
      toInsert.push(
        supabase.from('currencies').insert({
          restaurant_id: restaurantId,
          name: 'Iraqi Dinar',
          symbol: 'IQD',
          decimal_places: 0,
          is_default: true,
          sort_order: 0,
        }),
      )
    }
    if ((swrData.methods ?? []).length === 0) {
      toInsert.push(
        supabase.from('payment_methods').insert({
          restaurant_id: restaurantId,
          name: 'کاش',
          icon_type: 'cash',
          active: true,
          is_default: true,
          sort_order: 0,
        }),
      )
    }
    if (toInsert.length > 0) Promise.all(toInsert).then(() => mutate())
  }, [swrData]) // eslint-disable-line react-hooks/exhaustive-deps

  const [payModal, setPayModal] = useState(false)
  const [editPayId, setEditPayId] = useState<string | null>(null)
  const [payForm, setPayForm] = useState(EMPTY_PAY)
  const [paySaving, setPaySaving] = useState(false)
  const [deletePayId, setDeletePayId] = useState<string | null>(null)

  const [curModal, setCurModal] = useState(false)
  const [editCurId, setEditCurId] = useState<string | null>(null)
  const [curForm, setCurForm] = useState(EMPTY_CUR)
  const [curSaving, setCurSaving] = useState(false)
  const [deleteCurId, setDeleteCurId] = useState<string | null>(null)

  // ── Currency CRUD ──────────────────────────────────────────
  const openAddCur = () => {
    setEditCurId(null)
    setCurForm(currencies.length === 0 ? IQD_DEFAULT : EMPTY_CUR)
    setCurModal(true)
  }
  const openEditCur = (c: Currency) => {
    setEditCurId(c.id)
    setCurForm({ name: c.name, symbol: c.symbol, decimal_places: c.decimal_places, is_default: c.is_default })
    setCurModal(true)
  }

  const applyPreset = (p: (typeof PRESET_CURRENCIES)[0]) => {
    setCurForm(f => ({ ...f, name: p.name, symbol: p.symbol, decimal_places: p.decimal_places }))
  }

  const saveCurrency = async () => {
    if (!curForm.name.trim() || !curForm.symbol.trim() || !restaurantId) return
    setCurSaving(true)

    if (curForm.is_default) {
      await supabase
        .from('currencies')
        .update({ is_default: false, updated_at: new Date().toISOString() })
        .eq('restaurant_id', restaurantId)
    }

    const payload = {
      name: curForm.name.trim(),
      symbol: curForm.symbol.trim(),
      decimal_places: curForm.decimal_places,
      is_default: curForm.is_default,
      updated_at: new Date().toISOString(),
    }

    if (editCurId) {
      const { error: err } = await supabase.from('currencies').update(payload).eq('id', editCurId)
      if (!err)
        mutate(
          prev =>
            prev
              ? {
                  ...prev,
                  currencies: currencies.map(c => {
                    if (c.id === editCurId) return { ...c, ...payload }
                    if (curForm.is_default) return { ...c, is_default: false }
                    return c
                  }),
                }
              : prev,
          false,
        )
    } else {
      const nextOrder = currencies.length > 0 ? Math.max(...currencies.map(c => c.sort_order)) + 1 : 0
      const { data, error: err } = await supabase
        .from('currencies')
        .insert({ restaurant_id: restaurantId, ...payload, sort_order: nextOrder })
        .select()
        .single()
      if (!err && data)
        mutate(
          prev =>
            prev
              ? {
                  ...prev,
                  currencies: [
                    ...currencies.map(c => (curForm.is_default ? { ...c, is_default: false } : c)),
                    data as Currency,
                  ],
                }
              : prev,
          false,
        )
    }

    setCurSaving(false)
    setCurModal(false)
  }

  const setDefaultCurrency = async (c: Currency) => {
    if (!restaurantId) return
    await supabase
      .from('currencies')
      .update({ is_default: false, updated_at: new Date().toISOString() })
      .eq('restaurant_id', restaurantId)
    await supabase.from('currencies').update({ is_default: true, updated_at: new Date().toISOString() }).eq('id', c.id)
    mutate(
      prev => (prev ? { ...prev, currencies: currencies.map(x => ({ ...x, is_default: x.id === c.id })) } : prev),
      false,
    )
  }

  const deleteCurrency = async (id: string) => {
    if (deleteCurId !== id) {
      setDeleteCurId(id)
      setTimeout(() => setDeleteCurId(d => (d === id ? null : d)), 3000)
      return
    }
    const { error: err } = await supabase.from('currencies').delete().eq('id', id)
    if (!err) mutate(prev => (prev ? { ...prev, currencies: currencies.filter(c => c.id !== id) } : prev), false)
    setDeleteCurId(null)
  }

  // ── Payment Method CRUD ────────────────────────────────────
  const openAddPay = () => {
    setEditPayId(null)
    setPayForm(
      methods.length === 0 ? { name: t.pm_cash, icon_type: 'cash', active: true, is_default: true } : EMPTY_PAY,
    )
    setPayModal(true)
  }
  const openEditPay = (m: PayMethod) => {
    setEditPayId(m.id)
    setPayForm({ name: m.name, icon_type: m.icon_type, active: m.active, is_default: m.is_default })
    setPayModal(true)
  }

  const savePay = async () => {
    if (!payForm.name.trim() || !restaurantId) return
    setPaySaving(true)

    if (payForm.is_default) {
      await supabase
        .from('payment_methods')
        .update({ is_default: false, updated_at: new Date().toISOString() })
        .eq('restaurant_id', restaurantId)
    }

    const payload = {
      name: payForm.name,
      icon_type: payForm.icon_type,
      active: payForm.active,
      is_default: payForm.is_default,
      updated_at: new Date().toISOString(),
    }

    if (editPayId) {
      const { error: err } = await supabase.from('payment_methods').update(payload).eq('id', editPayId)
      if (!err)
        mutate(
          prev =>
            prev
              ? {
                  ...prev,
                  methods: methods.map(m => {
                    if (m.id === editPayId) return { ...m, ...payload }
                    if (payForm.is_default) return { ...m, is_default: false }
                    return m
                  }),
                }
              : prev,
          false,
        )
    } else {
      const nextOrder = methods.length > 0 ? Math.max(...methods.map(m => m.sort_order)) + 1 : 0
      const { data, error: err } = await supabase
        .from('payment_methods')
        .insert({ restaurant_id: restaurantId, ...payload, sort_order: nextOrder })
        .select()
        .single()
      if (!err && data)
        mutate(
          prev =>
            prev
              ? {
                  ...prev,
                  methods: [
                    ...methods.map(m => (payForm.is_default ? { ...m, is_default: false } : m)),
                    data as PayMethod,
                  ],
                }
              : prev,
          false,
        )
    }

    setPaySaving(false)
    setPayModal(false)
  }

  const setDefaultPay = async (m: PayMethod) => {
    if (!restaurantId) return
    await supabase
      .from('payment_methods')
      .update({ is_default: false, updated_at: new Date().toISOString() })
      .eq('restaurant_id', restaurantId)
    await supabase
      .from('payment_methods')
      .update({ is_default: true, updated_at: new Date().toISOString() })
      .eq('id', m.id)
    mutate(prev => (prev ? { ...prev, methods: methods.map(x => ({ ...x, is_default: x.id === m.id })) } : prev), false)
  }

  const toggleActive = async (m: PayMethod) => {
    const newVal = !m.active
    mutate(
      prev => (prev ? { ...prev, methods: methods.map(x => (x.id === m.id ? { ...x, active: newVal } : x)) } : prev),
      false,
    )
    await supabase
      .from('payment_methods')
      .update({ active: newVal, updated_at: new Date().toISOString() })
      .eq('id', m.id)
  }

  const deletePay = async (id: string) => {
    if (deletePayId !== id) {
      setDeletePayId(id)
      setTimeout(() => setDeletePayId(d => (d === id ? null : d)), 3000)
      return
    }
    const { error: err } = await supabase.from('payment_methods').delete().eq('id', id)
    if (!err) mutate(prev => (prev ? { ...prev, methods: methods.filter(m => m.id !== id) } : prev), false)
    setDeletePayId(null)
  }

  // ── Render ─────────────────────────────────────────────────
  if (error)
    return (
      <div className="flex items-start gap-3 p-4 rounded-2xl bg-rose-500/10 border border-rose-500/20 max-w-md">
        <AlertCircle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
        <div>
          <p className="text-sm text-rose-400 font-semibold">Failed to load</p>
          <p className="text-xs text-white/40 mt-1 font-mono">{error}</p>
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
      key="menu-payment-method-page"
      variants={PAGE}
      initial="hidden"
      animate="show"
      exit="exit"
      className="max-w-3xl mx-auto"
    >
      <>
        {/* ── Tab bar ── */}
        <div className="flex gap-1 mb-6 p-1 rounded-2xl bg-white/4 border border-white/8 w-fit">
          {[
            { key: 'currency' as const, icon: <Coins className="w-4 h-4" />, label: t.cur_tab },
            { key: 'payment' as const, icon: <CreditCard className="w-4 h-4" />, label: t.pm_title },
          ].map(({ key, icon, label }) => (
            <button
              key={key}
              onClick={() => setTab(key)}
              className={cn(
                'flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-medium transition-all',
                tab === key
                  ? 'bg-amber-500 text-white shadow-lg shadow-amber-500/20'
                  : 'text-white/50 hover:text-white/70',
              )}
            >
              {icon}
              {label}
            </button>
          ))}
        </div>

        {/* ── Currency tab ── */}
        {tab === 'currency' && (
          <div>
            <div className="flex items-center gap-3 mb-6">
              <div className="w-9 h-9 rounded-xl bg-amber-500/15 flex items-center justify-center">
                <Coins className="w-5 h-5 text-amber-400" />
              </div>
              <div>
                <h1 className="text-lg font-semibold text-white">{t.cur_title}</h1>
                <p className="text-xs text-white/40">{t.cur_subtitle}</p>
              </div>
              <span className="px-2 py-0.5 rounded-full bg-white/8 text-xs text-white/50">{currencies.length}</span>
            </div>

            <motion.div
              variants={LIST}
              initial="hidden"
              animate="visible"
              className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2.5"
            >
              {/* Add-new card */}
              <button
                onClick={openAddCur}
                className="min-h-[160px] rounded-xl border-2 border-dashed border-white/15 hover:border-amber-500/40 hover:bg-amber-500/[0.04] flex flex-col items-center justify-center gap-2 text-white/40 hover:text-amber-400 transition-all active:scale-95"
              >
                <span className="w-9 h-9 rounded-full bg-white/5 flex items-center justify-center">
                  <Plus className="w-4 h-4" />
                </span>
                <span className="text-[11px] font-semibold">{t.cur_add}</span>
              </button>
              {currencies.map(c => {
                const armed = deleteCurId === c.id
                return (
                  <motion.div
                    key={c.id}
                    variants={ITEM_VAR}
                    className="flex flex-col items-center rounded-xl border bg-white/5 border-white/10 hover:border-white/20 px-2.5 py-2.5 text-center transition-colors"
                  >
                    <div className="w-11 h-11 rounded-xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center shrink-0">
                      <span className="text-sm font-extrabold text-amber-400">{c.symbol}</span>
                    </div>
                    <p className="mt-1.5 w-full text-sm font-bold text-white line-clamp-1">{c.name}</p>
                    {c.is_default && (
                      <span className="mt-0.5 inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded-md bg-amber-500/15 text-amber-400">
                        <Star className="w-2.5 h-2.5" />
                        {t.cur_default_badge}
                      </span>
                    )}
                    <p className="mt-0.5 text-[10px] text-white/35 line-clamp-1 w-full">
                      {c.decimal_places} {t.cur_decimal_places} · {c.symbol}
                      {(1234).toFixed(c.decimal_places)}
                    </p>

                    <span className="my-2 h-px w-full bg-white/8" />

                    <div className="flex items-start justify-center gap-2 card-actions">
                      <div className="flex flex-col items-center gap-1">
                        <button
                          onClick={() => deleteCurrency(c.id)}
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
                          onClick={() => !c.is_default && setDefaultCurrency(c)}
                          disabled={c.is_default}
                          className={cn(
                            'w-8 h-8 rounded-lg flex items-center justify-center transition-all active:scale-95',
                            c.is_default
                              ? 'bg-amber-500/20 text-amber-400'
                              : 'bg-white/5 text-white/30 hover:bg-amber-500/15 hover:text-amber-400',
                          )}
                        >
                          <Star className="w-3.5 h-3.5" fill={c.is_default ? 'currentColor' : 'none'} />
                        </button>
                        <span className="text-[9px] font-medium text-white/40">{t.set_as_default}</span>
                      </div>
                      <div className="flex flex-col items-center gap-1">
                        <button
                          onClick={() => openEditCur(c)}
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
              {currencies.length === 0 && (
                <div className="col-span-full text-center py-12 text-white/25 text-sm">No currencies yet.</div>
              )}
            </motion.div>
          </div>
        )}

        {/* ── Payment Methods tab ── */}
        {tab === 'payment' && (
          <div>
            <div className="flex items-center gap-3 mb-6">
              <div className="w-9 h-9 rounded-xl bg-indigo-500/15 flex items-center justify-center">
                <CreditCard className="w-5 h-5 text-indigo-400" />
              </div>
              <div>
                <h1 className="text-lg font-semibold text-white">{t.pm_title}</h1>
                <p className="text-xs text-white/40">{t.pm_subtitle}</p>
              </div>
              <span className="px-2 py-0.5 rounded-full bg-white/8 text-xs text-white/50">{methods.length}</span>
            </div>

            <motion.div
              variants={LIST}
              initial="hidden"
              animate="visible"
              className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2.5"
            >
              {/* Add-new card */}
              <button
                onClick={openAddPay}
                className="min-h-[160px] rounded-xl border-2 border-dashed border-white/15 hover:border-amber-500/40 hover:bg-amber-500/[0.04] flex flex-col items-center justify-center gap-2 text-white/40 hover:text-amber-400 transition-all active:scale-95"
              >
                <span className="w-9 h-9 rounded-full bg-white/5 flex items-center justify-center">
                  <Plus className="w-4 h-4" />
                </span>
                <span className="text-[11px] font-semibold">{t.pm_add}</span>
              </button>
              {methods.map(m => {
                const armed = deletePayId === m.id
                return (
                  <motion.div
                    key={m.id}
                    variants={ITEM_VAR}
                    className={cn(
                      'flex flex-col items-center rounded-xl border bg-white/5 px-2.5 py-2.5 text-center transition-colors',
                      m.active ? 'border-white/10 hover:border-white/20' : 'border-white/5 opacity-55',
                    )}
                  >
                    <div className="relative w-11 h-11 rounded-xl bg-white/8 border border-white/10 flex items-center justify-center text-xl shrink-0">
                      {getEmoji(m.icon_type)}
                      <button
                        onClick={() => !m.is_default && setDefaultPay(m)}
                        disabled={m.is_default}
                        title={t.set_as_default}
                        className={cn(
                          'absolute -top-1.5 -end-1.5 w-5 h-5 rounded-full flex items-center justify-center transition-all active:scale-95',
                          m.is_default
                            ? 'bg-amber-500 text-white'
                            : 'bg-white/10 text-white/40 hover:bg-amber-500/70 hover:text-white',
                        )}
                      >
                        <Star className="w-2.5 h-2.5" fill={m.is_default ? 'currentColor' : 'none'} />
                      </button>
                    </div>
                    <p className="mt-1.5 w-full text-sm font-bold text-white line-clamp-1">{m.name}</p>
                    <p className="text-[10px] text-white/35 capitalize line-clamp-1 w-full">{m.icon_type}</p>

                    <span className="my-2 h-px w-full bg-white/8" />

                    <div className="flex items-start justify-center gap-2 card-actions">
                      <div className="flex flex-col items-center gap-1">
                        <button
                          onClick={() => deletePay(m.id)}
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
                          onClick={() => toggleActive(m)}
                          className={cn(
                            'w-8 h-8 rounded-lg flex items-center justify-center transition-all active:scale-95',
                            m.active
                              ? 'bg-emerald-500/15 text-emerald-400 hover:bg-emerald-500/25'
                              : 'bg-white/5 text-white/30 hover:bg-white/10',
                          )}
                        >
                          {m.active ? <ToggleRight className="w-4 h-4" /> : <ToggleLeft className="w-4 h-4" />}
                        </button>
                        <span className="text-[9px] font-medium text-white/40">{t.active}</span>
                      </div>
                      <div className="flex flex-col items-center gap-1">
                        <button
                          onClick={() => openEditPay(m)}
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
              {methods.length === 0 && (
                <div className="col-span-full text-center py-12 text-white/25 text-sm">{t.pm_no_data}</div>
              )}
            </motion.div>
          </div>
        )}

        {/* ── Currency Modal ── */}
        {curModal && (
          <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
            <div className="w-full max-w-md bg-[#0d1220]/95 backdrop-blur-2xl border border-white/15 rounded-3xl p-6 shadow-2xl">
              <div className="flex items-center justify-between mb-5">
                <h2 className="text-base font-semibold text-white">{editCurId ? t.cur_modal_edit : t.cur_modal_add}</h2>
                <button
                  onClick={() => setCurModal(false)}
                  className="w-8 h-8 rounded-xl bg-white/5 hover:bg-white/10 flex items-center justify-center text-white/50 hover:text-white transition-all active:scale-95"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-4">
                {/* Presets */}
                {!editCurId && (
                  <div>
                    <label className="block text-xs text-white/50 mb-2 font-medium">{t.cur_presets}</label>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {PRESET_CURRENCIES.map(p => (
                        <button
                          key={p.symbol}
                          onClick={() => applyPreset(p)}
                          className={cn(
                            'py-2 px-3 rounded-xl text-xs font-medium text-left transition-all active:scale-95 border',
                            curForm.symbol === p.symbol
                              ? 'bg-amber-500/20 border-amber-500/30 text-amber-400'
                              : 'bg-white/5 border-white/10 text-white/50 hover:bg-white/8',
                          )}
                        >
                          <span className="font-bold">{p.symbol}</span>
                          <span className="block text-white/30 text-[10px] truncate">{p.name}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div>
                  <label className="block text-xs text-white/50 mb-1.5 font-medium">{t.cur_name} *</label>
                  <input
                    value={curForm.name}
                    onChange={e => setCurForm(f => ({ ...f, name: e.target.value }))}
                    placeholder="e.g. Iraqi Dinar"
                    className="w-full bg-white/5 border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-white/25 focus:outline-none focus:border-amber-500/50 transition-colors"
                  />
                </div>

                <div>
                  <label className="block text-xs text-white/50 mb-1.5 font-medium">{t.cur_symbol} *</label>
                  <input
                    value={curForm.symbol}
                    onChange={e => setCurForm(f => ({ ...f, symbol: e.target.value }))}
                    placeholder="e.g. IQD or $"
                    className="w-full bg-white/5 border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-white/25 focus:outline-none focus:border-amber-500/50 transition-colors font-mono"
                  />
                </div>

                <div>
                  <label className="block text-xs text-white/50 mb-2 font-medium">{t.cur_decimal_places}</label>
                  <div className="grid grid-cols-3 sm:grid-cols-3 gap-2">
                    {DECIMAL_OPTIONS.map(opt => (
                      <button
                        key={opt.value}
                        onClick={() => setCurForm(f => ({ ...f, decimal_places: opt.value }))}
                        className={cn(
                          'py-2.5 rounded-xl text-xs font-medium transition-all active:scale-95 border',
                          curForm.decimal_places === opt.value
                            ? 'bg-amber-500/20 border-amber-500/30 text-amber-400'
                            : 'bg-white/5 border-white/10 text-white/50 hover:bg-white/8',
                        )}
                      >
                        <span className="block font-bold text-sm">{opt.label}</span>
                        <span className="block text-white/30 text-[10px] mt-0.5">
                          {curForm.symbol || '$'}
                          {(1234).toFixed(opt.value)}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-between p-3 bg-white/3 rounded-xl">
                  <span className="text-sm text-white/70">{t.set_as_default}</span>
                  <button
                    onClick={() => setCurForm(f => ({ ...f, is_default: !f.is_default }))}
                    className="active:scale-95"
                  >
                    {curForm.is_default ? (
                      <ToggleRight className="w-6 h-6 text-amber-400" />
                    ) : (
                      <ToggleLeft className="w-6 h-6 text-white/25" />
                    )}
                  </button>
                </div>
              </div>

              <div className="flex gap-3 mt-6">
                <button
                  onClick={() => setCurModal(false)}
                  className="flex-1 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 text-white/60 text-sm font-medium transition-all active:scale-95"
                >
                  {t.cancel}
                </button>
                <button
                  onClick={saveCurrency}
                  disabled={!curForm.name.trim() || !curForm.symbol.trim() || curSaving}
                  className="flex-1 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 disabled:opacity-40 text-white text-sm font-medium transition-all active:scale-95 flex items-center justify-center gap-2"
                >
                  {curSaving && <Loader2 className="w-4 h-4 animate-spin" />}
                  {editCurId ? t.save_changes : t.cur_add}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ── Payment Method Modal ── */}
        {payModal && (
          <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
            <div className="w-full max-w-md bg-[#0d1220]/95 backdrop-blur-2xl border border-white/15 rounded-3xl p-6 shadow-2xl">
              <div className="flex items-center justify-between mb-5">
                <h2 className="text-base font-semibold text-white">{editPayId ? t.edit : t.pm_add}</h2>
                <button
                  onClick={() => setPayModal(false)}
                  className="w-8 h-8 rounded-xl bg-white/5 hover:bg-white/10 flex items-center justify-center text-white/50 hover:text-white transition-all active:scale-95"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-4">
                <div>
                  <label className="block text-xs text-white/50 mb-1.5 font-medium">{t.pm_name} *</label>
                  <input
                    value={payForm.name}
                    onChange={e => setPayForm(f => ({ ...f, name: e.target.value }))}
                    placeholder="e.g. Cash"
                    className="w-full bg-white/5 border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-white/25 focus:outline-none focus:border-amber-500/50 transition-colors"
                  />
                </div>

                <div>
                  <label className="block text-xs text-white/50 mb-2 font-medium">{t.pm_type}</label>
                  <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                    {ICONS.map(ic => (
                      <button
                        key={ic.value}
                        onClick={() => setPayForm(f => ({ ...f, icon_type: ic.value }))}
                        className={cn(
                          'flex flex-col items-center gap-1 p-2 rounded-xl transition-all active:scale-95',
                          payForm.icon_type === ic.value
                            ? 'bg-amber-500/20 border border-amber-500/30'
                            : 'bg-white/5 border border-white/10 hover:bg-white/8',
                        )}
                      >
                        <span className="text-xl">{ic.emoji}</span>
                        <span
                          className={cn(
                            'text-[10px]',
                            payForm.icon_type === ic.value ? 'text-amber-400' : 'text-white/40',
                          )}
                        >
                          {ic.emoji}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                {(
                  [
                    { k: 'active', label: t.active },
                    { k: 'is_default', label: t.set_as_default },
                  ] as const
                ).map(({ k, label }) => (
                  <div key={k} className="flex items-center justify-between p-3 bg-white/3 rounded-xl">
                    <span className="text-sm text-white/70">{label}</span>
                    <button onClick={() => setPayForm(f => ({ ...f, [k]: !f[k] }))} className="active:scale-95">
                      {payForm[k] ? (
                        <ToggleRight className="w-6 h-6 text-amber-400" />
                      ) : (
                        <ToggleLeft className="w-6 h-6 text-white/25" />
                      )}
                    </button>
                  </div>
                ))}
              </div>

              <div className="flex gap-3 mt-6">
                <button
                  onClick={() => setPayModal(false)}
                  className="flex-1 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 text-white/60 text-sm font-medium transition-all active:scale-95"
                >
                  {t.cancel}
                </button>
                <button
                  onClick={savePay}
                  disabled={!payForm.name.trim() || paySaving}
                  className="flex-1 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 disabled:opacity-40 text-white text-sm font-medium transition-all active:scale-95 flex items-center justify-center gap-2"
                >
                  {paySaving && <Loader2 className="w-4 h-4 animate-spin" />}
                  {editPayId ? t.save_changes : t.pm_add}
                </button>
              </div>
            </div>
          </div>
        )}
      </>
    </motion.div>
  )
}

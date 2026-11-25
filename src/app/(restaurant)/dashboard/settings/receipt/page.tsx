'use client'
import { motion, AnimatePresence, type Variants } from 'framer-motion'
import {
  Receipt,
  Save,
  Loader2,
  AlertCircle,
  Upload,
  Check,
  ImageIcon,
  QrCode,
  Eye,
  Printer,
  FileText,
  Search,
  ChevronDown,
  ChevronUp,
  Hash,
  CheckCircle2,
  ToggleLeft,
  ToggleRight,
  RotateCcw,
  X,
  User,
  Clock,
} from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useState, useEffect, useCallback, useRef } from 'react'
import InvoiceViewModal from '@/components/restaurant/invoice-view-modal'
import { InvoicePrintTemplate } from '@/components/restaurant/InvoiceModal/InvoicePrintTemplate'
import type { ReceiptSettings } from '@/components/restaurant/InvoiceModal/types'
import { ToggleSwitch } from '@/components/ui/ToggleSwitch'
import { useDefaultCurrency } from '@/hooks/useDefaultCurrency'
import { fmtDateNumeric, fmtTime } from '@/lib/format'
import { useLanguage } from '@/lib/i18n/LanguageContext'
import { logAudit } from '@/lib/logAudit'
import { enqueuePrint } from '@/lib/printQueue'
import { printReceiptBytes, reprintBodyFromInvoice } from '@/lib/printReceipt'
import { createClient } from '@/lib/supabase/client'
import { cn } from '@/lib/utils'

const PAGE: Variants = {
  hidden: { opacity: 0, y: 22 },
  show: { opacity: 1, y: 0, transition: { duration: 0.5, ease: 'circOut' as const } },
}

const CONTAINER: Variants = {
  hidden: {},
  show: { transition: { staggerChildren: 0.07 } },
}

const ITEM: Variants = {
  hidden: { opacity: 0, y: 18 },
  show: { opacity: 1, y: 0, transition: { duration: 0.42, ease: 'circOut' as const } },
}

interface RS {
  id?: string
  shop_name: string
  logo_url: string
  phone: string
  address: string
  thank_you_msg: string
  currency_symbol: string
  show_qr: boolean
  qr_url: string
  show_logo: boolean
  show_address: boolean
  show_phone: boolean
  language: string
  show_warning: boolean
  warning_msg: string
}

const DEFAULTS: RS = {
  shop_name: '',
  logo_url: '',
  phone: '',
  address: '',
  thank_you_msg: 'Thank you for your visit!',
  currency_symbol: '$',
  show_qr: true,
  qr_url: '',
  show_logo: true,
  show_address: true,
  show_phone: true,
  language: 'ku',
  show_warning: false,
  warning_msg: '',
}

const SAMPLE_ITEMS = [
  { name: 'Sample Item One', qty: 2, price: 10.0 },
  { name: 'Sample Item Two', qty: 1, price: 15.0 },
]
const SAMPLE_SUBTOTAL = SAMPLE_ITEMS.reduce((s, i) => s + i.price * i.qty, 0)
const SAMPLE_DISCOUNT = 2.0
const SAMPLE_TOTAL = SAMPLE_SUBTOTAL - SAMPLE_DISCOUNT

// ── Live Preview — uses the real InvoicePrintTemplate so it always matches ──
function InvoicePreview({ s, restaurantName }: { s: RS; restaurantName: string }) {
  const now = new Date()
  const dateStr = fmtDateNumeric(now)
  const timeStr = fmtTime(now)
  const displayName = s.shop_name || restaurantName || 'Restaurant Name'
  const sym = s.currency_symbol || '$'

  const rs: ReceiptSettings = {
    shop_name: s.shop_name || null,
    logo_url: s.logo_url || null,
    phone: s.phone || null,
    address: s.address || null,
    thank_you_msg: s.thank_you_msg || null,
    currency_symbol: sym,
    show_qr: s.show_qr,
    qr_url: s.qr_url || null,
    show_logo: s.show_logo,
    show_address: s.show_address,
    show_phone: s.show_phone,
    language: s.language === 'en' ? 'en' : 'ku',
    show_warning: s.show_warning,
    warning_msg: s.warning_msg || null,
  }

  const fmtSample = (n: number) => `${n.toFixed(2)} ${sym}`

  return (
    <div className="select-none">
      <InvoicePrintTemplate
        mode="receipt"
        rs={rs}
        displayName={displayName}
        dateStr={dateStr}
        timeStr={timeStr}
        cashier="Staff"
        tableNum="5"
        guests={2}
        invoiceNum="#12345"
        orderNum="ORD-007"
        paymentMethod="Cash"
        items={SAMPLE_ITEMS}
        subtotal={SAMPLE_SUBTOTAL}
        discount={SAMPLE_DISCOUNT}
        surcharge={0}
        total={SAMPLE_TOTAL}
        amountPaid={0}
        changeAmount={0}
        formatPrice={fmtSample}
      />
    </div>
  )
}

// ── Field ──────────────────────────────────────────────────────
function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="block text-xs text-white/50 mb-1.5">{label}</label>
      {children}
    </div>
  )
}

const INPUT =
  'w-full bg-white/5 border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-white/20 focus:outline-none focus:border-amber-500/50 transition-colors'

// ── Stored Invoice type ────────────────────────────────────────
interface StoredInvoice {
  id: string
  invoice_num: string
  order_id: string | null
  order_num: string | null
  table_num: string | null
  guests: number
  cashier: string | null
  payment_method: string | null
  items: Array<{ name: string; price: number; qty: number }> | null
  subtotal: number
  discount: number
  total: number
  amount_paid: number
  change_amount: number
  customer_name: string | null
  customer_phone: string | null
  created_at: string
  /** Merged in from orders.print_count — how many times Print Receipt was hit for this order before it was paid. */
  print_count?: number
  /** Merged in from orders.print_log — who printed it and when, one entry per click. */
  print_times?: { at: string; by: string }[]
}

// ── Flagged-print badge — bigger, tappable, opens the per-print log ──
function PrintFlagBadge({ count, onClick }: { count: number; onClick: (e: React.MouseEvent) => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-rose-500 hover:bg-rose-400 text-white text-sm font-extrabold transition-all active:scale-95"
    >
      <AlertCircle className="w-4 h-4" />
      {count}×
    </button>
  )
}

// ── All Invoices tab ───────────────────────────────────────────
function AllInvoices({ restaurantId }: { restaurantId: string }) {
  const supabase = createClient()
  const { formatPrice } = useDefaultCurrency()
  const [invoices, setInvoices] = useState<StoredInvoice[]>([])
  const [loading, setLoading] = useState(false)
  const [search, setSearch] = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [expanded, setExpanded] = useState<string | null>(null)
  const [viewInvoice, setViewInvoice] = useState<StoredInvoice | null>(null)
  const [printingId, setPrintingId] = useState<string | null>(null)
  const [logInvoice, setLogInvoice] = useState<StoredInvoice | null>(null)

  // One-tap silent reprint to the configured Receipt / Cashier printer.
  const reprint = (inv: StoredInvoice) => {
    setPrintingId(inv.id)
    const { done } = enqueuePrint({
      kind: 'receipt',
      title: inv.table_num ? `Reprint · Table ${inv.table_num}` : 'Reprint',
      detail: `#${inv.invoice_num}`,
      run: () => printReceiptBytes(reprintBodyFromInvoice(inv, restaurantId)),
    })
    done.finally(() => setPrintingId(cur => (cur === inv.id ? null : cur)))
  }

  const load = useCallback(async () => {
    setLoading(true)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let query: any = supabase
      .from('invoices')
      .select('*')
      .eq('restaurant_id', restaurantId)
      .order('created_at', { ascending: false })

    if (search.trim()) {
      const s = `%${search.trim()}%`
      query = query.or(`invoice_num.ilike.${s},customer_name.ilike.${s},customer_phone.ilike.${s}`)
    }
    if (dateFrom) query = query.gte('created_at', `${dateFrom}T00:00:00`)
    if (dateTo) query = query.lte('created_at', `${dateTo}T23:59:59`)

    const { data } = await query.limit(200)
    const rows: StoredInvoice[] = data ?? []

    // Flag orders whose (unpaid) Print Receipt button was hit more than once —
    // the duplicate-receipt fraud pattern this whole feature exists to surface.
    const orderIds = [...new Set(rows.map(r => r.order_id).filter((id): id is string => !!id))]
    if (orderIds.length) {
      const { data: orderRows } = await supabase.from('orders').select('id, print_count, print_log').in('id', orderIds)
      type OrderPrintRow = { id: string; print_count: number; print_log: { at: string; by: string }[] | null }
      const byOrder = new Map((orderRows ?? []).map((o: OrderPrintRow) => [o.id, o]))
      for (const row of rows) {
        const found = row.order_id ? byOrder.get(row.order_id) : undefined
        row.print_count = found?.print_count ?? 0
        row.print_times = found?.print_log ?? []
      }
    }

    setInvoices(rows)
    setLoading(false)
  }, [restaurantId, search, dateFrom, dateTo]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    load()
  }, [restaurantId]) // eslint-disable-line react-hooks/exhaustive-deps

  // Reload when window/tab regains focus
  useEffect(() => {
    const onFocus = () => load()
    const onVisible = () => {
      if (document.visibilityState === 'visible') load()
    }
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [load])

  return (
    <div className="space-y-4">
      {/* Search / Filter bar — animates once on mount */}
      <motion.div
        initial={{ opacity: 0, y: 18 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.42, ease: 'circOut' }}
        className="flex flex-col sm:flex-row flex-wrap gap-3 items-stretch sm:items-end"
      >
        <div className="flex-1 min-w-[200px] w-full sm:w-auto">
          <label className="block text-xs text-white/40 mb-1.5">ژمارەی پسووڵە / ناوی کڕیار / تەلەفۆن</label>
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-white/30" />
            <input
              value={search}
              onChange={e => setSearch(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && load()}
              placeholder="گەڕان بۆ پسووڵە…"
              className="w-full bg-white/5 border border-white/10 rounded-xl pl-9 pr-3.5 py-2.5 text-sm text-white placeholder-white/20 focus:outline-none focus:border-amber-500/50 transition-colors"
            />
          </div>
        </div>
        <div>
          <label className="block text-xs text-white/40 mb-1.5">لە</label>
          <input
            type="date"
            value={dateFrom}
            onChange={e => setDateFrom(e.target.value)}
            className="w-full bg-white/5 border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-amber-500/50 transition-colors [color-scheme:dark]"
          />
        </div>
        <div>
          <label className="block text-xs text-white/40 mb-1.5">بۆ</label>
          <input
            type="date"
            value={dateTo}
            onChange={e => setDateTo(e.target.value)}
            className="w-full bg-white/5 border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-amber-500/50 transition-colors [color-scheme:dark]"
          />
        </div>
        <button
          onClick={load}
          disabled={loading}
          className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-sm font-semibold transition-all active:scale-95 disabled:opacity-50"
        >
          {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
          گەڕان
        </button>
      </motion.div>

      {/* Count */}
      <motion.p
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.38, ease: 'circOut', delay: 0.07 }}
        className="text-xs text-white/30"
      >
        {invoices.length} پسووڵە دۆزرایەوە
      </motion.p>

      {/* List — AnimatePresence ensures each state (loading/empty/data) gets its own entrance */}
      <AnimatePresence mode="wait">
        {loading ? (
          <motion.div
            key="skeleton"
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.3, ease: 'circOut' }}
            className="space-y-2"
          >
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="h-[72px] rounded-2xl bg-white/5 border border-white/8 animate-pulse" />
            ))}
          </motion.div>
        ) : invoices.length === 0 ? (
          <motion.div
            key="empty"
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.3, ease: 'circOut' }}
            className="text-center py-20 text-white/30"
          >
            <FileText className="w-10 h-10 mx-auto mb-3 opacity-30" />
            <p className="text-sm">هیچ پسووڵەیەک نەدۆزرایەوە</p>
          </motion.div>
        ) : (
          <motion.div key="list" variants={CONTAINER} initial="hidden" animate="show" className="space-y-2">
            {invoices.map(inv => {
              const date = new Date(inv.created_at)
              const isOpen = expanded === inv.id
              const flagged = (inv.print_count ?? 0) > 1
              return (
                <motion.div
                  variants={ITEM}
                  key={inv.id}
                  className={cn(
                    'rounded-2xl border overflow-hidden',
                    flagged ? 'bg-rose-500/10 border-rose-500/40' : 'bg-white/4 border-white/8',
                  )}
                >
                  {/* Row — single layout that works at all sizes */}
                  <div
                    className="w-full px-4 py-3 cursor-pointer hover:bg-white/3 transition-colors"
                    onClick={() => setExpanded(isOpen ? null : inv.id)}
                  >
                    {/* Row */}
                    <div className="flex items-center gap-3 overflow-hidden">
                      {/* Invoice — always */}
                      <div className="w-[100px] shrink-0">
                        <p className="text-[10px] text-white/40">پسووڵە</p>
                        <p className="text-sm font-bold text-amber-400 truncate">{inv.invoice_num}</p>
                      </div>
                      {/* Order — sm+ */}
                      <div className="w-[88px] shrink-0 hidden sm:block">
                        <p className="text-[10px] text-white/40">فەرمان</p>
                        <p className="text-sm font-semibold text-white truncate">{inv.order_num || '—'}</p>
                      </div>
                      {/* Table — sm+ */}
                      <div className="w-[80px] shrink-0 hidden sm:block">
                        <p className="text-[10px] text-white/40">مێز</p>
                        <p className="text-sm font-semibold text-white truncate">{inv.table_num || '—'}</p>
                      </div>
                      {/* Payment — md+ */}
                      <div className="w-[90px] shrink-0 hidden md:block">
                        <p className="text-[10px] text-white/40">پارەدان</p>
                        <p className="text-sm font-semibold text-white truncate">{inv.payment_method || '—'}</p>
                      </div>
                      {/* Cashier — fills remaining space on lg+; the flagged badge lives in its slack space */}
                      <div className="flex-1 min-w-0 hidden lg:block">
                        <p className="text-[10px] text-white/40">کاشێر</p>
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-sm font-semibold text-white truncate">{inv.cashier || '—'}</p>
                          {flagged && (
                            <PrintFlagBadge
                              count={inv.print_count ?? 0}
                              onClick={e => {
                                e.stopPropagation()
                                setLogInvoice(inv)
                              }}
                            />
                          )}
                        </div>
                      </div>
                      {/* Date — lg+ */}
                      <div className="w-[110px] shrink-0 hidden lg:block">
                        <p className="text-[10px] text-white/40">بەروار</p>
                        <p className="text-[11px] text-white/60">{date.toLocaleDateString()}</p>
                        <p className="text-[11px] text-white/40">
                          {date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </p>
                      </div>
                      {/* Spacer when cashier col hidden */}
                      <div className="flex-1 lg:hidden" />
                      {/* Total — always */}
                      <div className="w-[100px] shrink-0 text-right">
                        <p className="text-[10px] text-white/40">کۆی گشتی</p>
                        <p className="text-sm font-bold text-white tabular-nums">{formatPrice(Number(inv.total))}</p>
                      </div>
                      {/* Reprint — straight to the Receipt / Cashier printer */}
                      <button
                        onClick={e => {
                          e.stopPropagation()
                          reprint(inv)
                        }}
                        disabled={printingId === inv.id}
                        title="چاپکردنی پسووڵە"
                        className="shrink-0 flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-500/70 hover:bg-emerald-500 text-white text-[11px] font-semibold active:scale-95 transition-all disabled:opacity-50"
                      >
                        {printingId === inv.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Printer className="w-3.5 h-3.5" />
                        )}
                        <span className="hidden sm:inline ml-0.5">چاپ</span>
                      </button>
                      {/* View */}
                      <button
                        onClick={e => {
                          e.stopPropagation()
                          setViewInvoice(inv)
                        }}
                        className="shrink-0 flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-500/70 hover:bg-amber-500 text-white text-[11px] font-semibold active:scale-95 transition-all"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline ml-0.5">بینین</span>
                      </button>
                      {/* Chevron */}
                      <div className="shrink-0 text-white/30">
                        {isOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                      </div>
                    </div>
                    {/* Mobile sub-line — also carries the flagged badge, since the cashier column (where it normally sits) is lg+ only */}
                    <div className="flex items-center gap-3 mt-1 lg:hidden text-[10px] text-white/40">
                      {inv.table_num && (
                        <span className="sm:hidden">
                          مێز: <span className="text-white/60">{inv.table_num}</span>
                        </span>
                      )}
                      {inv.payment_method && <span className="sm:hidden">{inv.payment_method}</span>}
                      {flagged && (
                        <PrintFlagBadge
                          count={inv.print_count ?? 0}
                          onClick={e => {
                            e.stopPropagation()
                            setLogInvoice(inv)
                          }}
                        />
                      )}
                      <span className="ml-auto text-white/30 sm:hidden">
                        {date.toLocaleDateString()}{' '}
                        {date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    </div>
                  </div>

                  {/* Expanded detail */}
                  {isOpen && (
                    <div className="px-4 pb-4 border-t border-white/8">
                      <table className="w-full text-sm mt-3">
                        <thead>
                          <tr className="text-white/40 text-xs border-b border-white/8">
                            <th className="text-left pb-2 font-semibold">کاڵا</th>
                            <th className="text-center pb-2 font-semibold w-12">بڕ</th>
                            <th className="text-right pb-2 font-semibold">نرخ</th>
                          </tr>
                        </thead>
                        <tbody>
                          {(inv.items ?? []).map((item, i) => (
                            <tr key={i} className="border-b border-white/5">
                              <td className="py-1.5 text-white/80">{item.name}</td>
                              <td className="py-1.5 text-center text-white/60">{item.qty}</td>
                              <td className="py-1.5 text-right text-white/80 tabular-nums">
                                {formatPrice(item.price * item.qty)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      <div className="mt-3 pt-3 border-t border-white/8 space-y-1.5 text-sm">
                        <div className="flex justify-between text-white/60">
                          <span>کۆی بەشەکان</span>
                          <span className="tabular-nums">{formatPrice(Number(inv.subtotal))}</span>
                        </div>
                        {Number(inv.discount) > 0 && (
                          <div className="flex justify-between text-rose-400">
                            <span>داشکاندن</span>
                            <span className="tabular-nums">-{formatPrice(Number(inv.discount))}</span>
                          </div>
                        )}
                        <div className="flex justify-between font-bold text-white">
                          <span>کۆی گشتی</span>
                          <span className="tabular-nums">{formatPrice(Number(inv.total))}</span>
                        </div>
                        {Number(inv.amount_paid) > 0 && Number(inv.amount_paid) > Number(inv.total) && (
                          <>
                            <div className="flex justify-between text-white/60">
                              <span>دراوە</span>
                              <span className="tabular-nums">{formatPrice(Number(inv.amount_paid))}</span>
                            </div>
                            <div className="flex justify-between text-white/60">
                              <span>گەڕاوە</span>
                              <span className="tabular-nums">{formatPrice(Number(inv.change_amount))}</span>
                            </div>
                          </>
                        )}
                      </div>
                    </div>
                  )}
                </motion.div>
              )
            })}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Invoice view modal */}
      {viewInvoice && (
        <InvoiceViewModal
          invoice={viewInvoice}
          restaurantId={restaurantId}
          printCount={viewInvoice.print_count ?? 0}
          printTimes={viewInvoice.print_times ?? []}
          onClose={() => setViewInvoice(null)}
        />
      )}

      {/* Print log popup — who printed this order's receipt, and when, before it was paid */}
      <AnimatePresence>
        {logInvoice && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[80] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
            onClick={() => setLogInvoice(null)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96 }}
              transition={{ duration: 0.2, ease: 'circOut' }}
              className="w-full max-w-sm rounded-2xl bg-[#0c1322] border border-rose-500/30 p-5"
              onClick={e => e.stopPropagation()}
            >
              <div className="flex items-start justify-between mb-1">
                <div className="flex items-center gap-2 text-rose-400 font-extrabold text-sm">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  چاپکراوە {logInvoice.print_count}× پێش پارەدان
                </div>
                <button
                  onClick={() => setLogInvoice(null)}
                  className="shrink-0 text-white/40 hover:text-white transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="text-xs text-white/40 mb-4">
                پسووڵە <span className="text-amber-400 font-semibold">{logInvoice.invoice_num}</span>
                {logInvoice.order_num && (
                  <>
                    {' '}
                    · فەرمان <span className="text-white/60 font-semibold">{logInvoice.order_num}</span>
                  </>
                )}
              </p>
              <ul className="space-y-1.5">
                {(logInvoice.print_times ?? []).map((e, i) => (
                  <li
                    key={i}
                    className="flex items-center justify-between gap-3 px-3 py-2 rounded-xl bg-white/5 border border-white/8"
                  >
                    <span className="flex items-center gap-2 text-sm font-bold text-white truncate">
                      <span className="shrink-0 w-5 h-5 rounded-full bg-rose-500/20 text-rose-300 text-[11px] font-extrabold flex items-center justify-center">
                        {i + 1}
                      </span>
                      {e.by}
                    </span>
                    <span className="shrink-0 text-[11px] text-white/50 tabular-nums">
                      {new Date(e.at).toLocaleString()}
                    </span>
                  </li>
                ))}
              </ul>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

// ── Invoice Number Tab ─────────────────────────────────────────
type InvResetPeriod = 'never' | 'daily' | 'monthly' | 'yearly'
interface InvSettings {
  prefix: string
  start_num: number
  current_num: number
  reset_period: InvResetPeriod
}
const INV_DEFAULTS: InvSettings = { prefix: 'INV-', start_num: 1001, current_num: 1001, reset_period: 'never' }

function InvoiceNumberTab({ restaurantId }: { restaurantId: string }) {
  const supabase = createClient()
  const [settings, setSettings] = useState<InvSettings>(INV_DEFAULTS)
  const [, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    const { data, error: err } = await supabase
      .from('invoice_number_settings')
      .select('*')
      .eq('restaurant_id', restaurantId)
      .maybeSingle()
    if (err) {
      setError(err.message)
      setLoading(false)
      return
    }
    if (data)
      setSettings({
        prefix: data.prefix,
        start_num: data.start_num,
        current_num: data.current_num,
        reset_period: data.reset_period,
      })
    setLoading(false)
  }, [restaurantId]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    load()
  }, [load])

  const handleSave = async () => {
    setSaving(true)
    setError(null)
    const { error: err } = await supabase
      .from('invoice_number_settings')
      .upsert(
        { restaurant_id: restaurantId, ...settings, updated_at: new Date().toISOString() },
        { onConflict: 'restaurant_id' },
      )
    if (err) setError(err.message)
    else {
      setSaved(true)
      setTimeout(() => setSaved(false), 2500)
    }
    setSaving(false)
  }

  const preview = `${settings.prefix}${settings.start_num}`

  return (
    <motion.div variants={PAGE} initial="hidden" animate="show" className="max-w-lg space-y-5">
      {/* Preview */}
      <div className="p-5 bg-gradient-to-br from-amber-500/10 to-orange-500/5 border border-amber-500/20 rounded-2xl text-center">
        <p className="text-xs text-white/40 mb-2 uppercase tracking-wider">پێشبینین</p>
        <p className="text-4xl font-bold text-white font-mono tracking-wide">{preview}</p>
        <p className="text-xs text-white/25 mt-2">بەم شێوەیە ژمارەی پسووڵەکان دەردەکەون</p>
      </div>

      {/* Fields */}
      <div className="space-y-5 bg-white/5 border border-white/10 rounded-2xl p-5">
        <div>
          <label className="block text-xs text-white/50 mb-1.5 font-medium">پێشگر</label>
          <input
            value={settings.prefix}
            onChange={e => setSettings(s => ({ ...s, prefix: e.target.value }))}
            placeholder="INV-"
            className="w-full bg-white/5 border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-white/25 focus:outline-none focus:border-amber-500/50 transition-colors font-mono"
          />
          <p className="text-xs text-white/25 mt-1">بۆ نموونە INV-, #, REC-</p>
        </div>
        <div>
          <label className="block text-xs text-white/50 mb-1.5 font-medium">ژمارەی دەستپێک</label>
          <input
            type="number"
            min="1"
            value={settings.start_num}
            onChange={e => setSettings(s => ({ ...s, start_num: parseInt(e.target.value) || 1 }))}
            className="w-full bg-white/5 border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-amber-500/50 transition-colors font-mono"
          />
        </div>
        <div>
          <label className="block text-xs text-white/50 mb-1.5 font-medium">ژمارەی ئێستا</label>
          <div className="px-3.5 py-2.5 bg-white/3 border border-white/8 rounded-xl text-sm text-white/40 font-mono">
            {settings.prefix}
            {settings.current_num} <span className="text-xs text-white/20">(تەنها خوێندنەوە)</span>
          </div>
        </div>
        <div>
          <label className="block text-xs text-white/50 mb-2 font-medium">ماوەی ڕێسێت</label>
          <div className="grid grid-cols-4 gap-2">
            {(
              [
                ['never', 'هەرگیز'],
                ['daily', 'ڕۆژانە'],
                ['monthly', 'مانگانە'],
                ['yearly', 'ساڵانە'],
              ] as [InvResetPeriod, string][]
            ).map(([r, lbl]) => (
              <button
                key={r}
                onClick={() => setSettings(s => ({ ...s, reset_period: r }))}
                className={cn(
                  'py-2 rounded-xl text-xs font-medium transition-all active:scale-95',
                  settings.reset_period === r
                    ? 'bg-amber-500/20 text-amber-400 border border-amber-500/30'
                    : 'bg-white/5 text-white/40 border border-white/8 hover:bg-white/8',
                )}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>
      </div>

      {error && (
        <div className="flex items-start gap-2 p-3 rounded-xl bg-rose-500/10 border border-rose-500/20">
          <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
          <p className="text-xs text-rose-400">{error}</p>
        </div>
      )}

      <button
        onClick={handleSave}
        disabled={saving}
        className={cn(
          'w-full h-12 rounded-2xl text-sm font-semibold flex items-center justify-center gap-2 transition-all active:scale-95',
          saved
            ? 'bg-emerald-500/20 border border-emerald-500/30 text-emerald-400'
            : 'bg-amber-500 hover:bg-amber-600 text-white shadow-lg shadow-amber-500/20',
        )}
      >
        {saving ? (
          <>
            <Loader2 className="w-4 h-4 animate-spin" /> پاشەکەوت دەکرێت…
          </>
        ) : saved ? (
          <>
            <CheckCircle2 className="w-4 h-4" /> پاشەکەوت کرا!
          </>
        ) : (
          <>
            <Save className="w-4 h-4" /> پاشەکەوتکردنی ڕێکخستنی ژمارەی پسووڵە
          </>
        )}
      </button>
    </motion.div>
  )
}

// ── Order Number Tab ───────────────────────────────────────────
type OrdResetPeriod = 'never' | 'daily' | 'shift'
interface OrdSettings {
  prefix: string
  start_num: number
  current_num: number
  reset_period: OrdResetPeriod
  show_receipt: boolean
  show_kds: boolean
}
const ORD_DEFAULTS: OrdSettings = {
  prefix: 'ORD-',
  start_num: 1,
  current_num: 1,
  reset_period: 'daily',
  show_receipt: true,
  show_kds: true,
}

function OrderNumberTab({ restaurantId }: { restaurantId: string }) {
  const supabase = createClient()
  const [settings, setSettings] = useState<OrdSettings>(ORD_DEFAULTS)
  const [, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    const { data, error: err } = await supabase
      .from('order_number_settings')
      .select('*')
      .eq('restaurant_id', restaurantId)
      .maybeSingle()
    if (err) {
      setError(err.message)
      setLoading(false)
      return
    }
    if (data)
      setSettings({
        prefix: data.prefix,
        start_num: data.start_num,
        current_num: data.current_num,
        reset_period: data.reset_period,
        show_receipt: data.show_receipt,
        show_kds: data.show_kds,
      })
    setLoading(false)
  }, [restaurantId]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    load()
  }, [load])

  const handleSave = async () => {
    setSaving(true)
    setError(null)
    const { error: err } = await supabase
      .from('order_number_settings')
      .upsert(
        { restaurant_id: restaurantId, ...settings, updated_at: new Date().toISOString() },
        { onConflict: 'restaurant_id' },
      )
    if (err) setError(err.message)
    else {
      setSaved(true)
      setTimeout(() => setSaved(false), 2500)
    }
    setSaving(false)
  }

  const preview = `${settings.prefix}${String(settings.start_num).padStart(3, '0')}`

  return (
    <motion.div variants={PAGE} initial="hidden" animate="show" className="max-w-lg space-y-5">
      {/* Preview */}
      <div className="p-5 bg-gradient-to-br from-indigo-500/10 to-violet-500/5 border border-indigo-500/20 rounded-2xl text-center">
        <p className="text-xs text-white/40 mb-2 uppercase tracking-wider">پێشبینین</p>
        <p className="text-4xl font-bold text-white font-mono tracking-wide">{preview}</p>
        <p className="text-xs text-white/25 mt-2">فەرمانی داهاتوو ئەم ژمارەیەی دەدرێتێ</p>
      </div>

      {/* Fields */}
      <div className="space-y-5 bg-white/5 border border-white/10 rounded-2xl p-5">
        <div>
          <label className="block text-xs text-white/50 mb-1.5 font-medium">پێشگر</label>
          <input
            value={settings.prefix}
            onChange={e => setSettings(s => ({ ...s, prefix: e.target.value }))}
            placeholder="ORD-"
            className="w-full bg-white/5 border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-white/25 focus:outline-none focus:border-amber-500/50 transition-colors font-mono"
          />
        </div>
        <div>
          <label className="block text-xs text-white/50 mb-1.5 font-medium">ژمارەی دەستپێک</label>
          <input
            type="number"
            min="1"
            value={settings.start_num}
            onChange={e => setSettings(s => ({ ...s, start_num: parseInt(e.target.value) || 1 }))}
            className="w-full bg-white/5 border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-amber-500/50 transition-colors font-mono"
          />
        </div>
        <div>
          <label className="block text-xs text-white/50 mb-1.5 font-medium">ژمارەی ئێستا</label>
          <div className="px-3.5 py-2.5 bg-white/3 border border-white/8 rounded-xl text-sm text-white/40 font-mono">
            {settings.prefix}
            {String(settings.current_num).padStart(3, '0')}{' '}
            <span className="text-xs text-white/20">(تەنها خوێندنەوە)</span>
          </div>
        </div>
        <div>
          <label className="block text-xs text-white/50 mb-2 font-medium">ماوەی ڕێسێت</label>
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                ['never', 'هەرگیز'],
                ['daily', 'ڕۆژانە'],
                ['shift', 'شیفت'],
              ] as [OrdResetPeriod, string][]
            ).map(([r, lbl]) => (
              <button
                key={r}
                onClick={() => setSettings(s => ({ ...s, reset_period: r }))}
                className={cn(
                  'py-2 rounded-xl text-xs font-medium transition-all active:scale-95',
                  settings.reset_period === r
                    ? 'bg-amber-500/20 text-amber-400 border border-amber-500/30'
                    : 'bg-white/5 text-white/40 border border-white/8 hover:bg-white/8',
                )}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>
        {[
          { k: 'show_receipt' as const, label: 'پیشاندان لەسەر پسووڵە' },
          { k: 'show_kds' as const, label: 'پیشاندان لەسەر شاشەی چێشتخانە (KDS)' },
        ].map(({ k, label }) => (
          <div key={k} className="flex items-center justify-between p-3 bg-white/3 rounded-xl">
            <span className="text-sm text-white/70">{label}</span>
            <button onClick={() => setSettings(s => ({ ...s, [k]: !s[k] }))} className="active:scale-95">
              {settings[k] ? (
                <ToggleRight className="w-6 h-6 text-amber-400" />
              ) : (
                <ToggleLeft className="w-6 h-6 text-white/25" />
              )}
            </button>
          </div>
        ))}
      </div>

      {error && (
        <div className="flex items-start gap-2 p-3 rounded-xl bg-rose-500/10 border border-rose-500/20">
          <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
          <p className="text-xs text-rose-400">{error}</p>
        </div>
      )}

      <button
        onClick={handleSave}
        disabled={saving}
        className={cn(
          'w-full h-12 rounded-2xl text-sm font-semibold flex items-center justify-center gap-2 transition-all active:scale-95',
          saved
            ? 'bg-emerald-500/20 border border-emerald-500/30 text-emerald-400'
            : 'bg-amber-500 hover:bg-amber-600 text-white shadow-lg shadow-amber-500/20',
        )}
      >
        {saving ? (
          <>
            <Loader2 className="w-4 h-4 animate-spin" /> پاشەکەوت دەکرێت…
          </>
        ) : saved ? (
          <>
            <CheckCircle2 className="w-4 h-4" /> پاشەکەوت کرا!
          </>
        ) : (
          <>
            <Save className="w-4 h-4" /> پاشەکەوتکردنی ڕێکخستنی ژمارەی فەرمان
          </>
        )}
      </button>
    </motion.div>
  )
}

// ── Recover Table tab ─────────────────────────────────────────
interface RecoveryLog {
  id: string
  invoice_num: string
  order_num: string | null
  table_num: string
  recovered_by: string
  reason: string | null
  created_at: string
}

function RecoverTableTab({ restaurantId }: { restaurantId: string }) {
  const supabase = createClient()
  const [logs, setLogs] = useState<RecoveryLog[]>([])
  const [loading, setLoading] = useState(true)
  const [showModal, setShowModal] = useState(false)
  const [invInput, setInvInput] = useState('')
  const [reason, setReason] = useState('')
  const [recovering, setRecovering] = useState(false)
  const [recoverError, setRecoverError] = useState<string | null>(null)
  const [recoverSuccess, setRecoverSuccess] = useState<string | null>(null)

  const loadLogs = useCallback(async () => {
    setLoading(true)
    const { data } = await supabase
      .from('table_recoveries')
      .select('*')
      .eq('restaurant_id', restaurantId)
      .order('created_at', { ascending: false })
    setLogs((data ?? []) as RecoveryLog[])
    setLoading(false)
  }, [restaurantId]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    loadLogs()
  }, [loadLogs])

  const handleRecover = async () => {
    const inv = invInput.trim()
    if (!inv) return
    setRecovering(true)
    setRecoverError(null)
    setRecoverSuccess(null)

    // 1. Find invoice
    const { data: invoice, error: e1 } = await supabase
      .from('invoices')
      .select('*')
      .eq('restaurant_id', restaurantId)
      .eq('invoice_num', inv)
      .maybeSingle()
    if (e1 || !invoice) {
      setRecoverError('پسووڵە نەدۆزرایەوە. ژمارەی پسووڵە بپشکنە و دووبارە هەوڵ بدە.')
      setRecovering(false)
      return
    }

    // 2. Find the order — try by order_num first, fallback to table_number
    let order: { id: string; order_num: string | null; status: string } | null = null
    if (invoice.order_num) {
      const { data } = await supabase
        .from('orders')
        .select('id, order_num, status')
        .eq('restaurant_id', restaurantId)
        .eq('order_num', invoice.order_num)
        .neq('status', 'active')
        .limit(1)
        .maybeSingle()
      order = data ?? null
    }
    if (!order) {
      const { data } = await supabase
        .from('orders')
        .select('id, order_num, status')
        .eq('restaurant_id', restaurantId)
        .eq('table_number', invoice.table_num)
        .neq('status', 'active')
        .order('updated_at', { ascending: false })
        .limit(1)
        .maybeSingle()
      order = data ?? null
    }
    if (!order) {
      setRecoverError('فەرمان نەدۆزرایەوە یان پێشتر چالاکە. ژمارەی پسووڵە بپشکنە.')
      setRecovering(false)
      return
    }

    // 3. Reopen order
    const { error: e3 } = await supabase
      .from('orders')
      .update({ status: 'active', updated_at: new Date().toISOString() })
      .eq('id', order.id)
    if (e3) {
      setRecoverError(`کردنەوەی فەرمان سەرکەوتوو نەبوو: ${e3.message}`)
      setRecovering(false)
      return
    }

    // 4. Reopen voided items → set back to 'sent'
    await supabase.from('order_items').update({ status: 'sent' }).eq('order_id', order.id).eq('status', 'void')

    // 5. Get current user name
    const {
      data: { user },
    } = await supabase.auth.getUser()
    const recoveredBy = user?.user_metadata?.full_name ?? user?.email ?? 'Staff'

    // 6. Log the recovery
    await supabase.from('table_recoveries').insert({
      restaurant_id: restaurantId,
      invoice_num: inv,
      order_num: invoice.order_num ?? order.order_num ?? null,
      table_num: invoice.table_num,
      recovered_by: recoveredBy,
      reason: reason.trim() || null,
    })

    setRecoverSuccess(`مێز ${invoice.table_num} بە سەرکەوتوویی گەڕێندرایەوە!`)
    setInvInput('')
    setReason('')
    setShowModal(false)
    loadLogs()
    setRecovering(false)
  }

  return (
    <motion.div variants={CONTAINER} initial="hidden" animate="show" className="max-w-2xl space-y-4">
      {/* Header + button */}
      <motion.div variants={ITEM} className="flex items-center justify-between">
        <div>
          <h2 className="text-base font-semibold text-white">گەڕاندنەوەی مێز</h2>
          <p className="text-xs text-white/40 mt-0.5">مێزێک کە بە هەڵە داخراوە بیکەرەوە</p>
        </div>
        <button
          onClick={() => {
            setShowModal(true)
            setRecoverError(null)
            setRecoverSuccess(null)
          }}
          className="flex items-center gap-2 px-4 py-2 bg-amber-500 hover:bg-amber-600 text-white text-sm font-medium rounded-xl active:scale-95 transition-all"
        >
          <RotateCcw className="w-4 h-4" /> گەڕاندنەوەی مێز
        </button>
      </motion.div>

      {recoverSuccess && (
        <motion.div
          variants={ITEM}
          className="flex items-center gap-2 px-4 py-3 rounded-xl bg-emerald-500/10 border border-emerald-500/20"
        >
          <Check className="w-4 h-4 text-emerald-400 shrink-0" />
          <p className="text-sm text-emerald-400">{recoverSuccess}</p>
        </motion.div>
      )}

      {/* Recovery log list */}
      {loading ? (
        <motion.div variants={ITEM} className="space-y-2">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-[64px] rounded-2xl bg-white/5 border border-white/8 animate-pulse" />
          ))}
        </motion.div>
      ) : logs.length === 0 ? (
        <motion.div variants={ITEM} className="text-center py-14 text-white/25 text-sm">
          هێشتا هیچ گەڕاندنەوەیەک نییە
        </motion.div>
      ) : (
        <motion.div variants={CONTAINER} initial="hidden" animate="show" className="space-y-2">
          {logs.map(log => (
            <motion.div
              variants={ITEM}
              key={log.id}
              className="flex items-start gap-4 p-4 bg-white/4 border border-white/8 rounded-2xl"
            >
              <div className="w-9 h-9 rounded-xl bg-amber-500/15 flex items-center justify-center shrink-0">
                <RotateCcw className="w-4 h-4 text-amber-400" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-bold text-amber-400">{log.invoice_num}</span>
                  {log.order_num && <span className="text-xs text-white/40">{log.order_num}</span>}
                  <span className="text-xs px-2 py-0.5 rounded-full bg-white/8 text-white/50">مێز {log.table_num}</span>
                </div>
                {log.reason && <p className="text-xs text-white/50 mt-1 italic">"{log.reason}"</p>}
                <div className="flex items-center gap-3 mt-1.5 text-[11px] text-white/30">
                  <span className="flex items-center gap-1">
                    <User className="w-3 h-3" />
                    {log.recovered_by}
                  </span>
                  <span className="flex items-center gap-1">
                    <Clock className="w-3 h-3" />
                    {new Date(log.created_at).toLocaleString('en-GB', {
                      day: '2-digit',
                      month: 'short',
                      year: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                      hour12: false,
                    })}
                  </span>
                </div>
              </div>
            </motion.div>
          ))}
        </motion.div>
      )}

      {/* Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
          <div className="w-full max-w-sm bg-[#0d1220] border border-white/15 rounded-2xl p-6 shadow-2xl">
            <div className="flex items-center justify-between mb-5">
              <h3 className="text-base font-bold text-white">گەڕاندنەوەی مێز</h3>
              <button
                onClick={() => setShowModal(false)}
                className="w-8 h-8 rounded-xl bg-white/5 hover:bg-white/10 flex items-center justify-center text-white/50 hover:text-white transition-all"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-4">
              <div>
                <label className="block text-xs text-white/50 mb-1.5 font-medium">ژمارەی پسووڵە *</label>
                <input
                  value={invInput}
                  onChange={e => setInvInput(e.target.value)}
                  placeholder="بۆ نموونە INV-1039"
                  className="w-full bg-white/5 border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-white/25 focus:outline-none focus:border-amber-500/50 transition-colors"
                />
              </div>
              <div>
                <label className="block text-xs text-white/50 mb-1.5 font-medium">هۆکار</label>
                <textarea
                  value={reason}
                  onChange={e => setReason(e.target.value)}
                  placeholder="بۆچی ئەم مێزە دەگەڕێندرێتەوە؟"
                  rows={3}
                  className="w-full bg-white/5 border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-white/25 focus:outline-none focus:border-amber-500/50 transition-colors resize-none"
                />
              </div>

              {recoverError && (
                <div className="flex items-start gap-2 px-3 py-2.5 rounded-xl bg-rose-500/10 border border-rose-500/20">
                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                  <p className="text-xs text-rose-400">{recoverError}</p>
                </div>
              )}
            </div>

            <div className="flex gap-3 mt-5">
              <button
                onClick={() => setShowModal(false)}
                className="flex-1 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 text-white/60 text-sm font-medium transition-all active:scale-95"
              >
                پاشگەزبوونەوە
              </button>
              <button
                onClick={handleRecover}
                disabled={!invInput.trim() || recovering}
                className="flex-1 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 disabled:opacity-40 text-white text-sm font-bold transition-all active:scale-95 flex items-center justify-center gap-2"
              >
                {recovering ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    دەگەڕێندرێتەوە…
                  </>
                ) : (
                  <>
                    <RotateCcw className="w-4 h-4" />
                    گەڕاندنەوە
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </motion.div>
  )
}

// ── Main Page ──────────────────────────────────────────────────
export default function ReceiptSettingsPage() {
  const supabase = createClient()
  const { t } = useLanguage()
  const router = useRouter()
  const fileRef = useRef<HTMLInputElement>(null)
  const qrFileRef = useRef<HTMLInputElement>(null)

  const [tab, setTab] = useState<'invoices' | 'settings' | 'invoice-num' | 'order-num' | 'recover'>('invoices')

  useEffect(() => {
    const p = new URLSearchParams(window.location.search).get('tab') as typeof tab | null
    if (p && ['invoices', 'settings', 'invoice-num', 'order-num', 'recover'].includes(p)) setTab(p)
  }, [])

  const switchTab = (key: typeof tab) => {
    setTab(key)
    const url = new URL(window.location.href)
    if (key === 'invoices') url.searchParams.delete('tab')
    else url.searchParams.set('tab', key)
    router.replace(url.pathname + url.search)
  }
  const [restaurantId, setRestaurantId] = useState<string | null>(null)
  const [restaurantName, setRestaurantName] = useState('')
  const [form, setForm] = useState<RS>(DEFAULTS)
  const [, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [uploadingQr, setUploadingQr] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [uploadError, setUploadError] = useState<string | null>(null)
  const [uploadQrError, setUploadQrError] = useState<string | null>(null)

  const set = (key: keyof RS, val: unknown) => setForm(prev => ({ ...prev, [key]: val }))

  const load = useCallback(async () => {
    setLoading(true)
    const { data: rest } = await supabase
      .from('restaurants')
      .select('id, name')
      .eq('id', typeof window !== 'undefined' ? (localStorage.getItem('restaurant_id') ?? '') : '')
      .maybeSingle()
    if (!rest) {
      setLoading(false)
      return
    }
    setRestaurantId(rest.id)
    setRestaurantName(rest.name)

    const { data } = await supabase.from('receipt_settings').select('*').eq('restaurant_id', rest.id).maybeSingle()

    if (data) {
      setForm({
        id: data.id,
        shop_name: data.shop_name ?? '',
        logo_url: data.logo_url ?? '',
        phone: data.phone ?? '',
        address: data.address ?? '',
        thank_you_msg: data.thank_you_msg ?? DEFAULTS.thank_you_msg,
        currency_symbol: data.currency_symbol ?? '$',
        show_qr: data.show_qr ?? true,
        qr_url: data.qr_url ?? '',
        show_logo: data.show_logo ?? true,
        show_address: data.show_address ?? true,
        show_phone: data.show_phone ?? true,
        language: data.language ?? 'ku',
        show_warning: data.show_warning ?? false,
        warning_msg: data.warning_msg ?? DEFAULTS.warning_msg,
      })
    }
    setLoading(false)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    load()
  }, [load])

  const uploadImage = async (file: File, type: 'logo' | 'qr'): Promise<string> => {
    const fd = new FormData()
    fd.append('file', file)
    fd.append('restaurantId', restaurantId!)
    fd.append('type', type)
    const res = await fetch('/api/upload/receipt-image', { method: 'POST', body: fd })
    const json = (await res.json()) as { ok: boolean; url?: string; error?: string }
    if (!json.ok) throw new Error(json.error ?? 'Upload failed')
    return json.url!
  }

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file || !restaurantId) return
    setUploadError(null)
    set('logo_url', URL.createObjectURL(file))
    setUploading(true)
    try {
      const url = await uploadImage(file, 'logo')
      set('logo_url', url)
    } catch (err: unknown) {
      setUploadError(err instanceof Error ? err.message : 'Upload failed')
    }
    setUploading(false)
  }

  const handleQrUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file || !restaurantId) return
    setUploadQrError(null)
    set('qr_url', URL.createObjectURL(file))
    setUploadingQr(true)
    try {
      const url = await uploadImage(file, 'qr')
      set('qr_url', url)
    } catch (err: unknown) {
      setUploadQrError(err instanceof Error ? err.message : 'Upload failed')
    }
    setUploadingQr(false)
  }

  const handleSave = async () => {
    if (!restaurantId) return
    setSaving(true)
    setError(null)

    const payload = {
      restaurant_id: restaurantId,
      shop_name: form.shop_name || null,
      logo_url: form.logo_url && !form.logo_url.startsWith('blob:') ? form.logo_url : null,
      phone: form.phone || null,
      address: form.address || null,
      thank_you_msg: form.thank_you_msg || null,
      currency_symbol: form.currency_symbol || '$',
      show_qr: form.show_qr,
      qr_url: form.qr_url && !form.qr_url.startsWith('blob:') ? form.qr_url : null,
      show_logo: form.show_logo,
      show_address: form.show_address,
      show_phone: form.show_phone,
      language: form.language || 'ku',
      show_warning: form.show_warning,
      warning_msg: form.warning_msg || null,
      updated_at: new Date().toISOString(),
    }

    const { error: err } = form.id
      ? await supabase.from('receipt_settings').update(payload).eq('id', form.id)
      : await supabase.from('receipt_settings').insert(payload)

    if (err) {
      setError(err.message)
      setSaving(false)
      return
    }

    logAudit(restaurantId, 'update_settings', { entity: 'receipt_settings', shop_name: form.shop_name })
    setSaved(true)
    setTimeout(() => setSaved(false), 2500)
    setSaving(false)
    load()
  }

  return (
    <motion.div variants={PAGE} initial="hidden" animate="show">
      {/* ── Tab bar ── */}
      <motion.div
        className="flex flex-wrap gap-2 mb-6"
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.45, ease: 'circOut', delay: 0.06 }}
      >
        {(
          [
            {
              key: 'invoices',
              icon: <FileText className="w-4 h-4" />,
              label: t.rec_recent,
              base: 'bg-amber-500/70',
              active: 'bg-amber-500 shadow-lg shadow-amber-500/30',
            },
            {
              key: 'settings',
              icon: <Receipt className="w-4 h-4" />,
              label: t.rec_title,
              base: 'bg-blue-500/70',
              active: 'bg-blue-500 shadow-lg shadow-blue-500/30',
            },
            {
              key: 'invoice-num',
              icon: <FileText className="w-4 h-4" />,
              label: t.in_title,
              base: 'bg-violet-500/70',
              active: 'bg-violet-500 shadow-lg shadow-violet-500/30',
            },
            {
              key: 'order-num',
              icon: <Hash className="w-4 h-4" />,
              label: t.on_title,
              base: 'bg-emerald-500/70',
              active: 'bg-emerald-500 shadow-lg shadow-emerald-500/30',
            },
            {
              key: 'recover',
              icon: <RotateCcw className="w-4 h-4" />,
              label: 'گەڕاندنەوەی مێز',
              base: 'bg-rose-500/70',
              active: 'bg-rose-500 shadow-lg shadow-rose-500/30',
            },
          ] as const
        ).map(({ key, icon, label, base, active }) => (
          <button
            key={key}
            onClick={() => switchTab(key)}
            className={cn(
              'flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold transition-all active:scale-95 text-white',
              tab === key ? active : base,
            )}
          >
            {icon}
            {label}
          </button>
        ))}
      </motion.div>

      {/* ── Tab content — AnimatePresence ensures re-animation on every tab switch ── */}
      <AnimatePresence mode="wait">
        <motion.div
          key={tab}
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -10, transition: { duration: 0.15 } }}
          transition={{ duration: 0.38, ease: 'circOut' }}
        >
          {/* ── Settings tab ── */}
          {tab === 'settings' && (
            <div className="flex gap-6 items-start">
              {/* Left: Settings Form */}
              <div className="flex-1 min-w-0 space-y-5">
                {/* Branding */}
                <motion.section
                  className="rounded-2xl bg-white/4 border border-white/8 p-4 space-y-4"
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.45, ease: 'circOut', delay: 0.12 }}
                >
                  <p className="text-xs font-bold text-white/40 uppercase tracking-widest">براند</p>

                  {/* Logo upload */}
                  <div>
                    <label className="block text-xs text-white/50 mb-2">{t.rec_logo}</label>
                    <div className="flex items-center gap-3">
                      <div className="w-16 h-16 rounded-xl bg-white/5 border border-white/10 overflow-hidden flex items-center justify-center shrink-0">
                        {form.logo_url ? (
                          <img src={form.logo_url} alt="logo" className="w-full h-full object-cover" />
                        ) : (
                          <ImageIcon className="w-6 h-6 text-white/20" />
                        )}
                      </div>
                      <div className="space-y-1.5">
                        <button
                          type="button"
                          onClick={() => fileRef.current?.click()}
                          disabled={uploading}
                          className="flex items-center gap-2 px-3 py-2 rounded-xl bg-white/8 border border-white/12 text-xs text-white/60 hover:bg-white/12 active:scale-95 transition-all disabled:opacity-50"
                        >
                          {uploading ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Upload className="w-3.5 h-3.5" />
                          )}
                          {uploading ? t.saving_ : t.rec_upload_logo}
                        </button>
                        {form.logo_url && (
                          <button
                            type="button"
                            onClick={() => set('logo_url', '')}
                            className="block text-[11px] text-rose-400/60 hover:text-rose-400 transition-colors"
                          >
                            لابردن
                          </button>
                        )}
                        {uploadError && <p className="text-[11px] text-rose-400">{uploadError}</p>}
                      </div>
                      <input
                        ref={fileRef}
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={handleLogoUpload}
                      />
                    </div>
                  </div>

                  <Field label={t.rec_shop_name}>
                    <input
                      value={form.shop_name}
                      onChange={e => set('shop_name', e.target.value)}
                      placeholder={restaurantName || 'ناوی چێشتخانە'}
                      className={INPUT}
                    />
                  </Field>

                  <Field label={t.rec_currency}>
                    <input
                      value={form.currency_symbol}
                      onChange={e => set('currency_symbol', e.target.value)}
                      placeholder="$"
                      className={cn(INPUT, 'max-w-[100px]')}
                    />
                  </Field>

                  <Field label="زمانی پسووڵە">
                    <div className="flex gap-2">
                      {(['ku', 'en'] as const).map(lang => (
                        <button
                          key={lang}
                          type="button"
                          onClick={() => set('language', lang)}
                          className={cn(
                            'flex-1 py-2.5 rounded-xl text-sm font-semibold transition-all border active:scale-95',
                            form.language === lang
                              ? 'bg-amber-500 border-amber-500 text-white shadow-lg shadow-amber-500/20'
                              : 'bg-white/5 border-white/10 text-white/60 hover:bg-white/10 hover:text-white/80',
                          )}
                        >
                          {lang === 'ku' ? 'کوردی' : 'English'}
                        </button>
                      ))}
                    </div>
                  </Field>
                </motion.section>

                {/* Contact */}
                <motion.section
                  className="rounded-2xl bg-white/4 border border-white/8 p-4 space-y-4"
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.45, ease: 'circOut', delay: 0.19 }}
                >
                  <p className="text-xs font-bold text-white/40 uppercase tracking-widest">زانیاری پەیوەندی</p>

                  <Field label={t.rec_phone}>
                    <input
                      value={form.phone}
                      onChange={e => set('phone', e.target.value)}
                      placeholder="+1 234 567 8900"
                      className={INPUT}
                    />
                  </Field>

                  <Field label={t.rec_address}>
                    <textarea
                      value={form.address}
                      onChange={e => set('address', e.target.value)}
                      placeholder="123 Main St, City"
                      rows={2}
                      className={cn(INPUT, 'resize-none')}
                    />
                  </Field>
                </motion.section>

                {/* Content */}
                <motion.section
                  className="rounded-2xl bg-white/4 border border-white/8 p-4 space-y-4"
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.45, ease: 'circOut', delay: 0.26 }}
                >
                  <p className="text-xs font-bold text-white/40 uppercase tracking-widest">ناوەڕۆکی پسووڵە</p>

                  <Field label={t.rec_thank_you}>
                    <input
                      value={form.thank_you_msg}
                      onChange={e => set('thank_you_msg', e.target.value)}
                      placeholder="سوپاس بۆ سەردانتان!"
                      className={INPUT}
                    />
                  </Field>

                  <div className="flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-white/3 border border-white/8">
                    <span className="text-xs text-white/35">تێبینی ژێرەوە</span>
                    <span className="text-xs text-white/25 italic">Powered by ClickGroup · 07701466787</span>
                  </div>
                </motion.section>

                {/* Warning notice — duplicate-receipt deterrent, printed on every receipt */}
                <motion.section
                  className="rounded-2xl bg-white/4 border border-white/8 p-4 space-y-4"
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.45, ease: 'circOut', delay: 0.3 }}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 text-white/40" />
                      <p className="text-xs font-bold text-white/40 uppercase tracking-widest">{t.rec_show_warning}</p>
                    </div>
                    <ToggleSwitch on={form.show_warning} onChange={v => set('show_warning', v)} />
                  </div>

                  {form.show_warning && (
                    <Field label={t.rec_warning_msg}>
                      <textarea
                        value={form.warning_msg}
                        onChange={e => set('warning_msg', e.target.value)}
                        placeholder={t.rec_warning_msg}
                        rows={2}
                        className={cn(INPUT, 'resize-none')}
                      />
                      <p className="text-[11px] text-white/30 mt-1.5">{t.rec_warning_hint}</p>
                    </Field>
                  )}
                </motion.section>

                {/* QR Code */}
                <motion.section
                  className="rounded-2xl bg-white/4 border border-white/8 p-4 space-y-4"
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.45, ease: 'circOut', delay: 0.33 }}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <QrCode className="w-4 h-4 text-white/40" />
                      <p className="text-xs font-bold text-white/40 uppercase tracking-widest">QR Code</p>
                    </div>
                    <ToggleSwitch on={form.show_qr} onChange={v => set('show_qr', v)} />
                  </div>

                  {form.show_qr && (
                    <div>
                      <label className="block text-xs text-white/50 mb-2">وێنەی کۆدی QR</label>
                      <div className="flex items-center gap-3">
                        <div className="w-16 h-16 rounded-xl bg-white/5 border border-white/10 overflow-hidden flex items-center justify-center shrink-0">
                          {form.qr_url ? (
                            <img src={form.qr_url} alt="QR" className="w-full h-full object-contain" />
                          ) : (
                            <QrCode className="w-7 h-7 text-white/20" />
                          )}
                        </div>
                        <div className="space-y-1.5">
                          <button
                            type="button"
                            onClick={() => qrFileRef.current?.click()}
                            disabled={uploadingQr}
                            className="flex items-center gap-2 px-3 py-2 rounded-xl bg-white/8 border border-white/12 text-xs text-white/60 hover:bg-white/12 active:scale-95 transition-all disabled:opacity-50"
                          >
                            {uploadingQr ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Upload className="w-3.5 h-3.5" />
                            )}
                            {uploadingQr ? 'بار دەکرێت…' : 'وێنەی QR بار بکە'}
                          </button>
                          {form.qr_url && (
                            <button
                              type="button"
                              onClick={() => set('qr_url', '')}
                              className="block text-[11px] text-rose-400/60 hover:text-rose-400 transition-colors"
                            >
                              Remove
                            </button>
                          )}
                          {uploadQrError && <p className="text-[11px] text-rose-400">{uploadQrError}</p>}
                        </div>
                        <input
                          ref={qrFileRef}
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={handleQrUpload}
                        />
                      </div>
                    </div>
                  )}
                </motion.section>

                {/* Display toggles */}
                <motion.section
                  className="rounded-2xl bg-white/4 border border-white/8 p-4 space-y-3"
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.45, ease: 'circOut', delay: 0.4 }}
                >
                  <p className="text-xs font-bold text-white/40 uppercase tracking-widest">پیشاندان / شاردنەوە</p>

                  {(
                    [
                      ['show_logo', t.rec_show_logo],
                      ['show_phone', t.rec_show_phone],
                      ['show_address', t.rec_show_address],
                    ] as [keyof RS, string][]
                  ).map(([key, label]) => (
                    <div key={key} className="flex items-center justify-between">
                      <span className="text-sm text-white/70">{label}</span>
                      <ToggleSwitch on={form[key] as boolean} onChange={v => set(key, v)} />
                    </div>
                  ))}
                </motion.section>

                {/* Error */}
                {error && (
                  <div className="flex items-start gap-2 p-3 rounded-xl bg-rose-500/10 border border-rose-500/20">
                    <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                    <p className="text-xs text-rose-400">{error}</p>
                  </div>
                )}

                {/* Save */}
                <button
                  onClick={handleSave}
                  disabled={saving || uploading}
                  className="w-full h-12 rounded-2xl bg-amber-500 hover:bg-amber-600 disabled:opacity-60 text-white font-semibold text-sm flex items-center justify-center gap-2 transition-all active:scale-95 shadow-lg shadow-amber-500/20"
                >
                  {saving ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" /> {t.saving_}
                    </>
                  ) : saved ? (
                    <>
                      <Check className="w-4 h-4" /> {t.saved_}
                    </>
                  ) : (
                    <>
                      <Save className="w-4 h-4" /> {t.save_changes}
                    </>
                  )}
                </button>
              </div>

              {/* Right: Live Preview */}
              <motion.div
                className="shrink-0 sticky top-6"
                initial={{ opacity: 0, x: 24 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ duration: 0.5, ease: 'circOut', delay: 0.45 }}
              >
                <div className="flex items-center gap-2 mb-3">
                  <Eye className="w-4 h-4 text-white/30" />
                  <p className="text-xs font-bold text-white/30 uppercase tracking-widest">{t.rec_preview}</p>
                </div>
                <InvoicePreview s={form} restaurantName={restaurantName} />
              </motion.div>
            </div>
          )}

          {/* ── All Invoices tab ── */}
          {tab === 'invoices' && restaurantId && <AllInvoices restaurantId={restaurantId} />}

          {/* ── Invoice Number tab ── */}
          {tab === 'invoice-num' && restaurantId && <InvoiceNumberTab restaurantId={restaurantId} />}

          {/* ── Order Number tab ── */}
          {tab === 'order-num' && restaurantId && <OrderNumberTab restaurantId={restaurantId} />}

          {/* ── Recover Table tab ── */}
          {tab === 'recover' && restaurantId && <RecoverTableTab restaurantId={restaurantId} />}
        </motion.div>
      </AnimatePresence>
    </motion.div>
  )
}

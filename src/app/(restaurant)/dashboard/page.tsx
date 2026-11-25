'use client'
import {
  DndContext,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
  useDraggable,
  type DragEndEvent,
} from '@dnd-kit/core'
import { motion, AnimatePresence } from 'framer-motion'
import {
  ChefHat,
  Clock,
  Users,
  ShoppingBag,
  Plus,
  RefreshCw,
  LayoutGrid,
  LogOut,
  QrCode,
  Settings,
  DollarSign,
  Utensils,
  Coffee,
  ChevronRight,
  Delete,
  CalendarDays,
  Phone,
  Check,
  AlertCircle,
  Loader2,
  ArrowRightLeft,
  Merge,
  X as XIcon,
  Truck,
  BellRing,
  Globe,
  Monitor,
  Shield,
  BarChart2,
  Database,
  Wifi,
  KeyRound,
  Move,
  RotateCcw,
  Square as SquareIcon,
  Circle as CircleIcon,
  RectangleHorizontal,
  RotateCw,
  Trash2,
} from 'lucide-react'
import Image from 'next/image'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import React, { useState, useEffect, useLayoutEffect, useCallback, useRef, memo } from 'react'
import { mutate as swrMutate } from 'swr'
import { DailySalesModal } from '@/components/restaurant/daily-sales-modal'
import {
  FLOOR_ELEMENT_META,
  FLOOR_ELEMENT_KINDS,
  FloorElementArt,
  isFloorKind,
  type FloorElementKind,
} from '@/components/restaurant/FloorDecor'
import InventoryNotificationBell from '@/components/restaurant/InventoryNotificationBell'
import InvoiceModal from '@/components/restaurant/invoice-modal'
import PrintQueueButton from '@/components/restaurant/PrintQueueButton'
import { useDashboardTables, SWR_KEY, type DashboardFullData, type FloorElement } from '@/hooks/useDashboardTables'
import { useDefaultCurrency } from '@/hooks/useDefaultCurrency'
import { useRestaurant } from '@/hooks/useRestaurant'
import { useWebPush, isCapacitorNative } from '@/hooks/useWebPush'
import { hexAlpha } from '@/lib/appearance'
import { useLanguage } from '@/lib/i18n/LanguageContext'
import { Lang, LANG_META } from '@/lib/i18n/translations'
import { logAudit } from '@/lib/logAudit'
import { usePermissions } from '@/lib/permissions/PermissionsContext'
import { getStaffHome } from '@/lib/permissions/staffHome'
import { refetchOnRejoin } from '@/lib/realtimeResync'
import { createClient } from '@/lib/supabase/client'
import { cn } from '@/lib/utils'

type TableStatus = 'available' | 'occupied' | 'reserved' | 'dirty' | 'bill_requested'

interface TableGroup {
  id: string
  name: string
  color: string
}

interface Table {
  id: string
  number: number // seq — used for order matching
  label: string // display label e.g. T01
  capacity: number
  status: TableStatus
  guests?: number
  waiter?: string
  orderTotal?: number
  openedAt?: string
  orderId?: string
  shape: 'square' | 'round' | 'rect'
  group_id?: string | null
  posX?: number | null
  posY?: number | null
}

interface WaiterCall {
  id: string
  table_number: string
  table_name: string | null
  created_at: string
}

const STATUS_CONFIG = {
  available: {
    label: 'Available',
    bg: 'bg-emerald-500/15',
    border: 'border-emerald-500/30',
    text: 'text-emerald-400',
    dot: 'bg-emerald-400',
    glow: 'shadow-emerald-500/10',
    hover: 'hover:bg-emerald-500/25 hover:border-emerald-500/50',
  },
  occupied: {
    label: 'Occupied',
    bg: 'bg-amber-500/15',
    border: 'border-amber-500/35',
    text: 'text-amber-400',
    dot: 'bg-amber-400',
    glow: 'shadow-amber-500/20',
    hover: 'hover:bg-amber-500/25 hover:border-amber-500/55',
  },
  reserved: {
    label: 'Reserved',
    bg: 'bg-indigo-500/15',
    border: 'border-indigo-500/30',
    text: 'text-indigo-400',
    dot: 'bg-indigo-400',
    glow: 'shadow-indigo-500/10',
    hover: 'hover:bg-indigo-500/25 hover:border-indigo-500/50',
  },
  dirty: {
    label: 'Needs Cleaning',
    bg: 'bg-rose-500/10',
    border: 'border-rose-500/25',
    text: 'text-rose-400',
    dot: 'bg-rose-400',
    glow: 'shadow-rose-500/10',
    hover: 'hover:bg-rose-500/20 hover:border-rose-500/40',
  },
  bill_requested: {
    label: 'Bill Requested',
    bg: 'bg-red-500/20',
    border: 'border-red-500/60',
    text: 'text-red-400',
    dot: 'bg-red-400',
    glow: 'shadow-red-500/30',
    hover: 'hover:bg-red-500/30 hover:border-red-500/80',
  },
}

function TableTimer({ openedAt }: { openedAt: string }) {
  const [elapsed, setElapsed] = useState('')

  useEffect(() => {
    const calc = () => {
      const [h, m] = openedAt.split(':').map(Number)
      const now = new Date()
      const opened = new Date(now)
      opened.setHours(h, m, 0, 0)
      const diff = Math.max(0, Math.floor((now.getTime() - opened.getTime()) / 60000))
      if (diff >= 60) {
        setElapsed(`${Math.floor(diff / 60)}h ${diff % 60}m`)
      } else {
        setElapsed(`${diff}m`)
      }
    }
    calc()
    const t = setInterval(calc, 60000)
    return () => clearInterval(t)
  }, [openedAt])

  return <span>{elapsed}</span>
}

// Table detail sheet shows the opened time as a 12-hour clock; the underlying
// "HH:MM" string stays 24-hour since TableTimer above parses it for elapsed-time math.
function formatTime12(hhmm: string) {
  const [h, m] = hhmm.split(':').map(Number)
  const period = h >= 12 ? 'PM' : 'AM'
  const h12 = h % 12 === 0 ? 12 : h % 12
  return `${h12}:${String(m).padStart(2, '0')} ${period}`
}

// ── Print Bill Fetcher ────────────────────────────────────────
function PrintBillFetcher({
  table,
  restaurantId,
  cashier,
  onClose,
}: {
  table: Table
  restaurantId: string
  cashier: string
  onClose: () => void
}) {
  const supabase = createClient()
  const [invoiceProps, setInvoiceProps] = useState<{
    orderId: string
    items: { name: string; price: number; qty: number }[]
    subtotal: number
    discount: number
    surcharge: number
    total: number
  } | null>(null)
  const [err, setErr] = useState(false)

  useEffect(() => {
    const load = async () => {
      const { data: order } = await supabase
        .from('orders')
        .select('id, total, discount, surcharge')
        .eq('restaurant_id', restaurantId)
        .eq('table_number', table.number)
        .eq('status', 'active')
        .maybeSingle()
      if (!order) {
        setErr(true)
        return
      }

      const { data: rawItems } = await supabase
        .from('order_items')
        .select('name, price, quantity')
        .eq('order_id', order.id)
        .neq('voided', true)

      const items = (rawItems ?? []).map((i: { name: string; price: number; quantity: number }) => ({
        name: i.name,
        price: i.price,
        qty: i.quantity,
      }))
      const subtotal = items.reduce((s, i) => s + i.price * i.qty, 0)
      logAudit(restaurantId, 'print_bill', {
        table: table.label,
        order_id: order.id,
        total: (order.total as number) ?? subtotal,
      })
      setInvoiceProps({
        orderId: order.id,
        items,
        subtotal,
        discount: (order.discount as number) ?? 0,
        surcharge: (order.surcharge as number) ?? 0,
        total: (order.total as number) ?? subtotal,
      })
    }
    load()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  if (err)
    return (
      <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60" onClick={onClose}>
        <div className="bg-[#0d1220] border border-white/15 rounded-2xl p-6 text-center space-y-2">
          <p className="text-sm text-rose-400 font-semibold">No active order found for this table</p>
          <button onClick={onClose} className="text-xs text-white/40 hover:text-white/70">
            Close
          </button>
        </div>
      </div>
    )

  if (!invoiceProps)
    return (
      <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60">
        <Loader2 className="w-7 h-7 text-amber-400 animate-spin" />
      </div>
    )

  return (
    <InvoiceModal
      mode="receipt"
      orderId={invoiceProps.orderId}
      restaurantId={restaurantId}
      tableNum={table.label}
      guests={table.guests ?? 0}
      items={invoiceProps.items}
      subtotal={invoiceProps.subtotal}
      discount={invoiceProps.discount}
      surcharge={invoiceProps.surcharge}
      total={invoiceProps.total}
      paymentMethod=""
      amountPaid={0}
      changeAmount={0}
      cashier={cashier}
      onClose={onClose}
    />
  )
}

// ── Move Table Modal ──────────────────────────────────────────
function MoveTableModal({
  sourceTable,
  allTables,
  onClose,
  onMoved,
}: {
  sourceTable: Table
  allTables: Table[]
  onClose: () => void
  onMoved: () => void
}) {
  const supabase = createClient()
  const [moving, setMoving] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const available = allTables.filter(t => t.id !== sourceTable.id && t.status === 'available')

  const handleMove = async (target: Table) => {
    if (!sourceTable.orderId) return
    setMoving(target.id)
    setError(null)
    const { error } = await supabase
      .from('orders')
      .update({ table_number: target.number })
      .eq('id', sourceTable.orderId)
    setMoving(null)
    if (error) {
      setError('Could not move the table. Please try again.')
      return
    }
    onMoved()
    onClose()
  }

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-[60] flex items-center justify-center"
        onClick={onClose}
      >
        <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" />
        <motion.div
          initial={{ scale: 0.85, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          exit={{ scale: 0.85, opacity: 0 }}
          transition={{ type: 'spring', stiffness: 400, damping: 28 }}
          className="relative bg-[#0d1220]/95 border border-white/15 rounded-3xl shadow-2xl backdrop-blur-2xl overflow-hidden w-80 max-h-[70vh] flex flex-col"
          onClick={e => e.stopPropagation()}
        >
          <div className="px-5 py-4 border-b border-white/8 flex items-center gap-3">
            <div
              className={cn(
                'w-9 h-9 rounded-xl flex items-center justify-center text-sm font-bold border',
                STATUS_CONFIG[sourceTable.status].bg,
                STATUS_CONFIG[sourceTable.status].border,
                STATUS_CONFIG[sourceTable.status].text,
              )}
            >
              {sourceTable.label}
            </div>
            <div>
              <p className="text-sm font-bold text-white">Move Table {sourceTable.label}</p>
              <p className="text-xs text-white/35">Select destination (available tables)</p>
            </div>
          </div>
          {available.length === 0 ? (
            <div className="px-5 py-8 text-center">
              <p className="text-sm text-white/30">No available tables to move to</p>
            </div>
          ) : (
            <div className="overflow-y-auto p-3 grid grid-cols-4 gap-2 flex-1">
              {available.map(t => (
                <button
                  key={t.id}
                  onClick={() => handleMove(t)}
                  disabled={!!moving}
                  className="aspect-square rounded-2xl bg-emerald-500/10 border border-emerald-500/25 text-emerald-400 font-bold text-sm flex items-center justify-center hover:bg-emerald-500/20 active:scale-95 transition-all disabled:opacity-50"
                >
                  {moving === t.id ? <Loader2 className="w-4 h-4 animate-spin" /> : t.label}
                </button>
              ))}
            </div>
          )}
          <div className="p-3 border-t border-white/8">
            {error && <p className="text-xs text-red-400 text-center mb-2">{error}</p>}
            <button
              onClick={onClose}
              className="w-full py-2.5 rounded-xl text-sm text-white/40 hover:text-white/60 transition-colors"
            >
              Cancel
            </button>
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  )
}

// ── Merge Tables Modal ────────────────────────────────────────
function MergeTablesModal({
  sourceTable,
  allTables,
  onClose,
  onMerged,
}: {
  sourceTable: Table
  allTables: Table[]
  onClose: () => void
  onMerged: () => void
}) {
  const supabase = createClient()
  const [merging, setMerging] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const occupied = allTables.filter(
    t => t.id !== sourceTable.id && (t.status === 'occupied' || t.status === 'bill_requested') && t.orderId,
  )

  const handleMerge = async (target: Table) => {
    if (!sourceTable.orderId || !target.orderId) return
    setMerging(target.id)
    setError(null)
    // Move all non-void items to target order. trg_recalc_order_total refreshes
    // both orders' totals from this write — no manual recount needed.
    const { error: moveErr } = await supabase
      .from('order_items')
      .update({ order_id: target.orderId })
      .eq('order_id', sourceTable.orderId)
      .neq('status', 'void')
    if (moveErr) {
      setMerging(null)
      setError('Could not move the items — nothing was changed. Please try again.')
      return
    }
    // Only cancel the source once it is verifiably empty, so a failed move or an
    // item added mid-merge is never stranded on a cancelled order.
    const { count, error: countErr } = await supabase
      .from('order_items')
      .select('id', { count: 'exact', head: true })
      .eq('order_id', sourceTable.orderId)
      .neq('status', 'void')
    if (countErr || count !== 0) {
      setMerging(null)
      onMerged()
      setError(`Some items are still on table ${sourceTable.label}, so it was kept open. Please try again.`)
      return
    }
    const { error: cancelErr } = await supabase
      .from('orders')
      .update({ status: 'cancelled' })
      .eq('id', sourceTable.orderId)
    setMerging(null)
    onMerged()
    if (cancelErr) {
      setError(`Items moved, but table ${sourceTable.label} could not be closed. Merge again to close it.`)
      return
    }
    onClose()
  }

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-[60] flex items-center justify-center"
        onClick={onClose}
      >
        <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" />
        <motion.div
          initial={{ scale: 0.85, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          exit={{ scale: 0.85, opacity: 0 }}
          transition={{ type: 'spring', stiffness: 400, damping: 28 }}
          className="relative bg-[#0d1220]/95 border border-white/15 rounded-3xl shadow-2xl backdrop-blur-2xl overflow-hidden w-80 max-h-[70vh] flex flex-col"
          onClick={e => e.stopPropagation()}
        >
          <div className="px-5 py-4 border-b border-white/8 flex items-center gap-3">
            <div
              className={cn(
                'w-9 h-9 rounded-xl flex items-center justify-center text-sm font-bold border',
                STATUS_CONFIG[sourceTable.status].bg,
                STATUS_CONFIG[sourceTable.status].border,
                STATUS_CONFIG[sourceTable.status].text,
              )}
            >
              {sourceTable.label}
            </div>
            <div>
              <p className="text-sm font-bold text-white">Merge Table {sourceTable.label}</p>
              <p className="text-xs text-white/35">Items move to the selected table</p>
            </div>
          </div>
          {occupied.length === 0 ? (
            <div className="px-5 py-8 text-center">
              <p className="text-sm text-white/30">No other occupied tables to merge with</p>
            </div>
          ) : (
            <div className="overflow-y-auto p-3 grid grid-cols-4 gap-2 flex-1">
              {occupied.map(t => (
                <button
                  key={t.id}
                  onClick={() => handleMerge(t)}
                  disabled={!!merging}
                  className="aspect-square rounded-2xl bg-violet-500/10 border border-violet-500/25 text-violet-400 font-bold text-sm flex flex-col items-center justify-center gap-0.5 hover:bg-violet-500/20 active:scale-95 transition-all disabled:opacity-50 p-1"
                >
                  {merging === t.id ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <>
                      <span className="text-xs">{t.label}</span>
                      {t.orderTotal != null && (
                        <span className="text-[9px] font-normal opacity-60">{t.orderTotal}</span>
                      )}
                    </>
                  )}
                </button>
              ))}
            </div>
          )}
          <div className="p-3 border-t border-white/8">
            {error && <p className="text-xs text-red-400 text-center mb-2">{error}</p>}
            <p className="text-[10px] text-white/25 text-center mb-2">
              All items from {sourceTable.label} will move to the target table
            </p>
            <button
              onClick={onClose}
              className="w-full py-2.5 rounded-xl text-sm text-white/40 hover:text-white/60 transition-colors"
            >
              Cancel
            </button>
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  )
}

// ── Floor Plan ────────────────────────────────────────────────
type FloorPos = { x: number; y: number }

const FLOOR_PAD = 16 // breathing room past the outermost table
const FLOOR_SNAP = 10 // drops snap to a 10px grid so rows line up
const FLOOR_MIN_SCALE = 0.6 // below this, scroll sideways instead of shrinking cards further
const FLOOR_DROP_ROOM = 160 // extra canvas height while arranging, to drag tables lower
const FLOOR_BLEED = 8 // scroller overhang so badges/shadows at the edge aren't clipped

const snapFloor = (n: number) => Math.max(0, Math.round(n / FLOOR_SNAP) * FLOOR_SNAP)

// Tables with no saved spot (added after the plan was drawn) go in rows under it.
function placeUnpositioned(
  tables: Table[],
  positions: Record<string, FloorPos>,
  width: number,
): Record<string, FloorPos> {
  const out = { ...positions }
  const placed = tables.filter(t => out[t.id])
  let x = FLOOR_PAD
  let y = placed.length ? Math.max(...placed.map(t => out[t.id].y)) + 180 : FLOOR_PAD
  for (const t of tables) {
    if (out[t.id]) continue
    const w = t.shape === 'rect' ? 210 : 130
    if (x + w > width && x > FLOOR_PAD) {
      x = FLOOR_PAD
      y += 180
    }
    out[t.id] = { x, y }
    x += w
  }
  return out
}

type TableShape = Table['shape']

// DB stores the display names the table settings page uses.
const SHAPE_DB: Record<TableShape, 'Square' | 'Round' | 'Rectangle'> = {
  square: 'Square',
  round: 'Round',
  rect: 'Rectangle',
}

function ShapePicker({ value, onChange }: { value: TableShape; onChange: (s: TableShape) => void }) {
  const { t: tr } = useLanguage()
  const options = [
    { id: 'square', icon: SquareIcon, label: tr.tbl_square },
    { id: 'round', icon: CircleIcon, label: tr.tbl_round },
    { id: 'rect', icon: RectangleHorizontal, label: tr.tbl_rect },
  ] as const
  return (
    <div className="flex gap-1 p-1 rounded-xl bg-[#0d1220]/95 border border-white/15 shadow-2xl backdrop-blur-xl">
      {options.map(o => (
        <button
          key={o.id}
          type="button"
          title={o.label}
          aria-label={o.label}
          onClick={() => onChange(o.id)}
          className={cn(
            'w-9 h-9 rounded-lg flex items-center justify-center transition-all active:scale-90',
            value === o.id ? 'bg-amber-500 text-white' : 'text-white/60 hover:bg-white/10 hover:text-white',
          )}
        >
          <o.icon className="w-4 h-4" />
        </button>
      ))}
    </div>
  )
}

// Floating toolbar for the selected item: above it, or below it for items near
// the top so it isn't clipped. Events stop here so using it never starts a drag.
function FloorToolbarSlot({ y, children }: { y: number; children: React.ReactNode }) {
  return (
    <div
      className={cn(
        'absolute left-1/2 -translate-x-1/2 z-30 cursor-default',
        y >= 56 ? 'bottom-full mb-3' : 'top-full mt-3',
      )}
      onPointerDown={e => e.stopPropagation()}
      onClick={e => e.stopPropagation()}
    >
      {children}
    </div>
  )
}

function ElementTools({ onRotate, onDelete }: { onRotate: () => void; onDelete: () => void }) {
  const { t: tr } = useLanguage()
  return (
    <div className="flex gap-1 p-1 rounded-xl bg-[#0d1220]/95 border border-white/15 shadow-2xl backdrop-blur-xl">
      <button
        type="button"
        title={tr.floor_rotate}
        aria-label={tr.floor_rotate}
        onClick={onRotate}
        className="w-9 h-9 rounded-lg flex items-center justify-center text-white/60 hover:bg-white/10 hover:text-white transition-all active:scale-90"
      >
        <RotateCw className="w-4 h-4" />
      </button>
      <button
        type="button"
        title={tr.floor_delete}
        aria-label={tr.floor_delete}
        onClick={onDelete}
        className="w-9 h-9 rounded-lg flex items-center justify-center text-rose-400 hover:bg-rose-500/15 transition-all active:scale-90"
      >
        <Trash2 className="w-4 h-4" />
      </button>
    </div>
  )
}

function FloorElementItem({
  el,
  scale,
  arranging,
  selected,
  onSelect,
  onChange,
  onDelete,
}: {
  el: FloorElement & { kind: FloorElementKind }
  scale: number
  arranging: boolean
  selected: boolean
  onSelect: () => void
  onChange: (patch: Partial<FloorElement>) => void
  onDelete: () => void
}) {
  const { t: tr } = useLanguage()
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: `el:${el.id}`,
    disabled: !arranging,
  })
  const resizeFrom = useRef<{ x: number; y: number; w: number; h: number } | null>(null)
  const nodeRef = useRef<HTMLDivElement | null>(null)
  const label = tr[FLOOR_ELEMENT_META[el.kind].label]

  // A just-added item lands under the plan — bring it on screen.
  useEffect(() => {
    if (selected) nodeRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' })
  }, [selected])

  return (
    <div
      ref={node => {
        setNodeRef(node)
        nodeRef.current = node
      }}
      title={label}
      {...(arranging ? { ...attributes, ...listeners, onClick: onSelect } : {})}
      className={cn(
        'absolute',
        // Decor never takes taps outside arranging, so the tables stay clickable.
        arranging ? 'touch-none cursor-grab' : 'pointer-events-none',
        isDragging && 'z-10 cursor-grabbing',
        selected && 'z-20 outline-2 outline-offset-2 outline-amber-400',
      )}
      style={{
        left: el.x,
        top: el.y,
        width: el.w,
        height: el.h,
        transform: transform ? `translate3d(${transform.x / scale}px, ${transform.y / scale}px, 0)` : undefined,
      }}
    >
      <FloorElementArt kind={el.kind} w={el.w} h={el.h} rot={el.rot} label={label} />
      {selected && (
        <>
          <FloorToolbarSlot y={el.y}>
            <ElementTools
              onRotate={() => onChange({ w: el.h, h: el.w, rot: (el.rot + 90) % 360 })}
              onDelete={onDelete}
            />
          </FloorToolbarSlot>
          {/* Resize handle: plain pointer capture, kept out of dnd-kit's drag. */}
          <div
            className="absolute -right-2.5 -bottom-2.5 w-5 h-5 rounded-full bg-amber-400 border-2 border-[#0d1220] cursor-nwse-resize touch-none"
            onPointerDown={e => {
              e.stopPropagation()
              e.currentTarget.setPointerCapture(e.pointerId)
              resizeFrom.current = { x: e.clientX, y: e.clientY, w: el.w, h: el.h }
            }}
            onPointerMove={e => {
              const from = resizeFrom.current
              if (!from) return
              onChange({
                w: Math.max(FLOOR_SNAP, snapFloor(from.w + (e.clientX - from.x) / scale)),
                h: Math.max(FLOOR_SNAP, snapFloor(from.h + (e.clientY - from.y) / scale)),
              })
            }}
            onPointerUp={() => {
              resizeFrom.current = null
            }}
            onClick={e => e.stopPropagation()}
          />
        </>
      )}
    </div>
  )
}

function FloorItem({
  id,
  pos,
  scale,
  arranging,
  selected,
  onSelect,
  toolbar,
  children,
}: {
  id: string
  pos: FloorPos
  scale: number
  arranging: boolean
  selected: boolean
  onSelect: () => void
  toolbar: React.ReactNode
  children: React.ReactNode
}) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id, disabled: !arranging })
  return (
    <div
      ref={setNodeRef}
      data-floor-card={id}
      {...(arranging ? { ...attributes, ...listeners, onClick: onSelect } : {})}
      className={cn(
        'absolute',
        arranging && 'touch-none cursor-grab rounded-2xl outline-2 outline-dashed outline-white/25 outline-offset-2',
        isDragging && 'z-10 cursor-grabbing outline-white/60',
        selected && 'z-20 outline-amber-400',
      )}
      style={{
        left: pos.x,
        top: pos.y,
        // dnd-kit reports screen px; the canvas is scaled, so undo it here.
        transform: transform ? `translate3d(${transform.x / scale}px, ${transform.y / scale}px, 0)` : undefined,
      }}
    >
      {selected && <FloorToolbarSlot y={pos.y}>{toolbar}</FloorToolbarSlot>}
      {/* While arranging, the card itself must not see taps (no open-order / long-press). */}
      <div className={cn(arranging && 'pointer-events-none')}>{children}</div>
    </div>
  )
}

function FloorPlan({
  tables,
  positions,
  elements,
  arranging,
  selectedId,
  onSelect,
  onMove,
  onShape,
  onElementChange,
  onElementDelete,
  renderCard,
}: {
  tables: Table[]
  positions: Record<string, FloorPos>
  elements: FloorElement[]
  arranging: boolean
  selectedId: string | null // a table id, or `el:<id>` for decor
  onSelect: (id: string | null) => void
  onMove: (id: string, pos: FloorPos) => void
  onShape: (id: string, shape: TableShape) => void
  onElementChange: (id: string, patch: Partial<FloorElement>) => void
  onElementDelete: (id: string) => void
  renderCard: (t: Table) => React.ReactNode
}) {
  const outerRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLDivElement>(null)
  const [avail, setAvail] = useState(0)
  const [sizes, setSizes] = useState<Record<string, { w: number; h: number }>>({})
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 5 } }),
  )

  useLayoutEffect(() => {
    const el = outerRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setAvail(el.clientWidth - FLOOR_BLEED * 2))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Card sizes depend on status and design, so measure the real cards.
  // offsetWidth/Height ignore the canvas scale transform.
  const tableIds = tables.map(t => t.id).join(',')
  useLayoutEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ro = new ResizeObserver(entries =>
      setSizes(prev => {
        let next = prev
        for (const e of entries) {
          const el = e.target as HTMLElement
          const id = el.dataset.floorCard!
          if (prev[id]?.w === el.offsetWidth && prev[id]?.h === el.offsetHeight) continue
          if (next === prev) next = { ...prev }
          next[id] = { w: el.offsetWidth, h: el.offsetHeight }
        }
        return next
      }),
    )
    canvas.querySelectorAll<HTMLElement>('[data-floor-card]').forEach(c => ro.observe(c))
    return () => ro.disconnect()
  }, [tableIds])

  // Known kinds only, drawn bottom-up by layer: zones, walls, doors/windows, decor.
  const decor = elements
    .filter((e): e is FloorElement & { kind: FloorElementKind } => isFloorKind(e.kind))
    .sort((a, b) => FLOOR_ELEMENT_META[a.kind].layer - FLOOR_ELEMENT_META[b.kind].layer)

  const placed = placeUnpositioned(tables, positions, avail || 800)
  let extentW = 0,
    extentH = 0
  for (const t of tables) {
    const p = placed[t.id],
      sz = sizes[t.id] ?? { w: 120, h: 120 }
    extentW = Math.max(extentW, p.x + sz.w)
    extentH = Math.max(extentH, p.y + sz.h)
  }
  for (const e of decor) {
    extentW = Math.max(extentW, e.x + e.w)
    extentH = Math.max(extentH, e.y + e.h)
  }
  const width = Math.max(extentW + FLOOR_PAD, avail)
  const height = extentH + FLOOR_PAD + (arranging ? FLOOR_DROP_ROOM : 0)
  const scale = avail ? Math.max(FLOOR_MIN_SCALE, Math.min(1, avail / width)) : 1

  const handleDragEnd = ({ active, delta }: DragEndEvent) => {
    const id = String(active.id)
    if (id.startsWith('el:')) {
      const e = decor.find(d => `el:${d.id}` === id)
      if (e) onElementChange(e.id, { x: snapFloor(e.x + delta.x / scale), y: snapFloor(e.y + delta.y / scale) })
      return
    }
    const p = placed[id]
    if (!p) return
    onMove(id, { x: snapFloor(p.x + delta.x / scale), y: snapFloor(p.y + delta.y / scale) })
  }

  return (
    <div
      ref={outerRef}
      className="overflow-x-auto"
      style={{ scrollbarWidth: 'none', margin: -FLOOR_BLEED, padding: FLOOR_BLEED }}
    >
      <div className="relative" style={{ width: width * scale, height: height * scale }}>
        <div
          ref={canvasRef}
          className={cn('absolute left-0 top-0 rounded-2xl transition-colors', arranging && 'bg-white/[0.03]')}
          onClick={e => {
            if (arranging && e.target === e.currentTarget) onSelect(null)
          }}
          style={{
            width,
            height,
            transform: `scale(${scale})`,
            transformOrigin: 'top left',
            // faint dot grid while arranging so there is something to line tables up against
            backgroundImage: arranging ? 'radial-gradient(rgba(255,255,255,0.12) 1px, transparent 1px)' : undefined,
            backgroundSize: `${FLOOR_SNAP * 2}px ${FLOOR_SNAP * 2}px`,
          }}
        >
          <DndContext sensors={sensors} onDragEnd={handleDragEnd}>
            {decor.map(e => (
              <FloorElementItem
                key={e.id}
                el={e}
                scale={scale}
                arranging={arranging}
                selected={arranging && selectedId === `el:${e.id}`}
                onSelect={() => onSelect(`el:${e.id}`)}
                onChange={patch => onElementChange(e.id, patch)}
                onDelete={() => onElementDelete(e.id)}
              />
            ))}
            {tables.map(t => (
              <FloorItem
                key={t.id}
                id={t.id}
                pos={placed[t.id]}
                scale={scale}
                arranging={arranging}
                selected={arranging && selectedId === t.id}
                onSelect={() => onSelect(t.id)}
                toolbar={<ShapePicker value={t.shape} onChange={shape => onShape(t.id, shape)} />}
              >
                {renderCard(t)}
              </FloorItem>
            ))}
          </DndContext>
        </div>
      </div>
    </div>
  )
}

// ── Glow Design: Top-Down Table SVG Illustration ──────────────
function GlowTableSvg({ shape, color }: { shape: 'round' | 'square' | 'rect'; color: string }) {
  const seat: React.CSSProperties = { fill: color, opacity: 0.55 }
  const back: React.CSSProperties = { fill: color, opacity: 0.85 }
  const table: React.CSSProperties = {
    fill: color,
    fillOpacity: 0.18,
    stroke: color,
    strokeWidth: 2.5,
    strokeOpacity: 0.95,
  }

  // 4 realistic chairs: backrest (thin outer strip) + seat body
  // Layout for square/round (viewBox 100×100), table occupies x/y 22–78
  const chairs4 = (
    <>
      {/* top */}
      <rect x={40} y={1} width={20} height={6} rx={3} style={back} />
      <rect x={38} y={7} width={24} height={13} rx={4} style={seat} />
      {/* bottom */}
      <rect x={38} y={80} width={24} height={13} rx={4} style={seat} />
      <rect x={40} y={93} width={20} height={6} rx={3} style={back} />
      {/* left */}
      <rect x={1} y={40} width={6} height={20} rx={3} style={back} />
      <rect x={7} y={38} width={13} height={24} rx={4} style={seat} />
      {/* right */}
      <rect x={80} y={38} width={13} height={24} rx={4} style={seat} />
      <rect x={93} y={40} width={6} height={20} rx={3} style={back} />
    </>
  )

  if (shape === 'round') {
    return (
      <svg viewBox="0 0 100 100" style={{ width: '100%', height: 'auto' }}>
        {chairs4}
        <circle cx={50} cy={50} r={26} style={table} />
      </svg>
    )
  }

  if (shape === 'rect') {
    // viewBox 160×100, table x=22–138, y=22–78, center x=80
    return (
      <svg viewBox="0 0 160 100" style={{ width: '100%', height: 'auto' }}>
        {/* top */}
        <rect x={70} y={1} width={20} height={6} rx={3} style={back} />
        <rect x={68} y={7} width={24} height={13} rx={4} style={seat} />
        {/* bottom */}
        <rect x={68} y={80} width={24} height={13} rx={4} style={seat} />
        <rect x={70} y={93} width={20} height={6} rx={3} style={back} />
        {/* left */}
        <rect x={1} y={40} width={6} height={20} rx={3} style={back} />
        <rect x={7} y={38} width={13} height={24} rx={4} style={seat} />
        {/* right */}
        <rect x={140} y={38} width={13} height={24} rx={4} style={seat} />
        <rect x={153} y={40} width={6} height={20} rx={3} style={back} />
        <rect x={22} y={22} width={116} height={56} rx={8} style={table} />
      </svg>
    )
  }

  // square
  return (
    <svg viewBox="0 0 100 100" style={{ width: '100%', height: 'auto' }}>
      {chairs4}
      <rect x={22} y={22} width={56} height={56} rx={7} style={table} />
    </svg>
  )
}

// ── Enhanced Table Card ────────────────────────────────────────
type TableDesign = 'glass' | 'vibrant' | 'glow' | 'neon' | 'minimal' | 'cyberpunk'

// Status colors used by non-glass designs (using CSS var for occupied so primary color applies)
const VIBRANT_BG: Record<TableStatus, string> = {
  available: '#059669',
  occupied: 'var(--app-primary, #d97706)',
  reserved: '#4338ca',
  dirty: '#9f1239',
  bill_requested: '#b91c1c',
}
const GLOW_COLOR: Record<TableStatus, string> = {
  available: '#10b981',
  occupied: 'var(--app-primary, #f59e0b)',
  reserved: '#818cf8',
  dirty: '#fb7185',
  bill_requested: '#f87171',
}
const NEON_SPIN_BORDER: Record<TableStatus, string> = {
  available: 'rgba(16,185,129,0.90)',
  occupied: 'rgba(245,158,11,0.90)',
  reserved: 'rgba(129,140,248,0.90)',
  dirty: 'rgba(251,113,133,0.70)',
  bill_requested: 'rgba(248,113,113,0.92)',
}
const NEON_GLOW: Record<TableStatus, string> = {
  available: '0 0 12px rgba(16,185,129,0.40)',
  occupied: '0 0 12px rgba(245,158,11,0.40)',
  reserved: '0 0 12px rgba(129,140,248,0.40)',
  dirty: '0 0 10px rgba(251,113,133,0.25)',
  bill_requested: '0 0 14px rgba(248,113,113,0.50)',
}
const NEON_TINT: Record<TableStatus, string> = {
  available: 'rgba(16,185,129,0.06)',
  occupied: 'rgba(245,158,11,0.06)',
  reserved: 'rgba(129,140,248,0.06)',
  dirty: 'rgba(251,113,133,0.05)',
  bill_requested: 'rgba(248,113,113,0.08)',
}
const NEON_ACCENT: Record<TableStatus, string> = {
  available: '#34d399',
  occupied: 'var(--app-primary, #f59e0b)',
  reserved: '#818cf8',
  dirty: '#fb7185',
  bill_requested: '#f87171',
}
const MINIMAL_COLOR: Record<TableStatus, string> = {
  available: '#10b981',
  occupied: 'var(--app-primary, #f59e0b)',
  reserved: '#818cf8',
  dirty: '#fb7185',
  bill_requested: '#f87171',
}
const MINIMAL_SHADOW: Record<TableStatus, string> = {
  available: '0 4px 24px rgba(16,185,129,0.22), 0 1px 6px rgba(0,0,0,0.18)',
  occupied: '0 4px 24px rgba(245,158,11,0.22), 0 1px 6px rgba(0,0,0,0.18)',
  reserved: '0 4px 24px rgba(129,140,248,0.22), 0 1px 6px rgba(0,0,0,0.18)',
  dirty: '0 4px 24px rgba(251,113,133,0.18), 0 1px 6px rgba(0,0,0,0.18)',
  bill_requested: '0 4px 24px rgba(248,113,113,0.26), 0 1px 6px rgba(0,0,0,0.18)',
}
const CYBER_GLOW: Record<TableStatus, string> = {
  available: '0 0 0 1.5px rgba(16,185,129,0.85), 0 0 28px rgba(16,185,129,0.55)',
  occupied: '0 0 0 1.5px rgba(245,158,11,0.85), 0 0 28px rgba(245,158,11,0.55)',
  reserved: '0 0 0 1.5px rgba(129,140,248,0.85), 0 0 28px rgba(129,140,248,0.55)',
  dirty: '0 0 0 1.5px rgba(251,113,133,0.75), 0 0 22px rgba(251,113,133,0.45)',
  bill_requested: '0 0 0 1.5px rgba(248,113,113,0.90), 0 0 32px rgba(248,113,113,0.65)',
}
const CYBER_COLOR: Record<TableStatus, string> = {
  available: '#34d399',
  occupied: 'var(--app-primary, #fbbf24)',
  reserved: '#a5b4fc',
  dirty: '#fda4af',
  bill_requested: '#fca5a5',
}

const TableCard = memo(function TableCard({
  table,
  onSelect,
  onLongPress,
  formatPrice,
  hasWaiterCall,
  design = 'glass',
  fixedSize = false,
}: {
  table: Table
  onSelect: (t: Table) => void
  onLongPress: (t: Table) => void
  cur: string
  formatPrice: (n: number) => string
  hasWaiterCall?: boolean
  design?: TableDesign
  fixedSize?: boolean // floor plan: plain px so saved positions line up on every screen
}) {
  const { t: tr } = useLanguage()
  const STATUS_LABELS: Record<TableStatus, string> = {
    available: tr.table_available,
    occupied: tr.table_occupied,
    reserved: tr.table_reserved,
    dirty: tr.table_dirty,
    bill_requested: tr.table_bill,
  }
  const cfg = STATUS_CONFIG[table.status]
  const isBillReq = table.status === 'bill_requested'
  const isOccupied = table.status === 'occupied' || isBillReq

  const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const didLongPress = useRef(false)
  const startPress = () => {
    didLongPress.current = false
    pressTimer.current = setTimeout(() => {
      didLongPress.current = true
      onLongPress(table)
    }, 600)
  }
  const endPress = () => {
    if (pressTimer.current) clearTimeout(pressTimer.current)
  }
  const handleClick = () => {
    if (!didLongPress.current) onSelect(table)
  }

  // ── Shape & sizing ─────────────────────────────────────────────
  const isRound = table.shape === 'round'
  const isRect = table.shape === 'rect'
  const shapeRadius = isRound ? '50%' : '16px'

  // Grid cards shrink with the viewport on phones; floor-plan cards keep their px size.
  const sz = (px: number, vw: number) => (fixedSize ? `${px}px` : `min(${px}px, ${vw}vw)`)

  let cardW: string, cardH: string
  if (design === 'glass') {
    const w = isRound ? (isOccupied ? 110 : 90) : isRect ? (isOccupied ? 190 : 175) : isOccupied ? 110 : 90
    const h = isOccupied ? 110 : 90
    cardW = isRound ? sz(w, 26) : sz(w, 44)
    cardH = isRound ? sz(h, 26) : sz(h, 25)
  } else if (design === 'vibrant') {
    if (isRect) {
      cardW = isOccupied ? sz(190, 46) : sz(175, 42)
      cardH = isOccupied ? sz(120, 28) : sz(105, 26)
    } else {
      cardW = isOccupied ? sz(120, 28) : sz(105, 26)
      cardH = cardW
    }
  } else if (design === 'glow') {
    if (isRect) {
      cardW = sz(200, 48)
      cardH = isOccupied ? sz(165, 40) : sz(148, 36)
    } else {
      // round & square: portrait to fit SVG illustration + info strip
      cardW = sz(120, 29)
      cardH = isOccupied ? sz(165, 40) : sz(148, 36)
    }
  } else if (design === 'neon') {
    if (isRect) {
      cardW = isOccupied ? sz(190, 46) : sz(175, 42)
      cardH = isOccupied ? sz(110, 27) : sz(92, 23)
    } else {
      cardW = isOccupied ? sz(110, 27) : sz(92, 23)
      cardH = cardW
    }
  } else if (design === 'minimal') {
    if (isRect) {
      cardW = isOccupied ? sz(190, 46) : sz(170, 41)
      cardH = isOccupied ? sz(108, 26) : sz(88, 22)
    } else {
      cardW = isOccupied ? sz(108, 26) : sz(88, 22)
      cardH = cardW
    }
  } else {
    // cyberpunk
    if (isRect) {
      cardW = isOccupied ? sz(190, 46) : sz(175, 42)
      cardH = isOccupied ? sz(115, 28) : sz(96, 24)
    } else {
      cardW = isOccupied ? sz(115, 28) : sz(96, 24)
      cardH = cardW
    }
  }

  // ── Shared motion props ──────────────────────────────────────────
  const motionBase = {
    initial: { opacity: 0 } as const,
    animate: { opacity: 1 } as const,
    exit: { opacity: 0 } as const,
    transition: { duration: 0.15 },
    onPointerDown: startPress,
    onPointerUp: endPress,
    onPointerLeave: endPress,
    onClick: handleClick,
  }

  // ════════════════════════════════════════════════════════════════
  // DESIGN: VIBRANT — solid vivid color fill
  // ════════════════════════════════════════════════════════════════
  if (design === 'vibrant') {
    // Free rect/square card: number floats top-corner, status + seats centered vertically.
    const freeVibrant = !isRound && !isOccupied
    return (
      <motion.button
        {...motionBase}
        whileTap={{ scale: 0.92 }}
        style={{
          width: cardW,
          height: cardH,
          borderRadius: shapeRadius,
          background: VIBRANT_BG[table.status],
          boxShadow: '0 6px 24px rgba(0,0,0,0.35)',
        }}
        className={cn(
          'relative p-3 text-left shrink-0 touch-manipulation flex flex-col overflow-hidden on-color',
          isRound && 'items-center justify-center text-center',
          freeVibrant && 'justify-center',
          isBillReq && 'animate-pulse',
        )}
      >
        <div className="absolute inset-0 bg-gradient-to-br from-white/20 via-transparent to-black/20 pointer-events-none rounded-2xl" />
        {isBillReq && <div className="absolute inset-0 rounded-2xl bg-white/10 animate-ping pointer-events-none" />}
        {hasWaiterCall && (
          <div className="absolute -top-1.5 -right-1.5 z-10 w-5 h-5 rounded-full bg-white flex items-center justify-center shadow-lg animate-bounce">
            <BellRing className="w-2.5 h-2.5 text-violet-600" />
          </div>
        )}
        {/* Label + dot — floats in the top corner on free cards so the info block can truly center */}
        <div
          className={cn(
            'flex items-center gap-1.5',
            freeVibrant
              ? 'absolute inset-x-3 top-3 z-[1] justify-between'
              : cn('relative mb-auto', isRound ? 'justify-center' : 'w-full justify-between'),
          )}
        >
          <span className="text-sm font-black text-white drop-shadow-sm">{table.label}</span>
          <motion.div
            animate={{ scale: [1, 1.5, 1], opacity: [1, 0.5, 1] }}
            transition={{ repeat: Infinity, duration: isBillReq ? 0.8 : 2.2 }}
            className="w-2 h-2 rounded-full bg-white/70 shrink-0"
          />
        </div>
        {/* Info — bottom-aligned when occupied, vertically centered when free */}
        <div className="relative">
          {/* Status */}
          <p className="text-[11px] font-bold uppercase tracking-wide text-white/90 leading-none mb-1.5">
            {STATUS_LABELS[table.status]}
          </p>
          {/* Occupied info */}
          {isOccupied && (
            <div className="space-y-1">
              <div className="flex items-center gap-1">
                <Clock className="w-3 h-3 text-white/80" />
                <span className="text-xs text-white/90 font-semibold tabular-nums">
                  <TableTimer openedAt={table.openedAt!} />
                </span>
              </div>
              {table.orderTotal != null && (
                <p className="text-base font-black text-white tabular-nums leading-none">
                  {formatPrice(table.orderTotal)}
                </p>
              )}
            </div>
          )}
          {table.status === 'available' && (
            <div className="flex items-center gap-1">
              <Users className="w-3 h-3 text-white/75" />
              <span className="text-xs text-white/90 font-semibold">{table.capacity}</span>
            </div>
          )}
        </div>
      </motion.button>
    )
  }

  // ════════════════════════════════════════════════════════════════
  // DESIGN: GLOW — real top-down table illustration with neon glow
  // ════════════════════════════════════════════════════════════════
  if (design === 'glow') {
    const gc = GLOW_COLOR[table.status]
    return (
      <motion.button
        {...motionBase}
        whileTap={{ scale: 0.96 }}
        style={{
          width: cardW,
          height: cardH,
          borderRadius: '12px',
          background: 'transparent',
        }}
        className={cn(
          'relative p-2.5 shrink-0 touch-manipulation flex flex-col backdrop-blur-xl overflow-hidden',
          isBillReq && 'animate-pulse',
        )}
      >
        {isBillReq && <div className="absolute inset-0 bg-red-500/5 animate-ping pointer-events-none rounded-xl" />}
        {hasWaiterCall && (
          <div className="absolute -top-1.5 -right-1.5 z-10 w-5 h-5 rounded-full bg-violet-500 border-2 border-black flex items-center justify-center shadow-lg animate-bounce">
            <BellRing className="w-2.5 h-2.5 text-white" />
          </div>
        )}
        {/* Real table top-down illustration */}
        <div className="flex-1 w-full flex items-center justify-center min-h-0 overflow-hidden">
          <GlowTableSvg shape={table.shape} color={gc} />
        </div>
        {/* Info strip */}
        <div className="shrink-0 pt-1.5 border-t border-white/8">
          <div className="flex items-center justify-between gap-1">
            <span className="text-[10px] font-black leading-none" style={{ color: gc }}>
              {table.label}
            </span>
            <div className="flex items-center gap-1 min-w-0">
              <span className="text-[7px] font-bold uppercase tracking-widest truncate" style={{ color: gc }}>
                {STATUS_LABELS[table.status]}
              </span>
              <motion.div
                animate={{ scale: [1, 1.4, 1], opacity: [1, 0.4, 1] }}
                transition={{ repeat: Infinity, duration: isBillReq ? 0.8 : 2.5 }}
                className="w-1.5 h-1.5 rounded-full shrink-0"
                style={{ background: gc }}
              />
            </div>
          </div>
          {isOccupied && (
            <div className="flex items-center gap-2 mt-1">
              <span className="text-[8px] text-white/40 tabular-nums flex items-center gap-0.5">
                <Clock className="w-2 h-2 shrink-0" />
                <TableTimer openedAt={table.openedAt!} />
              </span>
              {table.orderTotal != null && (
                <span className="text-[10px] font-bold tabular-nums leading-none" style={{ color: gc }}>
                  {formatPrice(table.orderTotal)}
                </span>
              )}
            </div>
          )}
          {table.status === 'available' && (
            <div className="flex items-center gap-0.5 mt-0.5">
              <Users className="w-2 h-2 text-white/30" />
              <span className="text-[8px] text-white/30">{table.capacity}</span>
            </div>
          )}
        </div>
      </motion.button>
    )
  }

  // ════════════════════════════════════════════════════════════════
  // DESIGN: NEON — spinning neon accent border with deep dark fill
  // ════════════════════════════════════════════════════════════════
  if (design === 'neon') {
    return (
      <div
        className="relative shrink-0"
        style={{ width: cardW, height: cardH, borderRadius: shapeRadius, padding: '1.5px', overflow: 'hidden' }}
      >
        {/* Spinning border light sweep */}
        <div
          className="pointer-events-none"
          style={{
            position: 'absolute',
            top: '50%',
            left: '50%',
            width: '200%',
            height: '200%',
            background: `conic-gradient(from 0deg, transparent 0%, ${NEON_SPIN_BORDER[table.status]} 18%, transparent 36%)`,
            animation: 'neon-border-spin 2.5s linear infinite',
          }}
        />
        <motion.button
          {...motionBase}
          whileTap={{ scale: 0.94 }}
          style={{
            width: '100%',
            height: '100%',
            borderRadius: shapeRadius,
            background: 'var(--app-well, rgba(0,0,0,0.30))',
            boxShadow: NEON_GLOW[table.status],
            position: 'relative',
            zIndex: 1,
          }}
          className={cn(
            'p-3 text-left touch-manipulation flex flex-col backdrop-blur-xl overflow-hidden',
            isRound && 'items-center justify-center text-center',
            isBillReq && 'animate-pulse',
          )}
        >
          {/* Inner status tint */}
          <div className="absolute inset-0 pointer-events-none" style={{ background: NEON_TINT[table.status] }} />
          {/* Top shine */}
          <div
            className="absolute inset-x-0 top-0 h-1/2 pointer-events-none"
            style={{ background: 'linear-gradient(180deg, rgba(255,255,255,0.06) 0%, transparent 100%)' }}
          />
          {hasWaiterCall && (
            <div className="absolute -top-1.5 -right-1.5 z-10 w-5 h-5 rounded-full bg-violet-500/90 flex items-center justify-center shadow-lg animate-bounce">
              <BellRing className="w-2.5 h-2.5 text-white" />
            </div>
          )}
          {/* Label row */}
          <div className="relative flex items-center justify-between mb-auto">
            <span className="text-[11px] font-bold" style={{ color: NEON_ACCENT[table.status] }}>
              {table.label}
            </span>
            <motion.div
              animate={{ scale: [1, 1.4, 1], opacity: [0.7, 1, 0.7] }}
              transition={{ repeat: Infinity, duration: isBillReq ? 0.8 : 2.5 }}
              className="w-1.5 h-1.5 rounded-full"
              style={{ background: NEON_ACCENT[table.status], boxShadow: `0 0 4px ${NEON_ACCENT[table.status]}` }}
            />
          </div>
          {/* Center status */}
          <p className="relative text-[8px] font-semibold uppercase tracking-widest text-white/50 leading-none mb-1.5">
            {STATUS_LABELS[table.status]}
          </p>
          {/* Occupied info */}
          {isOccupied && (
            <div className="relative space-y-0.5">
              <span className="text-[9px] text-white/35 tabular-nums flex items-center gap-1">
                <Clock className="w-2.5 h-2.5" />
                <TableTimer openedAt={table.openedAt!} />
              </span>
              {table.orderTotal != null && (
                <p className="text-[13px] font-bold tabular-nums" style={{ color: NEON_ACCENT[table.status] }}>
                  {formatPrice(table.orderTotal)}
                </p>
              )}
            </div>
          )}
          {table.status === 'available' && (
            <div className="relative flex items-center gap-1">
              <Users className="w-2.5 h-2.5 text-white/25" />
              <span className="text-[10px] text-white/30">{table.capacity}</span>
            </div>
          )}
        </motion.button>
      </div>
    )
  }

  // ════════════════════════════════════════════════════════════════
  // DESIGN: MINIMAL — borderless flat card, soft colored shadow
  // ════════════════════════════════════════════════════════════════
  if (design === 'minimal') {
    const mc = MINIMAL_COLOR[table.status]
    return (
      <motion.button
        {...motionBase}
        whileTap={{ scale: 0.94 }}
        style={{
          width: cardW,
          height: cardH,
          borderRadius: shapeRadius,
          background: 'var(--app-card, rgba(255,255,255,0.04))',
          boxShadow: MINIMAL_SHADOW[table.status],
        }}
        className={cn(
          'relative p-3 text-left shrink-0 touch-manipulation flex flex-col overflow-hidden',
          isRound && 'items-center justify-center text-center',
          isBillReq && 'animate-pulse',
        )}
      >
        {hasWaiterCall && (
          <div className="absolute -top-1.5 -right-1.5 z-10 w-5 h-5 rounded-full bg-violet-500/90 flex items-center justify-center shadow-lg animate-bounce">
            <BellRing className="w-2.5 h-2.5 text-white" />
          </div>
        )}
        <div className="relative flex items-center justify-between mb-auto">
          <span className="text-[11px] font-bold" style={{ color: mc }}>
            {table.label}
          </span>
          <motion.div
            animate={{ opacity: [0.5, 1, 0.5] }}
            transition={{ repeat: Infinity, duration: isBillReq ? 0.7 : 2.5 }}
            className="w-1.5 h-1.5 rounded-full"
            style={{ background: mc }}
          />
        </div>
        <p className="relative text-[8px] font-semibold uppercase tracking-widest text-white/35 leading-none mb-1.5">
          {STATUS_LABELS[table.status]}
        </p>
        {isOccupied && (
          <div className="relative space-y-0.5">
            <span className="text-[9px] text-white/30 tabular-nums flex items-center gap-1">
              <Clock className="w-2.5 h-2.5" />
              <TableTimer openedAt={table.openedAt!} />
            </span>
            {table.orderTotal != null && (
              <p className="text-[13px] font-bold tabular-nums" style={{ color: mc }}>
                {formatPrice(table.orderTotal)}
              </p>
            )}
          </div>
        )}
        {table.status === 'available' && (
          <div className="relative flex items-center gap-1">
            <Users className="w-2.5 h-2.5 text-white/20" />
            <span className="text-[10px] text-white/25">{table.capacity}</span>
          </div>
        )}
      </motion.button>
    )
  }

  // ════════════════════════════════════════════════════════════════
  // DESIGN: CYBERPUNK — dark card with vibrant outer status glow
  // ════════════════════════════════════════════════════════════════
  if (design === 'cyberpunk') {
    const cc = CYBER_COLOR[table.status]
    return (
      <motion.button
        {...motionBase}
        whileTap={{ scale: 0.93 }}
        style={{
          width: cardW,
          height: cardH,
          borderRadius: shapeRadius,
          background: 'var(--app-panel, rgba(6,6,18,0.92))',
          boxShadow: CYBER_GLOW[table.status],
        }}
        className={cn(
          'relative p-3 text-left shrink-0 touch-manipulation flex flex-col overflow-hidden',
          isRound && 'items-center justify-center text-center',
          isBillReq && 'animate-pulse',
        )}
      >
        {/* Scanline overlay */}
        <div
          className="absolute inset-0 pointer-events-none opacity-[0.035]"
          style={{
            backgroundImage:
              'repeating-linear-gradient(0deg, transparent, transparent 2px, rgba(255,255,255,1) 2px, rgba(255,255,255,1) 3px)',
            borderRadius: shapeRadius,
          }}
        />
        {/* Corner accents */}
        {!isRound && (
          <>
            <div
              className="absolute top-0 left-0 w-3.5 h-3.5 pointer-events-none"
              style={{
                borderTop: `1.5px solid ${cc}`,
                borderLeft: `1.5px solid ${cc}`,
                borderRadius: '10px 0 0 0',
                opacity: 0.75,
              }}
            />
            <div
              className="absolute bottom-0 right-0 w-3.5 h-3.5 pointer-events-none"
              style={{
                borderBottom: `1.5px solid ${cc}`,
                borderRight: `1.5px solid ${cc}`,
                borderRadius: '0 0 10px 0',
                opacity: 0.75,
              }}
            />
          </>
        )}
        {hasWaiterCall && (
          <div className="absolute -top-1.5 -right-1.5 z-10 w-5 h-5 rounded-full bg-violet-500/90 flex items-center justify-center shadow-lg animate-bounce">
            <BellRing className="w-2.5 h-2.5 text-white" />
          </div>
        )}
        <div className="relative flex items-center justify-between mb-auto">
          <span className="text-[11px] font-black tracking-widest" style={{ color: cc, textShadow: `0 0 8px ${cc}` }}>
            {table.label}
          </span>
          <motion.div
            animate={{ opacity: [1, 0.3, 1] }}
            transition={{ repeat: Infinity, duration: isBillReq ? 0.6 : 1.8 }}
            className="w-1.5 h-1.5 rounded-full"
            style={{ background: cc, boxShadow: `0 0 6px ${cc}` }}
          />
        </div>
        <p
          className="relative text-[7px] font-bold uppercase tracking-[0.2em] leading-none mb-1.5"
          style={{ color: cc, opacity: 0.65 }}
        >
          {STATUS_LABELS[table.status]}
        </p>
        {isOccupied && (
          <div className="relative space-y-0.5">
            <span className="text-[9px] text-white/30 tabular-nums flex items-center gap-1">
              <Clock className="w-2.5 h-2.5" style={{ color: cc, opacity: 0.5 }} />
              <TableTimer openedAt={table.openedAt!} />
            </span>
            {table.orderTotal != null && (
              <p className="text-[13px] font-black tabular-nums" style={{ color: cc, textShadow: `0 0 10px ${cc}` }}>
                {formatPrice(table.orderTotal)}
              </p>
            )}
          </div>
        )}
        {table.status === 'available' && (
          <div className="relative flex items-center gap-1">
            <Users className="w-2.5 h-2.5" style={{ color: cc, opacity: 0.5 }} />
            <span className="text-[10px]" style={{ color: cc, opacity: 0.6 }}>
              {table.capacity}
            </span>
          </div>
        )}
      </motion.button>
    )
  }

  // ════════════════════════════════════════════════════════════════
  // DESIGN: GLASS (default) — glassmorphism with status borders
  // ════════════════════════════════════════════════════════════════
  return (
    <motion.button
      {...motionBase}
      whileTap={{ scale: 0.93 }}
      style={{ width: cardW, height: cardH }}
      className={cn(
        'relative border-[3px] backdrop-blur-xl p-2 sm:p-3 text-left shrink-0 touch-manipulation shadow-lg flex flex-col',
        isRound ? 'rounded-full items-center justify-center text-center' : 'rounded-2xl',
        cfg.bg,
        cfg.border,
        cfg.glow,
        cfg.hover,
        isBillReq && 'animate-pulse',
      )}
    >
      {isBillReq && <div className="absolute inset-0 rounded-2xl bg-red-500/10 animate-ping pointer-events-none" />}
      {hasWaiterCall && (
        <div className="absolute -top-2 -right-2 z-10 flex items-center justify-center w-6 h-6 rounded-full bg-violet-500 border-2 border-black/40 shadow-lg shadow-violet-500/50 animate-bounce">
          <BellRing className="w-3 h-3 text-white" />
        </div>
      )}
      {isRound ? (
        <div className="flex flex-col items-center justify-center gap-0.5 w-full h-full">
          <span className={cn('text-sm font-bold', cfg.text)}>{table.label}</span>
          <span className={cn('text-[9px] font-bold uppercase tracking-wider', cfg.text)}>
            {STATUS_LABELS[table.status]}
          </span>
          {isOccupied && (
            <>
              <span className="text-[10px] text-white/60 tabular-nums font-semibold">
                {table.orderTotal != null ? formatPrice(table.orderTotal) : ''}
              </span>
              <span className="text-[9px] text-white/35">
                <TableTimer openedAt={table.openedAt!} />
              </span>
            </>
          )}
          {table.status === 'available' && <span className="text-[9px] text-white/30">{table.capacity} seats</span>}
          <motion.div
            animate={{ scale: [1, 1.4, 1] }}
            transition={{ repeat: Infinity, duration: 2 }}
            className={cn('w-1.5 h-1.5 rounded-full mt-0.5', cfg.dot)}
          />
        </div>
      ) : (
        <>
          <div className="flex items-center justify-between mb-1.5">
            <div className={cn('px-2 py-0.5 rounded-lg border text-xs font-bold', cfg.bg, cfg.border, cfg.text)}>
              {table.label}
            </div>
            <motion.div
              animate={{ scale: [1, 1.5, 1], opacity: [1, 0.5, 1] }}
              transition={{ repeat: Infinity, duration: isBillReq ? 0.8 : 2.5 }}
              className={cn('w-2 h-2 rounded-full', cfg.dot)}
            />
          </div>
          <p className={cn('text-[9px] font-bold uppercase tracking-widest mb-auto', cfg.text)}>
            {STATUS_LABELS[table.status]}
          </p>
          {isOccupied && (
            <div className="space-y-0.5">
              <div className="flex items-center justify-between gap-1">
                <div className="flex items-center gap-1">
                  <Users className="w-3 h-3 text-white/40" />
                  <span className="text-xs text-white/70">{table.guests ?? 0}</span>
                </div>
                <span className="text-[10px] text-white/40 tabular-nums">
                  <TableTimer openedAt={table.openedAt!} />
                </span>
              </div>
              <p className={cn('text-sm font-bold tabular-nums', isBillReq ? 'text-red-400' : 'text-white')}>
                {table.orderTotal != null ? formatPrice(table.orderTotal) : '—'}
              </p>
            </div>
          )}
          {table.status === 'available' && (
            <div className="flex items-center gap-1">
              <Users className="w-3 h-3 text-white/20" />
              <span className="text-xs text-white/30">{table.capacity}</span>
            </div>
          )}
          {table.status === 'reserved' && (
            <p className="text-[10px] text-indigo-300/60 font-medium">{tr.table_reserved}</p>
          )}
        </>
      )}
    </motion.button>
  )
})

// ── System / Connection Check button ─────────────────────────
// Hard-refreshes the dashboard while verifying the database connection,
// auth session and live-data revalidation before reloading the page.
function SystemCheckButton({
  restaurantId,
  wrapperClassName,
  buttonClassName,
}: {
  restaurantId: string | null
  wrapperClassName?: string
  buttonClassName?: string
}) {
  const { t: tr } = useLanguage()
  const [state, setState] = useState<'idle' | 'checking' | 'ok' | 'error'>('idle')
  const [open, setOpen] = useState(false)
  const [checks, setChecks] = useState<{
    db: boolean
    auth: boolean
    realtime: boolean
    latencyMs: number
    net: string
  } | null>(null)
  const [errMsg, setErrMsg] = useState('')

  // The browser can't read the Wi-Fi SSID (privacy), but the Network
  // Information API exposes the link type / speed where supported.
  const describeNetwork = (): string => {
    if (typeof navigator === 'undefined') return ''
    if (!navigator.onLine) return 'offline'
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const c = (navigator as any).connection || (navigator as any).mozConnection || (navigator as any).webkitConnection
    if (!c) return 'online'
    const parts: string[] = []
    if (c.type && c.type !== 'unknown' && c.type !== 'other') parts.push(String(c.type))
    if (c.effectiveType) parts.push(String(c.effectiveType))
    if (typeof c.downlink === 'number' && c.downlink > 0) parts.push(`${c.downlink} Mbps`)
    return parts.length ? parts.join(' · ') : 'online'
  }

  const run = async () => {
    if (state === 'checking') return
    setState('checking')
    setOpen(true)
    setErrMsg('')
    setChecks(null)
    const supabase = createClient()
    const t0 = performance.now()
    try {
      const [dbRes, sessRes] = await Promise.all([
        supabase
          .from('restaurants')
          .select('id')
          .eq('id', restaurantId ?? '')
          .limit(1),
        supabase.auth.getSession(),
      ])
      const latencyMs = Math.round(performance.now() - t0)
      const db = !dbRes.error && Array.isArray(dbRes.data)
      // A session is either a Supabase auth session OR the local owner / PIN-staff
      // session this POS uses — the latter has no Supabase token by design.
      const localSession =
        typeof window !== 'undefined' &&
        !!(localStorage.getItem('owner_session') || localStorage.getItem('pos_staff_id'))
      const auth = !!sessRes.data?.session || localSession

      if (!db) {
        setChecks({ db: false, auth, realtime: false, latencyMs, net: describeNetwork() })
        setErrMsg(dbRes.error?.message ?? 'Database query failed')
        setState('error')
        return
      }

      // Revalidate every SWR cache (tables, orders, counts, …)
      let realtime = true
      try {
        await swrMutate(() => true, undefined, { revalidate: true })
      } catch {
        realtime = false
      }

      setChecks({ db, auth, realtime, latencyMs, net: describeNetwork() })
      // The database is what "connection" means here — reload whenever it and
      // live data are healthy; the session row is informational only.
      const healthy = db && realtime
      setState(healthy ? 'ok' : 'error')
      if (healthy) {
        setTimeout(() => window.location.reload(), 900)
      }
    } catch (e) {
      setErrMsg(e instanceof Error ? e.message : 'Check failed')
      setState('error')
    }
  }

  const tone =
    state === 'ok'
      ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400'
      : state === 'error'
        ? 'bg-rose-500/15 border-rose-500/40 text-rose-400'
        : state === 'checking'
          ? 'bg-sky-500/15 border-sky-500/40 text-sky-400'
          : 'bg-white/5 border-white/10 text-white/40 hover:text-white/70 hover:bg-white/10'

  const Line = ({ ok, icon: Icon, label }: { ok: boolean; icon: typeof Database; label: string }) => (
    <div className="flex items-center justify-between gap-3 px-3 py-2">
      <span className="flex items-center gap-2 text-xs text-white/70">
        <Icon className="w-3.5 h-3.5 text-white/40" />
        {label}
      </span>
      {ok ? <Check className="w-4 h-4 text-emerald-400" /> : <XIcon className="w-4 h-4 text-rose-400" />}
    </div>
  )

  return (
    <div className={cn('relative', wrapperClassName)}>
      <button
        onClick={run}
        title={tr.hc_check}
        className={cn(
          'flex items-center justify-center rounded-xl border transition-all active:scale-95 shrink-0',
          tone,
          buttonClassName,
        )}
      >
        <RefreshCw
          className={cn('w-[18px] h-[18px] lg:w-[26px] lg:h-[26px]', state === 'checking' && 'animate-spin')}
        />
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="absolute top-full mt-2 right-0 z-50 w-60 rounded-2xl border border-white/12 bg-[#0d1120] shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-3 py-2.5 border-b border-white/8">
              <span className="text-[11px] font-bold text-white/40 uppercase tracking-widest">{tr.hc_title}</span>
              <span
                className={cn(
                  'text-[11px] font-semibold',
                  state === 'ok' ? 'text-emerald-400' : state === 'error' ? 'text-rose-400' : 'text-sky-400',
                )}
              >
                {state === 'checking'
                  ? tr.hc_checking
                  : state === 'ok'
                    ? tr.hc_ok
                    : state === 'error'
                      ? tr.hc_fail
                      : ''}
              </span>
            </div>

            {state === 'checking' && !checks && (
              <div className="flex items-center justify-center py-6">
                <Loader2 className="w-5 h-5 text-sky-400 animate-spin" />
              </div>
            )}

            {checks && (
              <div className="divide-y divide-white/5">
                <Line ok={checks.db} icon={Database} label={tr.hc_db} />
                <Line ok={checks.auth} icon={KeyRound} label={tr.hc_auth} />
                <Line ok={checks.realtime} icon={Wifi} label={tr.hc_realtime} />
                <div className="flex items-center justify-between gap-2 px-3 py-2 text-[10px] text-white/30">
                  <span className="flex items-center gap-1.5 uppercase tracking-wide truncate">
                    <Wifi className="w-3 h-3 shrink-0" />
                    {checks.net || '—'}
                  </span>
                  <span className="tabular-nums shrink-0">{checks.latencyMs} ms</span>
                </div>
              </div>
            )}

            {errMsg && (
              <p className="px-3 py-2 text-[11px] text-rose-300 border-t border-white/8 break-words">{errMsg}</p>
            )}

            {state === 'ok' && (
              <p className="px-3 py-2 text-[11px] text-white/40 border-t border-white/8">{tr.hc_reloading}</p>
            )}
          </div>
        </>
      )}
    </div>
  )
}

export default function TablesPage() {
  const router = useRouter()
  const { symbol: cur, formatPrice } = useDefaultCurrency()
  const { can, staffName, roleName, isPinStaff, isOwner, permissions, loading: permsLoading } = usePermissions()

  // Redirect PIN staff who can't access dine-in to their allowed home
  useEffect(() => {
    if (permsLoading || isOwner) return
    if (!can('dashboard.access')) router.replace(getStaffHome(permissions))
  }, [permsLoading, isOwner, permissions, can, router])

  // Read restaurantId once at init so SWR can start immediately (before fetchOrders runs)
  const [cachedRestaurantId] = useState<string | null>(() =>
    typeof window !== 'undefined' ? localStorage.getItem('restaurant_id') : null,
  )

  // SWR: tables with live status (occupied/reserved/available) — instant on return navigation
  const { data: swrData } = useDashboardTables(cachedRestaurantId)
  // Shared restaurant row (name/logo/settings/menu_slug) — one round-trip per session
  const { restaurant } = useRestaurant(cachedRestaurantId)

  // Auto-register this device for push (new delivery/guest orders, waiter calls)
  // on the native Cashier APK, instead of relying on someone remembering to flip
  // the manual toggle in Settings → Preference. Browser/desktop dashboard users
  // are untouched — they keep the manual opt-in there.
  const [isNativeCashier, setIsNativeCashier] = useState(false)
  useEffect(() => {
    isCapacitorNative().then(setIsNativeCashier)
  }, [])
  const { status: cashierPushStatus, subscribe: subscribeCashierPush } = useWebPush(cachedRestaurantId)
  useEffect(() => {
    if (isNativeCashier && cachedRestaurantId && cashierPushStatus === 'unsubscribed') subscribeCashierPush()
  }, [isNativeCashier, cachedRestaurantId, cashierPushStatus, subscribeCashierPush])

  const [filter, setFilter] = useState<TableStatus | 'all'>('all')
  const [groupFilter, setGroupFilter] = useState<string | 'all'>('all')
  const [selectedTable, setSelectedTable] = useState<Table | null>(null)
  const [guestTable, setGuestTable] = useState<Table | null>(null)
  const [reservationDetail, setReservationDetail] = useState<{
    id: string
    guest_name: string
    guest_phone: string | null
    party_size: number
    date: string
    time: string
    note: string | null
    status: string
  } | null>(null)
  const [moveTableSource, setMoveTableSource] = useState<Table | null>(null)
  const [mergeTableSource, setMergeTableSource] = useState<Table | null>(null)
  const [arranging, setArranging] = useState(false)
  const [layoutDraft, setLayoutDraft] = useState<Record<string, FloorPos>>({})
  const [shapeDraft, setShapeDraft] = useState<Record<string, TableShape>>({})
  const [elementsDraft, setElementsDraft] = useState<FloorElement[]>([])
  const [floorSelected, setFloorSelected] = useState<string | null>(null)
  const [savingLayout, setSavingLayout] = useState(false)
  const [layoutError, setLayoutError] = useState<string | null>(null)
  const [confirmReset, setConfirmReset] = useState(false)
  const tablesAreaRef = useRef<HTMLDivElement>(null)
  const [printBillTable, setPrintBillTable] = useState<Table | null>(null)
  const [time, setTime] = useState(new Date())
  const [pendingCount, setPendingCount] = useState(0)
  const [deliveryCount, setDeliveryCount] = useState(0)
  const [guestPendingCount, setGuestPendingCount] = useState(0)
  const [waiterCalls, setWaiterCalls] = useState<WaiterCall[]>([])
  const [showWaiterPanel, setShowWaiterPanel] = useState(false)
  const [showLangPicker, setShowLangPicker] = useState(false)
  const [showDailySales, setShowDailySales] = useState(false)
  const { lang, setLang, t: tr } = useLanguage()
  const alertIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const waiterAlertIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const soundsEnabledRef = useRef(true)
  const alertRepeatMsRef = useRef(30000)
  const alertSoundRef = useRef('classic')

  const audioCtxRef = useRef<AudioContext | null>(null)

  // ── Derived (no extra state needed) ─────────────────────────────
  const settings = (restaurant?.settings ?? {}) as Record<string, unknown>
  const groups = (swrData?.groups ?? []) as TableGroup[]
  const showDeliveryButton = settings.show_delivery_button !== false
  const showTakeoutButton = settings.show_takeout_button !== false
  const tableDesign = (settings.table_design as TableDesign) || 'glass'
  const navButtonStyle = (settings.nav_button_style as string) || 'glass'
  const primaryColorHex = (settings.primary_color as string) || '#f59e0b'
  const VIBRANT_BTN: Record<string, string> = {
    reports: '#f59e0b',
    audit: '#6366f1',
    staff: '#10b981',
    kds: '#f97316',
    guests: '#8b5cf6',
    language: '#06b6d4',
  }
  const navBtnBase: React.CSSProperties =
    navButtonStyle === 'neon'
      ? {
          background: 'var(--app-well, rgba(0,0,0,0.40))',
          border: `1px solid ${hexAlpha(primaryColorHex, 0.68)}`,
          color: primaryColorHex,
          boxShadow: `0 0 10px ${hexAlpha(primaryColorHex, 0.26)}`,
        }
      : navButtonStyle === 'crystal'
        ? {
            background: 'linear-gradient(135deg, rgb(var(--ov) / 0.13) 0%, rgb(var(--ov) / 0.05) 100%)',
            border: '1px solid rgb(var(--ov) / 0.22)',
            color: 'color-mix(in srgb, var(--app-text, #ffffff) 75%, transparent)',
          }
        : {}
  const navBtn = (key: string): React.CSSProperties => {
    if (navButtonStyle === 'vibrant') {
      const c = VIBRANT_BTN[key] || '#f59e0b'
      return { background: c, border: `1px solid ${c}`, color: 'white', boxShadow: `0 4px 14px ${hexAlpha(c, 0.4)}` }
    }
    return navBtnBase
  }
  const navBtnCn =
    navButtonStyle === 'glass'
      ? 'bg-white/5 border border-white/10 text-white/40 hover:text-white/70 hover:bg-white/10'
      : 'hover:brightness-110'

  // Set group filter to first group on initial SWR data arrival
  useEffect(() => {
    if (groups.length > 0) setGroupFilter(f => (f === 'all' ? groups[0].id : f))
  }, [groups]) // eslint-disable-line react-hooks/exhaustive-deps

  // Sync sound/alert settings from restaurant config
  useEffect(() => {
    if (!restaurant?.settings) return
    const rs = restaurant.settings as Record<string, unknown>
    soundsEnabledRef.current = rs.sounds_enabled !== false
    alertRepeatMsRef.current = Number(rs.alert_repeat_seconds ?? 30) * 1000
    alertSoundRef.current = (rs.alert_sound as string) || 'classic'
  }, [restaurant?.settings]) // eslint-disable-line react-hooks/exhaustive-deps

  // Unlock AudioContext on first user interaction (browser autoplay policy)
  useEffect(() => {
    const unlock = () => {
      if (!audioCtxRef.current) {
        try {
          audioCtxRef.current = new AudioContext()
        } catch {
          return
        }
      }
      if (audioCtxRef.current.state !== 'running') audioCtxRef.current.resume().catch(() => {})
    }
    document.addEventListener('click', unlock)
    document.addEventListener('touchstart', unlock)
    return () => {
      document.removeEventListener('click', unlock)
      document.removeEventListener('touchstart', unlock)
    }
  }, [])

  const playNewOrderAlert = useCallback(() => {
    if (!soundsEnabledRef.current) return
    if (!audioCtxRef.current) {
      try {
        audioCtxRef.current = new AudioContext()
      } catch {
        return
      }
    }
    const ctx = audioCtxRef.current
    const play = () => {
      const s = alertSoundRef.current
      if (s === 'chime') {
        ;[440, 554, 659, 880].forEach((freq, i) => {
          const t = ctx.currentTime + i * 0.18
          const o = ctx.createOscillator()
          const g = ctx.createGain()
          o.connect(g)
          g.connect(ctx.destination)
          o.type = 'sine'
          o.frequency.setValueAtTime(freq, t)
          g.gain.setValueAtTime(0.38, t)
          g.gain.exponentialRampToValueAtTime(0.001, t + 0.38)
          o.start(t)
          o.stop(t + 0.38)
        })
      } else if (s === 'bell') {
        ;[660, 880].forEach((freq, i) => {
          const t = ctx.currentTime + i * 0.5
          const o = ctx.createOscillator()
          const g = ctx.createGain()
          o.connect(g)
          g.connect(ctx.destination)
          o.type = 'triangle'
          o.frequency.setValueAtTime(freq, t)
          g.gain.setValueAtTime(0.6, t)
          g.gain.exponentialRampToValueAtTime(0.001, t + 0.9)
          o.start(t)
          o.stop(t + 0.9)
        })
      } else if (s === 'buzz') {
        ;[900, 900, 900].forEach((freq, i) => {
          const t = ctx.currentTime + i * 0.14
          const o = ctx.createOscillator()
          const g = ctx.createGain()
          o.connect(g)
          g.connect(ctx.destination)
          o.type = 'square'
          o.frequency.setValueAtTime(freq, t)
          g.gain.setValueAtTime(0.25, t)
          g.gain.exponentialRampToValueAtTime(0.001, t + 0.09)
          o.start(t)
          o.stop(t + 0.09)
        })
      } else {
        // classic — three ascending beeps
        ;[520, 660, 800].forEach((freq, i) => {
          const t = ctx.currentTime + i * 0.25
          const o = ctx.createOscillator()
          const g = ctx.createGain()
          o.connect(g)
          g.connect(ctx.destination)
          o.type = 'sine'
          o.frequency.setValueAtTime(freq, t)
          g.gain.setValueAtTime(0.5, t)
          g.gain.exponentialRampToValueAtTime(0.001, t + 0.22)
          o.start(t)
          o.stop(t + 0.22)
        })
      }
    }
    ctx.state === 'running'
      ? play()
      : ctx
          .resume()
          .then(play)
          .catch(() => {})
  }, [])

  const playWaiterAlert = useCallback(() => {
    if (!soundsEnabledRef.current) return
    if (!audioCtxRef.current) {
      try {
        audioCtxRef.current = new AudioContext()
      } catch {
        return
      }
    }
    const ctx = audioCtxRef.current
    const play = () => {
      const s = alertSoundRef.current
      if (s === 'chime') {
        ;[659, 880, 659].forEach((freq, i) => {
          const t = ctx.currentTime + i * 0.2
          const o = ctx.createOscillator()
          const g = ctx.createGain()
          o.connect(g)
          g.connect(ctx.destination)
          o.type = 'sine'
          o.frequency.setValueAtTime(freq, t)
          g.gain.setValueAtTime(0.35, t)
          g.gain.exponentialRampToValueAtTime(0.001, t + 0.32)
          o.start(t)
          o.stop(t + 0.32)
        })
      } else if (s === 'bell') {
        const t = ctx.currentTime
        const o = ctx.createOscillator()
        const g = ctx.createGain()
        o.connect(g)
        g.connect(ctx.destination)
        o.type = 'triangle'
        o.frequency.setValueAtTime(440, t)
        g.gain.setValueAtTime(0.65, t)
        g.gain.exponentialRampToValueAtTime(0.001, t + 1.0)
        o.start(t)
        o.stop(t + 1.0)
      } else if (s === 'buzz') {
        ;[1000, 1000, 1000, 1000].forEach((freq, i) => {
          const t = ctx.currentTime + i * 0.12
          const o = ctx.createOscillator()
          const g = ctx.createGain()
          o.connect(g)
          g.connect(ctx.destination)
          o.type = 'square'
          o.frequency.setValueAtTime(freq, t)
          g.gain.setValueAtTime(0.28, t)
          g.gain.exponentialRampToValueAtTime(0.001, t + 0.08)
          o.start(t)
          o.stop(t + 0.08)
        })
      } else {
        // classic — two descending chimes
        ;[880, 660].forEach((freq, i) => {
          const t = ctx.currentTime + i * 0.3
          const o = ctx.createOscillator()
          const g = ctx.createGain()
          o.connect(g)
          g.connect(ctx.destination)
          o.type = 'triangle'
          o.frequency.setValueAtTime(freq, t)
          g.gain.setValueAtTime(0.45, t)
          g.gain.exponentialRampToValueAtTime(0.001, t + 0.4)
          o.start(t)
          o.stop(t + 0.4)
        })
      }
    }
    ctx.state === 'running'
      ? play()
      : ctx
          .resume()
          .then(play)
          .catch(() => {})
  }, [])

  // Only the badge counts + waiter calls live here now. Table status
  // (occupied/reserved/available) is owned entirely by useDashboardTables'
  // SWR fetcher — no more duplicate orders/reservations/order_items waterfall.
  const fetchOrders = useCallback(async () => {
    const supabase = createClient()
    const storedId = typeof window !== 'undefined' ? localStorage.getItem('restaurant_id') : null
    if (!storedId) return

    const [{ count: pendingCnt }, { count: deliveryCnt }, guestPendingRes, { data: waiterCallsData }] =
      await Promise.all([
        supabase
          .from('order_items')
          .select('id, orders!inner(source, restaurant_id)', { count: 'exact', head: true })
          .eq('status', 'pending')
          .eq('orders.restaurant_id', storedId)
          .not('orders.source', 'eq', 'delivery'),
        supabase
          .from('delivery_orders')
          .select('id', { count: 'exact', head: true })
          .eq('restaurant_id', storedId)
          .eq('status', 'pending'),
        supabase
          .from('order_items')
          .select('id, orders!inner(source, restaurant_id)', { count: 'exact', head: true })
          .eq('status', 'pending')
          .eq('orders.restaurant_id', storedId)
          .eq('orders.source', 'guest'),
        supabase
          .from('waiter_calls')
          .select('id, table_number, table_name, created_at')
          .eq('restaurant_id', storedId)
          .eq('status', 'pending')
          .order('created_at'),
      ])

    const pendingCalls = (waiterCallsData ?? []) as WaiterCall[]
    setWaiterCalls(pendingCalls)
    if (pendingCalls.length > 0) {
      setShowWaiterPanel(true)
      playWaiterAlert()
    }
    setPendingCount(pendingCnt ?? 0)
    setDeliveryCount(deliveryCnt ?? 0)
    setGuestPendingCount(guestPendingRes?.count ?? 0)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const t = setInterval(() => setTime(new Date()), 1000)
    return () => clearInterval(t)
  }, [])

  // Repeat alert while there are unconfirmed delivery or guest orders
  useEffect(() => {
    const unconfirmed = deliveryCount + guestPendingCount
    if (unconfirmed > 0) {
      if (alertIntervalRef.current) clearInterval(alertIntervalRef.current)
      alertIntervalRef.current = setInterval(() => {
        playNewOrderAlert()
      }, alertRepeatMsRef.current)
    } else {
      if (alertIntervalRef.current) {
        clearInterval(alertIntervalRef.current)
        alertIntervalRef.current = null
      }
    }
    return () => {
      if (alertIntervalRef.current) {
        clearInterval(alertIntervalRef.current)
        alertIntervalRef.current = null
      }
    }
  }, [deliveryCount, guestPendingCount, playNewOrderAlert])

  // Repeat waiter alert while there are unacknowledged calls
  useEffect(() => {
    if (waiterCalls.length > 0) {
      if (waiterAlertIntervalRef.current) clearInterval(waiterAlertIntervalRef.current)
      waiterAlertIntervalRef.current = setInterval(() => {
        playWaiterAlert()
      }, alertRepeatMsRef.current)
    } else {
      if (waiterAlertIntervalRef.current) {
        clearInterval(waiterAlertIntervalRef.current)
        waiterAlertIntervalRef.current = null
      }
    }
    return () => {
      if (waiterAlertIntervalRef.current) {
        clearInterval(waiterAlertIntervalRef.current)
        waiterAlertIntervalRef.current = null
      }
    }
  }, [waiterCalls.length, playWaiterAlert]) // eslint-disable-line react-hooks/exhaustive-deps

  const fetchRef = useRef(fetchOrders)
  useEffect(() => {
    fetchRef.current = fetchOrders
  }, [fetchOrders])

  useEffect(() => {
    // Revalidate the table grid (SWR) + refresh the badge counts together.
    const refresh = () => {
      const storedId = typeof window !== 'undefined' ? localStorage.getItem('restaurant_id') : null
      if (storedId) swrMutate(SWR_KEY(storedId))
      fetchRef.current()
    }

    fetchRef.current()
    const onVisible = () => {
      if (document.visibilityState === 'visible') refresh()
    }
    const onFocus = () => refresh()
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', onFocus)

    const supabase = createClient()
    const channel = supabase
      .channel('dashboard-tables')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, payload => {
        // Play alert sound when a new delivery or guest order arrives
        if (payload.eventType === 'INSERT') {
          const row = payload.new as { source?: string }
          if (row.source === 'delivery' || row.source === 'guest') {
            playNewOrderAlert()
          }
        }
        refresh()
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'order_items' }, () => refresh())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tables' }, () => refresh())
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'waiter_calls' }, payload => {
        const row = payload.new as WaiterCall & { restaurant_id?: string }
        const storedId = typeof window !== 'undefined' ? localStorage.getItem('restaurant_id') : null
        if (!storedId || row.restaurant_id !== storedId) return
        playWaiterAlert()
        setWaiterCalls(prev => [
          ...prev,
          { id: row.id, table_number: row.table_number, table_name: row.table_name, created_at: row.created_at },
        ])
        setShowWaiterPanel(true)
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'waiter_calls' }, () => refresh())
      .subscribe(refetchOnRejoin(refresh))

    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', onFocus)
      supabase.removeChannel(channel)
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Tables come straight from SWR — status already computed in the hook
  const tables = (swrData?.tables ?? []) as Table[]

  const openOrder = (table: Table, opts?: { guests?: number; screen?: 'payment' }) => {
    const params = new URLSearchParams()
    if (opts?.guests) params.set('guests', String(opts.guests))
    if (opts?.screen) params.set('screen', opts.screen)
    const qs = params.toString()
    router.push(`/dashboard/order/${table.number}${qs ? `?${qs}` : ''}`)
  }

  const filtered = tables.filter(
    t => (filter === 'all' || t.status === filter) && (groupFilter === 'all' || t.group_id === groupFilter),
  )

  const counts = {
    available: tables.filter(t => t.status === 'available').length,
    occupied: tables.filter(t => t.status === 'occupied').length,
    reserved: tables.filter(t => t.status === 'reserved').length,
    dirty: tables.filter(t => t.status === 'dirty').length,
  }

  const handleSelect = useCallback(
    async (t: Table) => {
      if (t.status === 'reserved') {
        const supabase = createClient()
        const today = new Date().toISOString().slice(0, 10)
        const { data } = await supabase
          .from('reservations')
          .select('id,guest_name,guest_phone,party_size,date,time,note,status')
          .eq('table_id', t.id)
          .eq('date', today)
          .in('status', ['pending', 'confirmed'])
          .order('time')
          .limit(1)
          .maybeSingle()
        if (data) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          setReservationDetail(data as any)
          return
        }
      }
      if (t.status === 'available' || t.status === 'reserved') setGuestTable(t)
      // Tapping an open table goes straight to its order; long-press opens the sheet.
      else if (t.status === 'occupied' || t.status === 'bill_requested') router.push(`/dashboard/order/${t.number}`)
      else setSelectedTable(t)
    },
    [setReservationDetail, setGuestTable, setSelectedTable, router],
  )

  // Long-press on an open table shows the detail sheet (with Move/Merge);
  // on any other table it behaves like a normal tap.
  const handleLongPress = useCallback(
    (t: Table) => {
      if (t.status === 'occupied' || t.status === 'bill_requested') setSelectedTable(t)
      else handleSelect(t)
    },
    [handleSelect],
  )

  // ── Floor plan ──
  // A plan belongs to one area, so it applies when there are no groups or one
  // group is shown; "all groups" keeps the grid so separate plans don't overlap.
  const canArrange = isOwner || can('dashboard.btn_settings')
  const floorScope = groups.length === 0 || groupFilter !== 'all'
  const scopeTables = tables.filter(t => groupFilter === 'all' || t.group_id === groupFilter)
  const savedPositions: Record<string, FloorPos> = {}
  for (const t of scopeTables) if (t.posX != null && t.posY != null) savedPositions[t.id] = { x: t.posX, y: t.posY }
  const scopeGroupId = groupFilter === 'all' ? null : groupFilter
  const scopeElements = ((swrData?.floorElements ?? []) as FloorElement[]).filter(
    e => (e.group_id ?? null) === scopeGroupId,
  )
  const floorActive = floorScope && (arranging || Object.keys(savedPositions).length > 0 || scopeElements.length > 0)

  const startArranging = () => {
    // Seed the draft from what is on screen — saved spots, or else the grid as
    // it is laid out right now — so nothing jumps when arranging starts.
    let draft: Record<string, FloorPos> = { ...savedPositions }
    const area = tablesAreaRef.current
    if (area && Object.keys(draft).length === 0) {
      area.querySelectorAll<HTMLElement>('[data-table-id]').forEach(el => {
        draft[el.dataset.tableId!] = { x: snapFloor(el.offsetLeft), y: snapFloor(el.offsetTop) }
      })
    }
    draft = placeUnpositioned(scopeTables, draft, area?.clientWidth || 800)
    setFilter('all')
    setLayoutDraft(draft)
    setShapeDraft({})
    setElementsDraft(scopeElements)
    setFloorSelected(null)
    setLayoutError(null)
    setConfirmReset(false)
    setArranging(true)
  }

  const cancelArranging = () => {
    setArranging(false)
    setFloorSelected(null)
    setConfirmReset(false)
    setLayoutError(null)
  }

  // New decor goes below everything already on the plan, then gets selected.
  const addFloorElement = (kind: FloorElementKind) => {
    const meta = FLOOR_ELEMENT_META[kind]
    const bottom = Math.max(
      0,
      ...Object.values(layoutDraft).map(p => p.y + 170), // 170 ≈ tallest table card
      ...elementsDraft.map(e => e.y + e.h),
    )
    const el: FloorElement = {
      id: crypto.randomUUID(),
      group_id: scopeGroupId,
      kind,
      x: FLOOR_PAD,
      y: snapFloor(bottom + 20),
      w: meta.w,
      h: meta.h,
      rot: 0,
    }
    setElementsDraft(d => [...d, el])
    setFloorSelected(`el:${el.id}`)
  }

  // While arranging, cards show the drafted shape so the change is visible before saving.
  const floorTables = arranging
    ? filtered.map(t => (shapeDraft[t.id] && shapeDraft[t.id] !== t.shape ? { ...t, shape: shapeDraft[t.id] } : t))
    : filtered

  const saveLayout = async () => {
    setSavingLayout(true)
    setLayoutError(null)
    const supabase = createClient()
    const changed = scopeTables.filter(t => {
      const p = layoutDraft[t.id],
        shape = shapeDraft[t.id]
      return (p && (p.x !== t.posX || p.y !== t.posY)) || (shape && shape !== t.shape)
    })
    const savedDecor = new Map(scopeElements.map(e => [e.id, e]))
    const decorUpserts = elementsDraft.filter(d => {
      const saved = savedDecor.get(d.id)
      return !saved || saved.x !== d.x || saved.y !== d.y || saved.w !== d.w || saved.h !== d.h || saved.rot !== d.rot
    })
    const decorRemoved = scopeElements.filter(e => !elementsDraft.some(d => d.id === e.id))
    const results = await Promise.all([
      ...changed.map(t => {
        const p = layoutDraft[t.id],
          shape = shapeDraft[t.id]
        return supabase
          .from('tables')
          .update({
            ...(p ? { pos_x: p.x, pos_y: p.y } : {}),
            ...(shape && shape !== t.shape ? { shape: SHAPE_DB[shape] } : {}),
          })
          .eq('id', t.id)
      }),
      ...(decorUpserts.length
        ? [supabase.from('floor_elements').upsert(decorUpserts.map(e => ({ ...e, restaurant_id: cachedRestaurantId })))]
        : []),
      ...(decorRemoved.length
        ? [
            supabase
              .from('floor_elements')
              .delete()
              .in(
                'id',
                decorRemoved.map(e => e.id),
              ),
          ]
        : []),
    ])
    if (results.some(r => r.error)) {
      setSavingLayout(false)
      setLayoutError(tr.dash_arrange_error)
      return
    }
    await swrMutate(SWR_KEY(cachedRestaurantId!))
    setSavingLayout(false)
    setFloorSelected(null)
    setArranging(false)
  }

  // Two taps: the first arms the button, the second wipes this area's plan.
  const resetLayout = async () => {
    if (!confirmReset) {
      setConfirmReset(true)
      return
    }
    setSavingLayout(true)
    setLayoutError(null)
    const supabase = createClient()
    const { error } = await supabase
      .from('tables')
      .update({ pos_x: null, pos_y: null })
      .in(
        'id',
        scopeTables.map(t => t.id),
      )
    const { error: decorError } = scopeElements.length
      ? await supabase
          .from('floor_elements')
          .delete()
          .in(
            'id',
            scopeElements.map(e => e.id),
          )
      : { error: null }
    setConfirmReset(false)
    if (error || decorError) {
      setSavingLayout(false)
      setLayoutError(tr.dash_arrange_error)
      return
    }
    await swrMutate(SWR_KEY(cachedRestaurantId!))
    setSavingLayout(false)
    setFloorSelected(null)
    setArranging(false)
  }

  return (
    <div className="min-h-screen flex flex-col" style={{ background: 'var(--app-bg, #022658)' }}>
      {/* Fixed top bar */}
      <header
        className="sticky top-0 z-30 border-b border-white/8 backdrop-blur-2xl"
        style={{ background: 'var(--app-anchor-80, rgba(2,38,88,0.8))' }}
      >
        <div className="flex items-center justify-between px-2 sm:px-5 py-2 sm:py-3">
          {/* Left: restaurant + user */}
          <div className="flex items-center gap-2 sm:gap-3">
            <div className="relative w-10 h-10 sm:w-14 sm:h-14 rounded-lg sm:rounded-xl bg-gradient-to-br from-amber-400 to-orange-500 flex items-center justify-center shadow-lg shadow-amber-500/30 shrink-0 overflow-hidden">
              {restaurant?.logo_url ? (
                <Image src={restaurant.logo_url} alt="logo" fill sizes="56px" className="object-cover" />
              ) : (
                <ChefHat className="w-5 h-5 lg:w-[26px] lg:h-[26px] text-white" />
              )}
            </div>
            <div className="min-w-0">
              <p className="text-[11px] sm:text-sm font-bold text-white leading-none truncate max-w-[70px] sm:max-w-none">
                {restaurant?.name ?? '...'}
              </p>
              <p className="hidden sm:block text-xs text-white/30 mt-0.5">Click Group</p>
              <p className="hidden sm:block text-[9px] text-white/20 leading-none mt-0.5">Powered by</p>
            </div>
            {can('dashboard.btn_inventory_bell') && <InventoryNotificationBell restaurantId={cachedRestaurantId} />}
          </div>

          {/* Center: clock */}
          <div className="text-center shrink-0">
            <p className="text-sm sm:text-xl font-bold text-white tabular-nums">
              {time.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: true })}
            </p>
            <p className="hidden sm:block text-xs text-white/25 tabular-nums">
              {time.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}
            </p>
          </div>

          {/* Right: actions */}
          <div className="flex items-center gap-1 sm:gap-2">
            {/* Staff name badge when PIN logged in */}
            {isPinStaff && staffName && (
              <div className="hidden lg:flex items-center gap-2 px-3 py-1.5 rounded-xl bg-amber-500/10 border border-amber-500/20">
                <div className="w-5 h-5 rounded-full bg-amber-500/30 flex items-center justify-center text-[10px] font-bold text-amber-300">
                  {staffName[0]}
                </div>
                <span className="text-xs font-medium text-amber-300/80 max-w-[80px] truncate">{staffName}</span>
                {roleName && <span className="text-[10px] text-white/30 truncate max-w-[60px]">· {roleName}</span>}
              </div>
            )}
            <div className="hidden lg:flex flex-col items-center gap-1">
              <SystemCheckButton restaurantId={cachedRestaurantId} buttonClassName="w-14 h-14" />
              <span className="text-[10px] font-medium text-white/40">{tr.dnav_check}</span>
            </div>
            {can('dashboard.btn_print_queue') && (
              <div className="hidden lg:flex flex-col items-center gap-1">
                <PrintQueueButton buttonClassName="w-14 h-14" />
                <span className="text-[10px] font-medium text-white/40">{tr.dnav_print}</span>
              </div>
            )}
            {(isOwner || can('dashboard.btn_audit_log')) && (
              <Link
                href="/dashboard/settings/audit-log"
                title={tr.dnav_audit}
                className="hidden lg:flex flex-col items-center gap-1"
              >
                <span
                  className={cn(
                    'w-14 h-14 rounded-xl flex items-center justify-center transition-all active:scale-95',
                    navBtnCn,
                  )}
                  style={navBtn('audit')}
                >
                  <Shield size={26} />
                </span>
                <span className="text-[10px] font-medium text-white/40">{tr.dnav_audit}</span>
              </Link>
            )}
            {can('dashboard.btn_waiter') && (
              <button
                onClick={() => setShowWaiterPanel(p => !p)}
                className="hidden lg:flex flex-col items-center gap-1 active:scale-95 transition-all shrink-0"
                title={tr.dnav_waiter}
              >
                <span
                  className={cn(
                    'relative w-14 h-14 rounded-xl border flex items-center justify-center',
                    waiterCalls.length > 0
                      ? 'bg-violet-500/15 border-violet-500/40 text-violet-400 hover:bg-violet-500/25 animate-pulse'
                      : 'bg-white/5 border-white/10 text-white/40 hover:text-white/70 hover:bg-white/10',
                  )}
                >
                  <BellRing className="w-[26px] h-[26px]" />
                  {waiterCalls.length > 0 && (
                    <span className="absolute -top-1 -right-1 min-w-[22px] h-[22px] rounded-full bg-violet-500 text-white text-xs font-bold flex items-center justify-center px-1 shadow-lg shadow-violet-500/40">
                      {waiterCalls.length > 99 ? '99+' : waiterCalls.length}
                    </span>
                  )}
                </span>
                <span className="text-[10px] font-medium text-white/40">{tr.dnav_waiter}</span>
              </button>
            )}
            {can('dashboard.btn_kds') && (
              <Link href="/dashboard/kds" className="hidden lg:flex flex-col items-center gap-1" title={tr.nav_kitchen}>
                <span
                  className={cn(
                    'w-14 h-14 rounded-xl flex items-center justify-center transition-all active:scale-95',
                    navBtnCn,
                  )}
                  style={navBtn('kds')}
                >
                  <ChefHat size={26} />
                </span>
                <span className="text-[10px] font-medium text-white/40">{tr.nav_kitchen}</span>
              </Link>
            )}
            {can('dashboard.cfd') && restaurant?.menu_slug && (
              <button
                onClick={() =>
                  window.open(
                    `/cfd/${restaurant.menu_slug}`,
                    'CFD',
                    'width=1024,height=768,menubar=no,toolbar=no,location=no,status=no',
                  )
                }
                className="hidden lg:flex flex-col items-center gap-1 active:scale-95 transition-all"
                title={tr.ord_cfd}
              >
                <span className="w-14 h-14 rounded-xl bg-blue-500/10 border border-blue-500/20 flex items-center justify-center text-blue-400 hover:bg-blue-500/20 hover:border-blue-500/40 transition-all">
                  <Monitor size={26} />
                </span>
                <span className="text-[10px] font-medium text-white/40">{tr.ord_cfd}</span>
              </button>
            )}
            {can('dashboard.btn_guests') && (
              <Link
                href="/dashboard/guests"
                className="hidden lg:flex flex-col items-center gap-1"
                title={tr.dnav_guests}
              >
                <span
                  className={cn(
                    'w-14 h-14 rounded-xl flex items-center justify-center transition-all active:scale-95',
                    navBtnCn,
                  )}
                  style={navBtn('guests')}
                >
                  <Users size={26} />
                </span>
                <span className="text-[10px] font-medium text-white/40">{tr.dnav_guests}</span>
              </Link>
            )}
            {/* Language picker */}
            {can('dashboard.btn_language') && (
              <div className="relative hidden lg:flex flex-col items-center gap-1">
                <button
                  onClick={() => setShowLangPicker(v => !v)}
                  className={cn(
                    'w-14 h-14 rounded-xl flex items-center justify-center transition-all active:scale-95 shrink-0',
                    navBtnCn,
                  )}
                  style={navBtn('language')}
                  title={tr.language}
                >
                  <Globe className="w-[26px] h-[26px]" />
                </button>
                <span className="text-[10px] font-medium text-white/40">{tr.language}</span>
                {showLangPicker && (
                  <div className="absolute top-full mt-2 right-0 w-44 rounded-2xl border border-white/12 bg-[#0d1120] shadow-2xl overflow-hidden z-50">
                    <p className="px-4 py-2.5 text-[10px] font-bold text-white/30 uppercase tracking-widest border-b border-white/8">
                      Language
                    </p>
                    {(Object.entries(LANG_META) as [Lang, (typeof LANG_META)[Lang]][]).map(([code, meta]) => (
                      <button
                        key={code}
                        onClick={() => {
                          setLang(code)
                          setShowLangPicker(false)
                        }}
                        className={cn(
                          'w-full flex items-center gap-3 px-4 py-3 text-sm transition-colors',
                          lang === code
                            ? 'bg-amber-500/15 text-amber-300'
                            : 'text-white/60 hover:bg-white/5 hover:text-white',
                        )}
                      >
                        <span className="text-base">{meta.flag}</span>
                        <span className="flex-1 text-left">{meta.nativeLabel}</span>
                        {lang === code && <Check className="w-4 h-4 text-amber-400 shrink-0" />}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {can('dashboard.btn_reports') && (
              <button
                onClick={() => setShowDailySales(true)}
                className="hidden lg:flex flex-col items-center gap-1 active:scale-95 transition-all shrink-0"
                title={tr.nav_reports}
              >
                <span
                  className={cn('w-14 h-14 rounded-xl flex items-center justify-center', navBtnCn)}
                  style={navBtn('reports')}
                >
                  <BarChart2 className="w-[26px] h-[26px]" />
                </span>
                <span className="text-[10px] font-medium text-white/40">{tr.nav_reports}</span>
              </button>
            )}

            <button
              onClick={async () => {
                const supabase = createClient()
                await supabase.auth.signOut({ scope: 'local' }).catch(() => {})
                const slug = localStorage.getItem('restaurant_slug')
                const keys = [
                  'restaurant_id',
                  'restaurant_slug',
                  'restaurant_name',
                  'owner_session',
                  'pos_staff_id',
                  'pos_staff_name',
                  'pos_staff_role',
                  'pos_staff_color',
                  'pos_role_permissions',
                  'pos_role_name',
                ]
                keys.forEach(k => localStorage.removeItem(k))
                router.replace(slug ? `/pos/${slug}/login` : '/restaurant-login')
              }}
              className="flex flex-col items-center gap-1 active:scale-95 transition-all shrink-0"
            >
              <span className="w-9 h-9 lg:w-14 lg:h-14 rounded-xl bg-white/5 border border-white/10 flex items-center justify-center text-rose-400/50 hover:text-rose-400 hover:bg-rose-500/10 transition-all">
                <LogOut className="w-[18px] h-[18px] lg:w-[26px] lg:h-[26px]" />
              </span>
              <span className="hidden lg:block text-[10px] font-medium text-white/40">{tr.dnav_logout}</span>
            </button>
          </div>
        </div>

        {/* Mobile-only icon strip — all nav actions in one scrollable row */}
        <div
          className="lg:hidden flex items-center justify-center-safe gap-1.5 sm:gap-3 md:gap-4 px-2 sm:px-4 md:px-6 py-1 sm:py-2 md:py-2.5 border-t border-white/5 overflow-x-auto [&::-webkit-scrollbar]:hidden"
          style={{ scrollbarWidth: 'none' }}
        >
          <SystemCheckButton
            restaurantId={cachedRestaurantId}
            wrapperClassName="shrink-0"
            buttonClassName="w-8 h-8 sm:w-11 sm:h-11 md:w-14 md:h-14"
          />
          {can('dashboard.btn_print_queue') && (
            <PrintQueueButton wrapperClassName="shrink-0" buttonClassName="w-8 h-8 sm:w-11 sm:h-11 md:w-14 md:h-14" />
          )}
          {(isOwner || can('dashboard.btn_audit_log')) && (
            <Link
              href="/dashboard/settings/audit-log"
              title="Audit Log"
              className={cn(
                'shrink-0 flex w-8 h-8 sm:w-11 sm:h-11 md:w-14 md:h-14 rounded-xl items-center justify-center transition-all active:scale-95',
                navBtnCn,
              )}
              style={navBtn('audit')}
            >
              <Shield className="w-[18px] h-[18px] sm:w-5 sm:h-5 md:w-[26px] md:h-[26px]" />
            </Link>
          )}
          {can('dashboard.btn_waiter') && (
            <button
              onClick={() => setShowWaiterPanel(p => !p)}
              className={cn(
                'shrink-0 flex w-8 h-8 sm:w-11 sm:h-11 md:w-14 md:h-14 rounded-xl border items-center justify-center transition-all active:scale-95 relative',
                waiterCalls.length > 0
                  ? 'bg-violet-500/15 border-violet-500/40 text-violet-400 hover:bg-violet-500/25 animate-pulse'
                  : 'bg-white/5 border-white/10 text-white/40 hover:text-white/70 hover:bg-white/10',
              )}
              title="Waiter Calls"
            >
              <BellRing className="w-[18px] h-[18px] sm:w-5 sm:h-5 md:w-[26px] md:h-[26px]" />
              {waiterCalls.length > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[16px] h-4 rounded-full bg-violet-500 text-white text-[9px] font-bold flex items-center justify-center px-0.5 shadow-lg shadow-violet-500/40">
                  {waiterCalls.length > 99 ? '99+' : waiterCalls.length}
                </span>
              )}
            </button>
          )}
          {can('dashboard.btn_kds') && (
            <Link
              href="/dashboard/kds"
              className={cn(
                'shrink-0 flex w-8 h-8 sm:w-11 sm:h-11 md:w-14 md:h-14 rounded-xl items-center justify-center transition-all active:scale-95',
                navBtnCn,
              )}
              style={navBtn('kds')}
              title="Kitchen Display"
            >
              <ChefHat className="w-[18px] h-[18px] sm:w-5 sm:h-5 md:w-[26px] md:h-[26px]" />
            </Link>
          )}
          {can('dashboard.cfd') && restaurant?.menu_slug && (
            <button
              onClick={() =>
                window.open(
                  `/cfd/${restaurant.menu_slug}`,
                  'CFD',
                  'width=1024,height=768,menubar=no,toolbar=no,location=no,status=no',
                )
              }
              className="shrink-0 flex w-8 h-8 sm:w-11 sm:h-11 md:w-14 md:h-14 rounded-xl bg-blue-500/10 border border-blue-500/20 items-center justify-center text-blue-400 hover:bg-blue-500/20 hover:border-blue-500/40 transition-all active:scale-95"
              title="Customer Facing Display"
            >
              <Monitor className="w-[18px] h-[18px] sm:w-5 sm:h-5 md:w-[26px] md:h-[26px]" />
            </button>
          )}
          {can('dashboard.btn_guests') && (
            <Link
              href="/dashboard/guests"
              className={cn(
                'shrink-0 flex w-8 h-8 sm:w-11 sm:h-11 md:w-14 md:h-14 rounded-xl items-center justify-center transition-all active:scale-95',
                navBtnCn,
              )}
              style={navBtn('guests')}
              title="Guest Tracking"
            >
              <Users className="w-[18px] h-[18px] sm:w-5 sm:h-5 md:w-[26px] md:h-[26px]" />
            </Link>
          )}
          {can('dashboard.btn_language') && (
            <button
              onClick={() => setShowLangPicker(v => !v)}
              className={cn(
                'shrink-0 flex w-8 h-8 sm:w-11 sm:h-11 md:w-14 md:h-14 rounded-xl items-center justify-center transition-all active:scale-95',
                navBtnCn,
              )}
              style={navBtn('language')}
              title="Language"
            >
              <Globe className="w-[18px] h-[18px] sm:w-5 sm:h-5 md:w-[26px] md:h-[26px]" />
            </button>
          )}
          {can('dashboard.btn_reports') && (
            <button
              onClick={() => setShowDailySales(true)}
              className={cn(
                'shrink-0 flex w-8 h-8 sm:w-11 sm:h-11 md:w-14 md:h-14 rounded-xl items-center justify-center transition-all active:scale-95',
                navBtnCn,
              )}
              style={navBtn('reports')}
              title="Daily Sales"
            >
              <BarChart2 className="w-[18px] h-[18px] sm:w-5 sm:h-5 md:w-[26px] md:h-[26px]" />
            </button>
          )}
        </div>

        {/* Mobile language dropdown — rendered outside the scrollable strip so it isn't clipped */}
        {can('dashboard.btn_language') && showLangPicker && (
          <div
            className="lg:hidden absolute left-0 right-0 top-full z-50 rounded-b-2xl shadow-2xl overflow-hidden"
            style={{ background: 'var(--app-panel, #0d1120)', borderTop: '1px solid rgb(var(--ov) / 0.08)' }}
          >
            <p className="px-4 py-2.5 text-[10px] font-bold text-white/30 uppercase tracking-widest border-b border-white/8">
              Language
            </p>
            {(Object.entries(LANG_META) as [Lang, (typeof LANG_META)[Lang]][]).map(([code, meta]) => (
              <button
                key={code}
                onClick={() => {
                  setLang(code)
                  setShowLangPicker(false)
                }}
                className={cn(
                  'w-full flex items-center gap-3 px-4 py-3 text-sm transition-colors',
                  lang === code ? 'bg-amber-500/15 text-amber-300' : 'text-white/60 hover:bg-white/5 hover:text-white',
                )}
              >
                <span className="text-base">{meta.flag}</span>
                <span className="flex-1 text-left">{meta.nativeLabel}</span>
                {lang === code && <Check className="w-4 h-4 text-amber-400 shrink-0" />}
              </button>
            ))}
          </div>
        )}

        {/* Summary stats row */}
        <div className="grid grid-cols-4 divide-x divide-white/5 border-t border-white/5">
          {[
            {
              label: tr.table_available,
              count: counts.available,
              color: 'text-emerald-400',
              status: 'available' as const,
            },
            { label: tr.table_occupied, count: counts.occupied, color: 'text-amber-400', status: 'occupied' as const },
            { label: tr.table_reserved, count: counts.reserved, color: 'text-indigo-400', status: 'reserved' as const },
            { label: tr.table_dirty, count: counts.dirty, color: 'text-rose-400', status: 'dirty' as const },
          ].map(s => (
            <button
              key={s.status}
              onClick={() => setFilter(filter === s.status ? 'all' : s.status)}
              className={cn(
                'flex items-center justify-center gap-1.5 sm:gap-2 py-1.5 sm:py-2.5 transition-all active:scale-95',
                filter === s.status ? 'bg-white/5' : 'hover:bg-white/3',
              )}
            >
              <span className={cn('text-base sm:text-lg font-bold tabular-nums', s.color)}>{s.count}</span>
              <span className="text-[10px] sm:text-xs text-white/30 truncate">{s.label}</span>
            </button>
          ))}
        </div>
      </header>

      {/* Main content */}
      <div className="flex-1 p-3 sm:p-4">
        {/* Group tabs */}
        {groups.length > 0 && (
          <div
            className={cn('flex gap-2 mb-3 overflow-x-auto pb-1', arranging && 'pointer-events-none opacity-40')}
            style={{ scrollbarWidth: 'none' }}
          >
            <button
              onClick={() => setGroupFilter('all')}
              className={cn(
                'shrink-0 px-3 py-1.5 rounded-lg text-xs font-medium transition-all active:scale-95',
                groupFilter === 'all'
                  ? 'bg-white/15 text-white border border-white/20'
                  : 'bg-white/5 text-white/40 border border-white/8 hover:text-white/70',
              )}
            >
              {tr.all_groups}
            </button>
            {groups.map(g => (
              <button
                key={g.id}
                onClick={() => setGroupFilter(groupFilter === g.id ? 'all' : g.id)}
                className={cn(
                  'shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all active:scale-95 border',
                  groupFilter === g.id ? 'text-white' : 'bg-white/5 text-white/40 border-white/8 hover:text-white/70',
                )}
                style={
                  groupFilter === g.id
                    ? { backgroundColor: g.color + '25', borderColor: g.color + '60', color: g.color }
                    : {}
                }
              >
                <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: g.color }} />
                {g.name}
              </button>
            ))}
          </div>
        )}

        {/* Section header */}
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <LayoutGrid className="w-4 h-4 text-white/30" />
            <span className="text-sm font-medium text-white/50">
              {filter === 'all' && groupFilter === 'all' ? `${tr.nav_tables} (${tables.length})` : `${filtered.length}`}
            </span>
          </div>
          {arranging ? (
            <div className="flex items-center gap-2">
              <button
                onClick={resetLayout}
                disabled={savingLayout}
                className={cn(
                  'flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs border transition-all active:scale-95 disabled:opacity-50',
                  confirmReset
                    ? 'bg-rose-500/20 border-rose-500/40 text-rose-300'
                    : 'bg-white/5 border-white/10 text-white/50 hover:text-white/80',
                )}
              >
                <RotateCcw className="w-3 h-3" />
                {confirmReset ? tr.dash_arrange_confirm : tr.dash_arrange_reset}
              </button>
              <button
                onClick={cancelArranging}
                disabled={savingLayout}
                className="px-3 py-1.5 rounded-lg text-xs bg-white/5 border border-white/10 text-white/50 hover:text-white/80 transition-all active:scale-95 disabled:opacity-50"
              >
                {tr.cancel}
              </button>
              <button
                onClick={saveLayout}
                disabled={savingLayout}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-500 text-white hover:bg-amber-600 transition-all active:scale-95 disabled:opacity-50"
              >
                {savingLayout ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />}
                {tr.dash_arrange_save}
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              {canArrange && floorScope && swrData && (
                <button
                  onClick={startArranging}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs bg-white/5 border border-white/10 text-white/50 hover:text-white/80 transition-all active:scale-95"
                >
                  <Move className="w-3 h-3" />
                  {tr.dash_arrange}
                </button>
              )}
              <button
                onClick={() => {
                  setFilter('all')
                  setGroupFilter('all')
                }}
                className={cn(
                  'flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs transition-all active:scale-95',
                  filter !== 'all' || groupFilter !== 'all'
                    ? 'bg-white/10 text-white/70 border border-white/15'
                    : 'text-white/25',
                )}
              >
                <RefreshCw className="w-3 h-3" />
                {filter !== 'all' || groupFilter !== 'all' ? tr.show_all : tr.all_shown}
              </button>
            </div>
          )}
        </div>

        {arranging && (
          <>
            <p className={cn('text-xs mb-3', layoutError ? 'text-red-400' : 'text-white/40')}>
              {layoutError ?? tr.dash_arrange_hint}
            </p>
            <div className="flex items-center gap-2 mb-3 overflow-x-auto pb-1" style={{ scrollbarWidth: 'none' }}>
              <span className="shrink-0 text-xs text-white/40">{tr.floor_add}</span>
              {FLOOR_ELEMENT_KINDS.map(kind => {
                const meta = FLOOR_ELEMENT_META[kind]
                return (
                  <button
                    key={kind}
                    onClick={() => addFloorElement(kind)}
                    className="shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs bg-white/5 border border-white/10 text-white/60 hover:text-white hover:bg-white/10 transition-all active:scale-95"
                  >
                    <meta.icon className="w-3.5 h-3.5" />
                    {tr[meta.label]}
                  </button>
                )
              })}
            </div>
          </>
        )}

        {/* Tables grid — shimmer skeleton on first load, staggered cards once data arrives.
            An area with a saved floor plan shows the plan instead. */}
        <div ref={tablesAreaRef} className="relative">
          {!swrData ? (
            <div className="flex flex-wrap gap-2">
              {Array.from({ length: 12 }).map((_, i) => (
                <div key={i} className="w-[90px] h-[90px] rounded-2xl skeleton-shimmer" />
              ))}
            </div>
          ) : floorActive ? (
            <FloorPlan
              tables={floorTables}
              positions={arranging ? layoutDraft : savedPositions}
              arranging={arranging}
              selectedId={floorSelected}
              onSelect={setFloorSelected}
              onMove={(id, pos) => setLayoutDraft(d => ({ ...d, [id]: pos }))}
              onShape={(id, shape) => setShapeDraft(d => ({ ...d, [id]: shape }))}
              elements={arranging ? elementsDraft : scopeElements}
              onElementChange={(id, patch) => setElementsDraft(d => d.map(e => (e.id === id ? { ...e, ...patch } : e)))}
              onElementDelete={id => {
                setElementsDraft(d => d.filter(e => e.id !== id))
                setFloorSelected(null)
              }}
              renderCard={table => (
                <TableCard
                  table={table}
                  hasWaiterCall={waiterCalls.some(c => c.table_number === table.label)}
                  onSelect={handleSelect}
                  onLongPress={handleLongPress}
                  cur={cur}
                  formatPrice={formatPrice}
                  design={tableDesign}
                  fixedSize
                />
              )}
            />
          ) : (
            <motion.div
              key={`${filter}-${groupFilter}`}
              className="flex flex-wrap gap-2"
              variants={{ hidden: {}, visible: { transition: { staggerChildren: 0.012 } } }}
              initial="hidden"
              animate="visible"
            >
              {filtered.map(table => (
                <motion.div
                  key={table.id}
                  data-table-id={table.id}
                  variants={{
                    hidden: { opacity: 0, y: 4 },
                    visible: { opacity: 1, y: 0, transition: { duration: 0.14, ease: 'easeOut' } },
                  }}
                >
                  <TableCard
                    table={table}
                    hasWaiterCall={waiterCalls.some(c => c.table_number === table.label)}
                    onSelect={handleSelect}
                    onLongPress={handleLongPress}
                    cur={cur}
                    formatPrice={formatPrice}
                    design={tableDesign}
                  />
                </motion.div>
              ))}
            </motion.div>
          )}
        </div>
      </div>

      {/* Bottom action bar */}
      <div
        className="sticky bottom-0 z-30 border-t border-white/8 backdrop-blur-2xl px-4 py-3"
        style={{ background: 'var(--app-anchor-90, rgba(2,38,88,0.9))' }}
      >
        <div
          className={cn(
            'grid gap-2 max-w-2xl mx-auto',
            showDeliveryButton && showTakeoutButton
              ? 'grid-cols-2 sm:grid-cols-4'
              : showDeliveryButton || showTakeoutButton
                ? 'grid-cols-2 sm:grid-cols-3'
                : 'grid-cols-2 sm:grid-cols-2',
          )}
        >
          {can('dashboard.btn_qr_orders') && (
            <Link
              href="/dashboard/pending-orders"
              className={cn(
                'relative flex items-center justify-center gap-1.5 h-12 rounded-xl text-sm font-semibold transition-all active:scale-95 touch-manipulation shadow-lg',
                pendingCount > 0
                  ? 'bg-amber-500 text-white hover:bg-amber-600 shadow-amber-500/30'
                  : 'bg-amber-500/70 text-white hover:bg-amber-500 shadow-amber-500/20',
              )}
            >
              <QrCode className="w-4 h-4" />
              {tr.qr_orders}
              {pendingCount > 0 && (
                <span className="absolute -top-1.5 -right-1.5 min-w-[20px] h-5 rounded-full bg-white text-amber-600 text-[10px] font-bold flex items-center justify-center px-1 shadow-lg">
                  {pendingCount > 99 ? '99+' : pendingCount}
                </span>
              )}
            </Link>
          )}
          {showDeliveryButton && can('dashboard.btn_delivery') && (
            <Link
              href="/dashboard/delivery-orders"
              className={cn(
                'relative flex items-center justify-center gap-1.5 h-12 rounded-xl text-sm font-semibold transition-all active:scale-95 touch-manipulation shadow-lg',
                deliveryCount > 0
                  ? 'bg-blue-500 text-white hover:bg-blue-600 shadow-blue-500/30'
                  : 'bg-blue-500/70 text-white hover:bg-blue-500 shadow-blue-500/20',
              )}
            >
              <Truck className="w-4 h-4" />
              {tr.delivery}
              {deliveryCount > 0 && (
                <span className="absolute -top-1.5 -right-1.5 min-w-[20px] h-5 rounded-full bg-white text-blue-600 text-[10px] font-bold flex items-center justify-center px-1 shadow-lg">
                  {deliveryCount > 99 ? '99+' : deliveryCount}
                </span>
              )}
            </Link>
          )}
          {showTakeoutButton && can('dashboard.btn_takeout') && (
            <Link
              href="/dashboard/takeout-orders"
              className="relative flex items-center justify-center gap-1.5 h-12 rounded-xl bg-emerald-500/70 hover:bg-emerald-500 text-white text-sm font-semibold transition-all active:scale-95 touch-manipulation shadow-lg shadow-emerald-500/20"
            >
              <ShoppingBag className="w-4 h-4" />
              {tr.takeout}
            </Link>
          )}
          {can('dashboard.btn_settings') && (
            <Link
              href="/dashboard/settings"
              className="flex items-center justify-center gap-1.5 h-12 rounded-xl bg-violet-500/70 hover:bg-violet-500 active:scale-95 text-white text-sm font-semibold transition-all touch-manipulation shadow-lg shadow-violet-500/20"
            >
              <Settings className="w-4 h-4" />
              {tr.nav_settings}
            </Link>
          )}
        </div>
      </div>

      {/* Waiter calls panel */}
      <AnimatePresence>
        {showWaiterPanel && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-end sm:items-center justify-center"
            onClick={() => setShowWaiterPanel(false)}
          >
            <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" />
            <motion.div
              initial={{ y: 60, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 60, opacity: 0 }}
              transition={{ type: 'spring', stiffness: 400, damping: 30 }}
              className="relative w-full sm:max-w-sm rounded-t-3xl sm:rounded-3xl border border-violet-500/25 bg-[#0d1220]/97 backdrop-blur-2xl shadow-2xl overflow-hidden"
              onClick={e => e.stopPropagation()}
            >
              {/* Pull handle */}
              <div className="flex justify-center pt-3 pb-1 sm:hidden">
                <div className="w-10 h-1 bg-white/20 rounded-full" />
              </div>

              {/* Header */}
              <div className="px-5 py-4 bg-violet-500/10 border-b border-violet-500/20 flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-violet-500/15 border border-violet-500/25 flex items-center justify-center">
                    <BellRing className="w-5 h-5 text-violet-400" />
                  </div>
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wider text-white/40 mb-0.5">
                      {tr.waiter_paging}
                    </p>
                    <p className="text-base font-bold text-violet-400">
                      {waiterCalls.length === 0 ? tr.no_pending_calls : `${waiterCalls.length} ${tr.tables_calling}`}
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => setShowWaiterPanel(false)}
                  className="w-8 h-8 rounded-xl bg-white/5 border border-white/10 flex items-center justify-center text-white/40 hover:text-white/70 transition-all"
                >
                  <XIcon className="w-4 h-4" />
                </button>
              </div>

              {/* Calls list */}
              <div className="px-4 py-3 space-y-2 max-h-80 overflow-y-auto">
                {waiterCalls.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-8 text-white/25">
                    <BellRing className="w-8 h-8 mb-2 opacity-30" />
                    <p className="text-sm">{tr.all_clear}</p>
                  </div>
                ) : (
                  waiterCalls.map(call => (
                    <div
                      key={call.id}
                      className="flex items-center gap-3 p-3 rounded-2xl bg-violet-500/8 border border-violet-500/20"
                    >
                      <div className="w-10 h-10 rounded-xl bg-violet-500/15 border border-violet-500/25 flex items-center justify-center shrink-0">
                        <BellRing className="w-4 h-4 text-violet-400 animate-bounce" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-bold text-white">
                          Table {call.table_name || call.table_number || '?'}
                        </p>
                        <p className="text-xs text-violet-300/70">
                          {new Date(call.created_at).toLocaleTimeString(undefined, {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}{' '}
                          — {tr.requesting_waiter}
                        </p>
                      </div>
                      <button
                        onClick={async () => {
                          setWaiterCalls(prev => prev.filter(c => c.id !== call.id))
                          const { error } = await createClient()
                            .from('waiter_calls')
                            .update({ status: 'acknowledged' })
                            .eq('id', call.id)
                          if (error) fetchRef.current()
                        }}
                        className="shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-500/15 border border-emerald-500/25 text-emerald-400 text-xs font-semibold hover:bg-emerald-500/25 active:scale-95 transition-all"
                      >
                        <Check className="w-3 h-3" />
                        OK
                      </button>
                    </div>
                  ))
                )}
              </div>

              {/* Acknowledge all */}
              {waiterCalls.length > 1 && (
                <div className="px-4 pb-4">
                  <button
                    onClick={async () => {
                      const ids = waiterCalls.map(c => c.id)
                      setWaiterCalls([])
                      const { error } = await createClient()
                        .from('waiter_calls')
                        .update({ status: 'acknowledged' })
                        .in('id', ids)
                      if (error) fetchRef.current()
                    }}
                    className="w-full h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/25 text-emerald-400 text-sm font-semibold flex items-center justify-center gap-2 hover:bg-emerald-500/25 active:scale-95 transition-all"
                  >
                    <Check className="w-4 h-4" />
                    {tr.acknowledge_all}
                  </button>
                </div>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {moveTableSource && (
        <MoveTableModal
          sourceTable={moveTableSource}
          allTables={tables}
          onClose={() => setMoveTableSource(null)}
          onMoved={() => {
            swrMutate(SWR_KEY(cachedRestaurantId!))
          }}
        />
      )}

      {mergeTableSource && (
        <MergeTablesModal
          sourceTable={mergeTableSource}
          allTables={tables}
          onClose={() => setMergeTableSource(null)}
          onMerged={() => {
            swrMutate(SWR_KEY(cachedRestaurantId!))
          }}
        />
      )}

      {/* Print bill modal */}
      {printBillTable && cachedRestaurantId && (
        <PrintBillFetcher
          table={printBillTable}
          restaurantId={cachedRestaurantId}
          cashier={isOwner ? 'SuperAdmin' : (staffName ?? roleName ?? 'Staff')}
          onClose={() => setPrintBillTable(null)}
        />
      )}

      {/* Guest count numpad */}
      {guestTable && (
        <GuestNumpad
          table={guestTable}
          onConfirm={guests => {
            setGuestTable(null)
            openOrder(guestTable, { guests })
          }}
          onClose={() => setGuestTable(null)}
        />
      )}

      {/* Reservation detail modal */}
      {reservationDetail && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          onClick={() => setReservationDetail(null)}
        >
          <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" />
          <div
            className="relative w-80 rounded-3xl border border-indigo-500/25 bg-[#0d1220]/98 backdrop-blur-2xl shadow-2xl overflow-hidden"
            onClick={e => e.stopPropagation()}
          >
            {/* Header */}
            <div className="px-5 py-4 bg-indigo-500/10 border-b border-indigo-500/20">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-white/40 mb-0.5">Reservation</p>
                  <p className="text-lg font-bold text-indigo-400">Reserved Table</p>
                </div>
                <div className="w-10 h-10 rounded-2xl bg-indigo-500/15 border border-indigo-500/25 flex items-center justify-center">
                  <CalendarDays className="w-5 h-5 text-indigo-400" />
                </div>
              </div>
            </div>

            {/* Details */}
            <div className="px-5 py-4 space-y-3">
              <div className="rounded-2xl bg-white/4 border border-white/8 divide-y divide-white/5">
                {[
                  ['Guest', reservationDetail.guest_name],
                  ['Phone', reservationDetail.guest_phone ?? '—'],
                  [
                    'Date',
                    new Date(reservationDetail.date + 'T00:00:00').toLocaleDateString('en-GB', {
                      weekday: 'short',
                      day: '2-digit',
                      month: 'short',
                    }),
                  ],
                  ['Time', reservationDetail.time],
                  ['Guest Num', `${reservationDetail.party_size} guests`],
                  ['Status', reservationDetail.status.charAt(0).toUpperCase() + reservationDetail.status.slice(1)],
                ].map(([label, value]) => (
                  <div key={label} className="flex items-center justify-between px-4 py-2.5 gap-4">
                    <span className="text-xs text-white/35 shrink-0">{label}</span>
                    <span className="text-xs text-white/80 font-semibold text-right truncate">{value}</span>
                  </div>
                ))}
                {reservationDetail.note && (
                  <div className="px-4 py-2.5">
                    <span className="text-xs text-white/35 block mb-1">Note</span>
                    <span className="text-xs text-white/60 italic">{reservationDetail.note}</span>
                  </div>
                )}
              </div>
            </div>

            {/* Actions */}
            <div className="px-5 pb-5 grid grid-cols-2 gap-2">
              <button
                onClick={async () => {
                  const supabase = createClient()
                  await supabase.from('reservations').update({ status: 'seated' }).eq('id', reservationDetail.id)
                  setReservationDetail(null)
                  fetchOrders()
                  // Nothing streams reservation changes; refresh the grid's "reserved" state now.
                  if (cachedRestaurantId) swrMutate(SWR_KEY(cachedRestaurantId))
                }}
                className="h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/25 text-emerald-400 text-sm font-semibold flex items-center justify-center gap-1.5 active:scale-95 transition-all"
              >
                <Users className="w-4 h-4" />
                Seat Guests
              </button>
              <button
                onClick={async () => {
                  const supabase = createClient()
                  await supabase.from('reservations').update({ status: 'cancelled' }).eq('id', reservationDetail.id)
                  setReservationDetail(null)
                  fetchOrders()
                  if (cachedRestaurantId) swrMutate(SWR_KEY(cachedRestaurantId))
                }}
                className="h-10 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-400 text-sm font-semibold flex items-center justify-center gap-1.5 active:scale-95 transition-all"
              >
                Cancel
              </button>
            </div>

            <div className="px-5 pb-4">
              <button
                onClick={() => setReservationDetail(null)}
                className="w-full h-9 rounded-xl bg-white/5 border border-white/10 text-white/40 text-sm font-medium active:scale-95 transition-all"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Table detail sheet */}
      {selectedTable && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center"
          onClick={() => setSelectedTable(null)}
        >
          <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" />
          <div
            className="relative w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl border border-white/15 bg-[#0d1220]/95 backdrop-blur-2xl shadow-2xl overflow-hidden"
            onClick={e => e.stopPropagation()}
          >
            {/* Pull handle */}
            <div className="flex justify-center pt-3 pb-1 sm:hidden">
              <div className="w-10 h-1 bg-white/20 rounded-full" />
            </div>

            {/* Header */}
            <div className={cn('px-7 py-6 border-b border-white/8', STATUS_CONFIG[selectedTable.status].bg)}>
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-semibold uppercase tracking-wider text-white/40 mb-1.5">
                    {tr.kds_table} {selectedTable.label}
                  </p>
                  <p className={cn('text-2xl font-bold', STATUS_CONFIG[selectedTable.status].text)}>
                    {(
                      {
                        available: tr.table_available,
                        occupied: tr.table_occupied,
                        reserved: tr.table_reserved,
                        dirty: tr.table_dirty,
                        bill_requested: tr.table_bill,
                      } as Record<string, string>
                    )[selectedTable.status] ?? STATUS_CONFIG[selectedTable.status].label}
                  </p>
                </div>
                <div
                  className={cn(
                    'w-16 h-16 rounded-2xl border flex items-center justify-center text-3xl font-bold text-white',
                    STATUS_CONFIG[selectedTable.status].bg,
                    STATUS_CONFIG[selectedTable.status].border,
                  )}
                >
                  {selectedTable.label}
                </div>
              </div>

              {selectedTable.status === 'occupied' && (
                <div className="grid grid-cols-3 gap-4 mt-5">
                  {[
                    { icon: Users, label: tr.pay_guests, value: `${selectedTable.guests}` },
                    { icon: Clock, label: tr.pay_time, value: formatTime12(selectedTable.openedAt!) },
                    {
                      icon: DollarSign,
                      label: tr.pay_total,
                      value: selectedTable.orderTotal != null ? formatPrice(selectedTable.orderTotal) : '',
                    },
                  ].map(s => (
                    <div key={s.label} className="text-center">
                      <s.icon className="w-5 h-5 text-white/30 mx-auto mb-1.5" />
                      <p className="text-lg font-bold text-white">{s.value}</p>
                      <p className="text-sm text-white/30">{s.label}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Actions */}
            <div className="p-5 grid grid-cols-2 gap-3.5">
              {selectedTable.status === 'available' && (
                <>
                  <button
                    onClick={() => {
                      setGuestTable(selectedTable)
                      setSelectedTable(null)
                    }}
                    className="col-span-2 h-16 rounded-2xl bg-amber-500 hover:bg-amber-600 active:scale-95 text-white text-base font-semibold flex items-center justify-center gap-2 transition-all shadow-lg shadow-amber-500/20 touch-manipulation"
                  >
                    <Utensils className="w-5 h-5" />
                    {tr.open_table}
                  </button>
                  <button className="h-14 rounded-xl bg-indigo-500/20 border border-indigo-500/30 text-indigo-400 text-base font-medium flex items-center justify-center gap-2 active:scale-95 transition-all touch-manipulation">
                    <Coffee className="w-5 h-5" />
                    {tr.gn_reserve}
                  </button>
                  <button
                    onClick={() => setSelectedTable(null)}
                    className="h-14 rounded-xl bg-white/5 border border-white/10 text-white/50 text-base font-medium flex items-center justify-center active:scale-95 transition-all touch-manipulation"
                  >
                    {tr.cancel}
                  </button>
                </>
              )}

              {selectedTable.status === 'occupied' && (
                <>
                  <button
                    onClick={() => openOrder(selectedTable)}
                    className="col-span-2 h-16 rounded-2xl bg-amber-500 hover:bg-amber-600 active:scale-95 text-white text-base font-semibold flex items-center justify-center gap-2 transition-all shadow-lg shadow-amber-500/20 touch-manipulation"
                  >
                    <ShoppingBag className="w-5 h-5" />
                    {tr.td_view_order}
                    <ChevronRight className="w-5 h-5" />
                  </button>
                  <button
                    onClick={() => openOrder(selectedTable, { screen: 'payment' })}
                    className="h-14 rounded-xl bg-emerald-500/20 border border-emerald-500/30 text-emerald-400 text-base font-medium flex items-center justify-center gap-2 active:scale-95 transition-all touch-manipulation"
                  >
                    <DollarSign className="w-5 h-5" />
                    {tr.td_pay_bill}
                  </button>
                  <button
                    onClick={() => openOrder(selectedTable)}
                    className="h-14 rounded-xl bg-white/5 border border-white/10 text-white/50 text-base font-medium flex items-center justify-center gap-2 active:scale-95 transition-all touch-manipulation"
                  >
                    <Plus className="w-5 h-5" />
                    {tr.td_add_items}
                  </button>
                </>
              )}

              {(selectedTable.status === 'occupied' || selectedTable.status === 'bill_requested') && (
                <>
                  <button
                    onClick={() => {
                      setMoveTableSource(selectedTable)
                      setSelectedTable(null)
                    }}
                    className="h-14 rounded-xl bg-blue-500/15 border border-blue-500/25 text-blue-400 text-base font-medium flex items-center justify-center gap-2 active:scale-95 transition-all touch-manipulation"
                  >
                    <ArrowRightLeft className="w-5 h-5" />
                    {tr.dash_move_table}
                  </button>
                  <button
                    onClick={() => {
                      setMergeTableSource(selectedTable)
                      setSelectedTable(null)
                    }}
                    className="h-14 rounded-xl bg-violet-500/15 border border-violet-500/25 text-violet-400 text-base font-medium flex items-center justify-center gap-2 active:scale-95 transition-all touch-manipulation"
                  >
                    <Merge className="w-5 h-5" />
                    {tr.dash_merge_tables}
                  </button>
                </>
              )}

              {selectedTable.status === 'reserved' && (
                <>
                  <button
                    onClick={() => {
                      setGuestTable(selectedTable)
                      setSelectedTable(null)
                    }}
                    className="col-span-2 h-16 rounded-2xl bg-amber-500 hover:bg-amber-600 active:scale-95 text-white text-base font-semibold flex items-center justify-center gap-2 transition-all shadow-lg shadow-amber-500/20 touch-manipulation"
                  >
                    <Utensils className="w-5 h-5" />
                    {tr.td_seat_guests}
                  </button>
                  <button className="h-14 rounded-xl bg-rose-500/15 border border-rose-500/25 text-rose-400 text-base font-medium flex items-center justify-center active:scale-95 transition-all touch-manipulation">
                    {tr.td_cancel_res}
                  </button>
                  <button
                    onClick={() => setSelectedTable(null)}
                    className="h-14 rounded-xl bg-white/5 border border-white/10 text-white/50 text-base font-medium flex items-center justify-center active:scale-95 transition-all touch-manipulation"
                  >
                    {tr.close}
                  </button>
                </>
              )}

              {selectedTable.status === 'dirty' && (
                <>
                  <button
                    onClick={async () => {
                      const supabase = createClient()
                      const storedId = localStorage.getItem('restaurant_id')
                      await supabase
                        .from('tables')
                        .update({ status: 'available', updated_at: new Date().toISOString() })
                        .eq('id', selectedTable.id)
                      swrMutate(
                        SWR_KEY(storedId!),
                        (prev: DashboardFullData | undefined) => {
                          if (!prev) return prev
                          return {
                            ...prev,
                            tables: prev.tables.map(t =>
                              t.id === selectedTable.id ? { ...t, status: 'available' as const } : t,
                            ),
                          }
                        },
                        false,
                      )
                      setSelectedTable(null)
                    }}
                    className="col-span-2 h-16 rounded-2xl bg-emerald-500 hover:bg-emerald-600 active:scale-95 text-white text-base font-semibold flex items-center justify-center gap-2 transition-all shadow-lg shadow-emerald-500/20 touch-manipulation"
                  >
                    <RefreshCw className="w-5 h-5" />
                    {tr.td_mark_clean}
                  </button>
                  <button
                    onClick={() => setSelectedTable(null)}
                    className="col-span-2 h-14 rounded-xl bg-white/5 border border-white/10 text-white/50 text-base font-medium flex items-center justify-center active:scale-95 transition-all touch-manipulation"
                  >
                    {tr.close}
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Daily Sales Report */}
      {showDailySales && cachedRestaurantId && (
        <DailySalesModal
          restaurantId={cachedRestaurantId}
          restaurantName={restaurant?.name ?? undefined}
          dayStartTime={(settings.day_start_time as string) || '00:00'}
          formatPrice={formatPrice}
          onClose={() => setShowDailySales(false)}
        />
      )}
    </div>
  )
}

// ── Guest Numpad ──────────────────────────────────────────────
function GuestNumpad({
  table,
  onConfirm,
  onClose,
}: {
  table: Table
  onConfirm: (guests: number) => void
  onClose: () => void
}) {
  const supabase = createClient()
  const { t: tr } = useLanguage()
  const [value, setValue] = useState('')
  const [view, setView] = useState<'numpad' | 'reserve'>('numpad')
  const [resName, setResName] = useState('')
  const [resPhone, setResPhone] = useState('')
  const [resDate, setResDate] = useState(new Date().toISOString().slice(0, 10))
  const [resTime, setResTime] = useState('')
  const [resParty, setResParty] = useState(2)
  const [resNote, setResNote] = useState('')
  const [resSaving, setResSaving] = useState(false)
  const [resSaved, setResSaved] = useState(false)
  const [resErr, setResErr] = useState<string | null>(null)

  const cfg = STATUS_CONFIG[table.status]
  const statusLabel =
    (
      {
        available: tr.table_available,
        occupied: tr.table_occupied,
        reserved: tr.table_reserved,
        dirty: tr.table_dirty,
        bill_requested: tr.table_bill,
      } as Record<string, string>
    )[table.status] ?? cfg.label

  const press = (key: string) => {
    if (key === '⌫') {
      setValue(v => v.slice(0, -1))
      return
    }
    if (value.length >= 2) return
    const next = value + key
    if (parseInt(next) > 20) return
    setValue(next)
  }

  const confirm = () => {
    const n = parseInt(value)
    onConfirm(n >= 1 ? n : 0)
  }

  const handleReserve = async () => {
    if (!resName.trim()) {
      setResErr(tr.gn_guest_name_req)
      return
    }
    if (!resDate) {
      setResErr(tr.gn_date_req)
      return
    }
    if (!resTime) {
      setResErr(tr.gn_time_req)
      return
    }
    setResSaving(true)
    setResErr(null)
    const { data: rest } = await supabase
      .from('restaurants')
      .select('id')
      .eq('id', typeof window !== 'undefined' ? (localStorage.getItem('restaurant_id') ?? '') : '')
      .maybeSingle()
    if (!rest?.id) {
      setResErr(tr.gn_rest_not_found)
      setResSaving(false)
      return
    }
    const { error } = await supabase.from('reservations').insert({
      restaurant_id: rest.id,
      guest_name: resName.trim(),
      guest_phone: resPhone.trim() || null,
      party_size: resParty,
      date: resDate,
      time: resTime,
      table_id: table.id ?? null,
      table_label: table.label,
      note: resNote.trim() || null,
      status: 'confirmed',
    })
    if (error) {
      setResErr(error.message)
      setResSaving(false)
      return
    }
    swrMutate(SWR_KEY(rest.id)) // show the table as reserved right away
    setResSaving(false)
    setResSaved(true)
    setTimeout(() => onClose(), 1500)
  }

  const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '⌫', '0', '✓']

  // ── Table header (shared) ──────────────────────────────────
  const TableHeader = (
    <div className={cn('px-5 py-4 md:px-6 md:py-5 border-b border-white/8', cfg.bg)}>
      <div className="flex items-center justify-between">
        <div>
          <p className="text-xs md:text-sm font-semibold uppercase tracking-wider text-white/40 mb-0.5">
            {tr.kds_table} {table.label}
          </p>
          <p className={cn('text-lg md:text-xl font-bold', cfg.text)}>{statusLabel}</p>
        </div>
        <div
          className={cn(
            'w-12 h-12 md:w-14 md:h-14 rounded-2xl border flex items-center justify-center text-lg md:text-xl font-bold text-white',
            cfg.bg,
            cfg.border,
          )}
        >
          {table.label}
        </div>
      </div>
    </div>
  )

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center" onClick={onClose}>
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" />
      <div
        className="relative w-80 sm:w-96 md:w-[440px] rounded-3xl border border-white/15 bg-[#0d1220]/98 backdrop-blur-2xl shadow-2xl overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        {TableHeader}

        {view === 'numpad' ? (
          <>
            {/* Guest count header */}
            <div className="px-6 pt-5 pb-4 md:pt-6 md:pb-5 text-center border-b border-white/8">
              <div className="w-11 h-11 md:w-14 md:h-14 rounded-2xl bg-amber-500/15 border border-amber-500/25 flex items-center justify-center mx-auto mb-2.5">
                <Users className="w-5 h-5 md:w-7 md:h-7 text-amber-400" />
              </div>
              <p className="text-base md:text-xl font-bold text-white">{tr.ord_how_many_guests}</p>
              <p className="text-xs md:text-sm text-white/30 mt-0.5">
                {tr.gn_up_to} {table.capacity}
              </p>
            </div>

            {/* Display */}
            <div className="flex items-center justify-center h-16 md:h-20 border-b border-white/8">
              <span
                className={cn(
                  'text-5xl md:text-6xl font-bold tabular-nums transition-all',
                  value ? 'text-white' : 'text-white/15',
                )}
              >
                {value || '0'}
              </span>
            </div>

            {/* Numpad */}
            <div className="grid grid-cols-3 gap-px bg-white/5 border-t border-white/8" dir="ltr">
              {KEYS.map(k => (
                <button
                  key={k}
                  onClick={() => (k === '✓' ? confirm() : press(k))}
                  className={cn(
                    'h-14 sm:h-16 md:h-20 text-xl md:text-3xl font-semibold flex items-center justify-center transition-all active:scale-95 touch-manipulation',
                    k === '✓'
                      ? 'bg-amber-500 text-white hover:bg-amber-600 shadow-lg shadow-amber-500/20'
                      : k === '⌫'
                        ? 'bg-[#0d1220] text-rose-400/70 hover:bg-rose-500/10'
                        : 'bg-[#0d1220] text-white/80 hover:bg-white/8',
                  )}
                >
                  {k === '⌫' ? <Delete className="w-5 h-5 md:w-7 md:h-7" /> : k}
                </button>
              ))}
            </div>

            {/* Footer */}
            <div className="grid grid-cols-2 gap-2 p-3 md:p-4 border-t border-white/8">
              <button
                onClick={() => setView('reserve')}
                className="h-10 md:h-12 rounded-xl bg-indigo-500/15 border border-indigo-500/25 text-indigo-400 text-sm md:text-base font-medium flex items-center justify-center gap-1.5 active:scale-95 transition-all touch-manipulation"
              >
                <Coffee className="w-4 h-4 md:w-5 md:h-5" />
                {tr.gn_reserve}
              </button>
              <button
                onClick={onClose}
                className="h-10 md:h-12 rounded-xl bg-white/5 border border-white/10 text-white/50 text-sm md:text-base font-medium flex items-center justify-center active:scale-95 transition-all touch-manipulation"
              >
                {tr.cancel}
              </button>
            </div>
          </>
        ) : (
          <>
            {/* Reserve form */}
            <div className="px-5 pt-4 pb-2 border-b border-white/8 flex items-center gap-2">
              <CalendarDays className="w-4 h-4 text-indigo-400" />
              <p className="text-sm font-bold text-white">
                {tr.gn_reserve_table} {table.label}
              </p>
            </div>

            {resSaved ? (
              <div className="flex flex-col items-center justify-center py-10 gap-3">
                <div className="w-12 h-12 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center">
                  <Check className="w-6 h-6 text-emerald-400" />
                </div>
                <p className="text-sm font-bold text-emerald-400">{tr.gn_res_confirmed}</p>
              </div>
            ) : (
              <div className="px-5 py-4 space-y-3 max-h-[60vh] overflow-y-auto">
                {/* Name */}
                <div>
                  <p className="text-[10px] text-white/40 mb-1 uppercase tracking-wider">
                    {tr.rsv_guest_name} <span className="text-rose-400">*</span>
                  </p>
                  <input
                    value={resName}
                    onChange={e => setResName(e.target.value)}
                    placeholder={tr.pay_full_name_ph}
                    className="w-full px-3 py-2 bg-white/5 border border-white/10 rounded-xl text-sm text-white placeholder-white/20 focus:outline-none focus:border-indigo-500/40 transition-colors"
                  />
                </div>

                {/* Phone */}
                <div>
                  <p className="text-[10px] text-white/40 mb-1 uppercase tracking-wider">{tr.pay_phone}</p>
                  <div className="relative">
                    <Phone className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-white/30" />
                    <input
                      value={resPhone}
                      onChange={e => setResPhone(e.target.value)}
                      placeholder="07xx…"
                      type="tel"
                      className="w-full pl-8 pr-3 py-2 bg-white/5 border border-white/10 rounded-xl text-sm text-white placeholder-white/20 focus:outline-none focus:border-indigo-500/40 transition-colors"
                    />
                  </div>
                </div>

                {/* Date + Time */}
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <p className="text-[10px] text-white/40 mb-1 uppercase tracking-wider">
                      {tr.rsv_date} <span className="text-rose-400">*</span>
                    </p>
                    <input
                      value={resDate}
                      onChange={e => setResDate(e.target.value)}
                      type="date"
                      className="w-full px-3 py-2 bg-white/5 border border-white/10 rounded-xl text-xs text-white/70 focus:outline-none focus:border-indigo-500/40 [color-scheme:dark] cursor-pointer"
                    />
                  </div>
                  <div>
                    <p className="text-[10px] text-white/40 mb-1 uppercase tracking-wider">
                      {tr.rsv_time} <span className="text-rose-400">*</span>
                    </p>
                    <input
                      value={resTime}
                      onChange={e => setResTime(e.target.value)}
                      type="time"
                      className="w-full px-3 py-2 bg-white/5 border border-white/10 rounded-xl text-xs text-white/70 focus:outline-none focus:border-indigo-500/40 [color-scheme:dark] cursor-pointer"
                    />
                  </div>
                </div>

                {/* Party size */}
                <div>
                  <p className="text-[10px] text-white/40 mb-1 uppercase tracking-wider">{tr.rsv_party_size}</p>
                  <div className="flex items-center gap-3">
                    <button
                      onClick={() => setResParty(v => Math.max(1, v - 1))}
                      className="w-8 h-8 rounded-lg bg-white/5 border border-white/10 flex items-center justify-center text-white/60 hover:bg-white/10 active:scale-95 transition-all text-lg font-bold"
                    >
                      −
                    </button>
                    <span className="flex-1 text-center text-lg font-bold text-indigo-400">{resParty}</span>
                    <button
                      onClick={() => setResParty(v => Math.min(table.capacity, v + 1))}
                      className="w-8 h-8 rounded-lg bg-white/5 border border-white/10 flex items-center justify-center text-white/60 hover:bg-white/10 active:scale-95 transition-all text-lg font-bold"
                    >
                      +
                    </button>
                  </div>
                </div>

                {/* Note */}
                <div>
                  <p className="text-[10px] text-white/40 mb-1 uppercase tracking-wider">{tr.rsv_note}</p>
                  <input
                    value={resNote}
                    onChange={e => setResNote(e.target.value)}
                    placeholder={tr.gn_special_req_ph}
                    className="w-full px-3 py-2 bg-white/5 border border-white/10 rounded-xl text-sm text-white placeholder-white/20 focus:outline-none focus:border-indigo-500/40 transition-colors"
                  />
                </div>

                {resErr && (
                  <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-400 text-xs">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                    {resErr}
                  </div>
                )}
              </div>
            )}

            {/* Footer */}
            {!resSaved && (
              <div className="grid grid-cols-2 gap-2 p-3 md:p-4 border-t border-white/8">
                <button
                  onClick={() => setView('numpad')}
                  className="h-10 md:h-12 rounded-xl bg-white/5 border border-white/10 text-white/50 text-sm md:text-base font-medium flex items-center justify-center active:scale-95 transition-all"
                >
                  {tr.back}
                </button>
                <button
                  onClick={handleReserve}
                  disabled={resSaving}
                  className="h-10 md:h-12 rounded-xl bg-indigo-500 hover:bg-indigo-600 disabled:opacity-50 text-white text-sm md:text-base font-bold flex items-center justify-center gap-1.5 active:scale-95 transition-all"
                >
                  {resSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                  {resSaving ? tr.pay_saving : tr.confirm}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}

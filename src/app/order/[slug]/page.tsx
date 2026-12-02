'use client'
import { motion } from 'framer-motion'
import {
  Loader2,
  UtensilsCrossed,
  MapPin,
  ShoppingCart,
  Plus,
  Minus,
  X,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  AlertCircle,
  Truck,
  Clock,
  Package,
  Search,
  ChevronDown,
  ChevronUp,
  User,
  Phone,
} from 'lucide-react'
import dynamic from 'next/dynamic'
import NextImage from 'next/image'
import { useParams } from 'next/navigation'
import { useState, useEffect, useMemo, useRef } from 'react'
import HorizontalItemRail from '@/components/menu/HorizontalItemRail'
import MenuLanguageSwitcher from '@/components/menu/MenuLanguageSwitcher'
import {
  FacebookIcon,
  InstagramIcon,
  WhatsAppIcon,
  TwitterXIcon,
  TikTokIcon,
  SnapchatIcon,
  YoutubeIcon,
} from '@/components/menu/SocialIcons'
import { useDefaultCurrency } from '@/hooks/useDefaultCurrency'
import { useItemsNeedingChoice } from '@/hooks/useItemsNeedingChoice'
import { useRestaurantMenu } from '@/hooks/useRestaurantMenu'
import { useLanguage } from '@/lib/i18n/LanguageContext'
import { textOnAccent } from '@/lib/menuAccent'
import { sendPush } from '@/lib/push'
import { createClient } from '@/lib/supabase/client'

const DeliveryCheckout = dynamic(() => import('@/components/delivery/DeliveryCheckout'), { ssr: false })

// ── Types ──────────────────────────────────────────────────────
interface Restaurant {
  id: string
  name: string
  logo_url: string | null
  settings: Record<string, string>
}
interface Category {
  id: string
  name: string
  color: string
  icon: string | null
  sort_order: number
}
interface EventOffer {
  id: string
  title: string
  description: string | null
  date_label: string | null
  image_url: string | null
}
interface MenuItem {
  id: string
  name: string
  description: string | null
  price: number
  delivery_price: number | null
  image_url: string | null
  category_id: string | null
}

// The delivery menu shows `delivery_price` when the item has one, else `price`.
const deliveryPrice = (m: { price: number; delivery_price: number | null }) => m.delivery_price ?? m.price
interface KitchenNote {
  id: string
  text: string
}
interface GuestSelectedOption {
  modifier_id: string
  modifier_name: string
  option_id: string
  option_name: string
  price: number
}
interface CartEntry {
  qty: number
  selectedOptions: GuestSelectedOption[]
  noteIds: string[]
  customNote: string
}
interface ModGroup {
  id: string
  name: string
  required: boolean
  min_select: number
  max_select: number
  options: { id: string; name: string; price: number }[]
}

type TemplateId = 'classic' | 'dark' | 'warm' | 'bold' | 'elegant' | 'neon'

// ── Template configs ──────────────────────────────────────────
interface TplCfg {
  pageBg: string
  nameColor: string
  welcomeColor: string
  catLayout: 'circles' | 'pills' | 'square' | 'horizontal'
  sectionTitle: string
  itemCardBg: string
  itemCardBorder: string
  itemNameColor: string
  isDark: boolean
}

const TEMPLATE_CONFIGS: Record<TemplateId, TplCfg> = {
  classic: {
    pageBg: 'bg-white',
    nameColor: 'text-gray-900',
    welcomeColor: 'text-gray-400',
    catLayout: 'circles',
    sectionTitle: 'text-gray-900',
    itemCardBg: 'bg-white',
    itemCardBorder: 'border-gray-100',
    itemNameColor: 'text-gray-800',
    isDark: false,
  },
  dark: {
    pageBg: 'bg-[#080c14]',
    nameColor: 'text-white',
    welcomeColor: 'text-white/40',
    catLayout: 'circles',
    sectionTitle: 'text-white',
    itemCardBg: 'bg-white/5',
    itemCardBorder: 'border-white/10',
    itemNameColor: 'text-white/90',
    isDark: true,
  },
  warm: {
    pageBg: 'bg-[#fdf6ec]',
    nameColor: 'text-[#451a03]',
    welcomeColor: 'text-amber-700/60',
    catLayout: 'circles',
    sectionTitle: 'text-[#451a03]',
    itemCardBg: 'bg-white',
    itemCardBorder: 'border-amber-100',
    itemNameColor: 'text-[#451a03]',
    isDark: false,
  },
  bold: {
    pageBg: 'bg-white',
    nameColor: 'text-gray-900',
    welcomeColor: 'text-gray-500',
    catLayout: 'pills',
    sectionTitle: 'text-gray-900',
    itemCardBg: 'bg-white',
    itemCardBorder: 'border-gray-100',
    itemNameColor: 'text-gray-900',
    isDark: false,
  },
  elegant: {
    pageBg: 'bg-[#f7f4f0]',
    nameColor: 'text-[#1c1917]',
    welcomeColor: 'text-stone-400',
    catLayout: 'horizontal',
    sectionTitle: 'text-[#1c1917]',
    itemCardBg: 'bg-white',
    itemCardBorder: 'border-stone-200',
    itemNameColor: 'text-stone-900',
    isDark: false,
  },
  neon: {
    pageBg: 'bg-[#0a0a0f]',
    nameColor: 'text-white',
    welcomeColor: 'text-white/40',
    catLayout: 'square',
    sectionTitle: 'text-white',
    itemCardBg: 'bg-white/5',
    itemCardBorder: 'border-white/8',
    itemNameColor: 'text-white/90',
    isDark: true,
  },
}

// ── Social icons ──────────────────────────────────────────────

function buildSocialHref(key: string, value: string) {
  if (!value) return '#'
  if (value.startsWith('http://') || value.startsWith('https://')) return value
  switch (key) {
    case 'instagram':
      return `https://instagram.com/${value}`
    case 'facebook':
      return `https://facebook.com/${value}`
    case 'twitter':
      return `https://x.com/${value}`
    case 'whatsapp':
      return `https://wa.me/${value.replace(/\D/g, '')}`
    case 'tiktok':
      return `https://tiktok.com/@${value}`
    case 'youtube':
      return `https://youtube.com/@${value}`
    case 'snapchat':
      return `https://snapchat.com/add/${value}`
    default:
      return value
  }
}

// ── Ordering-hours window ─────────────────────────────────────
// `open`/`close` are 'HH:MM' device-local strings. When close <= open the
// window is treated as crossing midnight (e.g. 18:00 → 02:00).
function withinOrderingWindow(open: string, close: string, now: Date = new Date()): boolean {
  const toMin = (s: string) => {
    const [h, m] = (s || '').split(':').map(Number)
    return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0)
  }
  const cur = now.getHours() * 60 + now.getMinutes()
  const start = toMin(open)
  const end = toMin(close)
  if (start === end) return true // full 24h
  if (start < end) return cur >= start && cur < end
  return cur >= start || cur < end // crosses midnight
}

function fmtHour(s: string): string {
  const [h, m] = (s || '').split(':').map(Number)
  const hh = Number.isFinite(h) ? h : 0
  const mm = Number.isFinite(m) ? m : 0
  const ampm = hh < 12 ? 'AM' : 'PM'
  const h12 = hh % 12 === 0 ? 12 : hh % 12
  return `${h12}:${String(mm).padStart(2, '0')} ${ampm}`
}

// ── Status Micro-Animations ───────────────────────────────────
function AnimCookingPot({ color }: { color: string }) {
  return (
    <svg width="36" height="32" viewBox="0 0 36 32" fill="none">
      {([9, 18, 27] as number[]).map((x, i) => (
        <motion.path
          key={i}
          d={`M${x} 10 C${x - 2} 7,${x + 2} 5,${x} 2`}
          stroke={color}
          strokeWidth="1.5"
          strokeLinecap="round"
          fill="none"
          initial={{ opacity: 0, y: 2 }}
          animate={{ opacity: [0, 0.8, 0], y: [2, -4] }}
          transition={{ duration: 1.5, delay: i * 0.5, repeat: Infinity, ease: 'easeOut' }}
        />
      ))}
      <rect x="5" y="11" width="26" height="4" rx="2" fill={color} />
      <circle cx="18" cy="10" r="2" fill={color} />
      <rect x="7" y="14" width="22" height="14" rx="3" fill={color} opacity="0.88" />
      <rect x="2" y="15" width="5" height="6" rx="2.5" fill={color} opacity="0.6" />
      <rect x="29" y="15" width="5" height="6" rx="2.5" fill={color} opacity="0.6" />
      {([11, 18, 25] as number[]).map((bx, i) => (
        <motion.circle
          key={i}
          cx={bx}
          r={1.8}
          fill="white"
          initial={{ cy: 25 }}
          animate={{ cy: [25, 16], opacity: [0, 0.7, 0] }}
          transition={{ duration: 1.2, delay: i * 0.4, repeat: Infinity, ease: 'easeOut' }}
        />
      ))}
    </svg>
  )
}

function AnimDeliveryBike({ color }: { color: string }) {
  // Matches cooking pot / delivered: compact filled-shape style, ~36px wide, 30px tall
  return (
    <motion.svg
      width="38"
      height="25"
      viewBox="0 0 46 30"
      fill="none"
      animate={{ y: [0, -1.5, 0] }}
      transition={{ duration: 0.5, repeat: Infinity, ease: 'easeInOut' }}
    >
      {/* Wind dashes — right side (front of right-facing car) */}
      {([10, 15, 20] as number[]).map((y, i) => (
        <motion.rect
          key={i}
          x={41}
          y={y - 0.75}
          width={5}
          height={1.5}
          rx={0.75}
          fill={color}
          style={{ transformOrigin: `41px ${y}px` }}
          animate={{ scaleX: [0, 1.1, 0], opacity: [0, 0.65, 0] }}
          transition={{ duration: 0.6, delay: i * 0.18, repeat: Infinity, ease: 'easeInOut' }}
        />
      ))}

      {/* Cabin / roof — flipped to face right */}
      <path d="M 34,14 C 33,7 30,4 27,4 L 14,4 C 11,4 9,8 8,14 Z" fill={color} />
      {/* Rear window tint (left side) */}
      <path d="M 15,4.5 C 12,7 9,10 8,14 L 15,14 Z" fill="white" opacity="0.18" />

      {/* Lower body */}
      <rect x="7" y="14" width="33" height="9" rx="2" fill={color} opacity="0.9" />
      {/* Rear bumper tab (left) */}
      <rect x="5" y="16" width="4" height="5" rx="1.5" fill={color} opacity="0.55" />
      {/* Front bumper tab (right) */}
      <rect x="38" y="16" width="4" height="5" rx="1.5" fill={color} opacity="0.55" />

      {/* Rear wheel (left, cx=12) */}
      <circle cx="12" cy="23" r="7" fill={color} />
      <circle cx="12" cy="23" r="2.8" fill="white" />
      <motion.g
        animate={{ rotate: 360 }}
        transition={{ duration: 0.7, repeat: Infinity, ease: 'linear' }}
        style={{ transformOrigin: '12px 23px' }}
      >
        <line x1="12" y1="16" x2="12" y2="30" stroke="white" strokeWidth="1.2" strokeLinecap="round" opacity="0.45" />
        <line x1="5" y1="23" x2="19" y2="23" stroke="white" strokeWidth="1.2" strokeLinecap="round" opacity="0.45" />
      </motion.g>

      {/* Front wheel (right, cx=32) */}
      <circle cx="32" cy="23" r="7" fill={color} />
      <circle cx="32" cy="23" r="2.8" fill="white" />
      <motion.g
        animate={{ rotate: 360 }}
        transition={{ duration: 0.7, repeat: Infinity, ease: 'linear' }}
        style={{ transformOrigin: '32px 23px' }}
      >
        <line x1="32" y1="16" x2="32" y2="30" stroke="white" strokeWidth="1.2" strokeLinecap="round" opacity="0.45" />
        <line x1="25" y1="23" x2="39" y2="23" stroke="white" strokeWidth="1.2" strokeLinecap="round" opacity="0.45" />
      </motion.g>
    </motion.svg>
  )
}

function AnimDelivered({ color }: { color: string }) {
  return (
    <svg width="36" height="36" viewBox="0 0 36 36" fill="none">
      <motion.circle
        cx="18"
        cy="18"
        r="14"
        stroke={color}
        strokeWidth="1.5"
        fill="none"
        animate={{ scale: [0.75, 1.4], opacity: [0.6, 0] }}
        transition={{ duration: 1.4, repeat: Infinity, ease: 'easeOut' }}
      />
      {([0, 60, 120, 180, 240, 300] as number[]).map((deg, i) => {
        const rad = (deg * Math.PI) / 180
        return (
          <motion.circle
            key={i}
            cx={18 + 14 * Math.cos(rad)}
            cy={18 + 14 * Math.sin(rad)}
            r={1.8}
            fill={i % 2 === 0 ? color : '#fbbf24'}
            animate={{ scale: [0, 1.3, 0], opacity: [0, 1, 0] }}
            transition={{ duration: 1.4, delay: i * 0.2, repeat: Infinity }}
          />
        )
      })}
      <circle cx="18" cy="18" r="11" fill={color} />
      <motion.path
        d="M11 18 L15.5 22.5 L25 13"
        stroke="white"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
        animate={{ pathLength: [0, 1] }}
        transition={{ duration: 0.6, delay: 0.15, repeat: Infinity, repeatDelay: 2.5 }}
      />
    </svg>
  )
}

// ── Track Order Section ────────────────────────────────────────
interface TrackOrder {
  id: string
  order_number: number | null
  customer_name: string
  address_text: string | null
  delivery_fee: number
  status: string
  created_at: string
  order_status: string
  total: number
  items: { item_name: string; qty: number; item_price: number }[]
}

const DELIVERY_STEPS = [
  { key: 'pending', labelKey: 'gm_step_received' as const, icon: Package },
  { key: 'preparing', labelKey: 'gm_step_preparing' as const, icon: Clock },
  { key: 'out_for_delivery', labelKey: 'gm_step_otw' as const, icon: Truck },
  { key: 'delivered', labelKey: 'gm_step_delivered' as const, icon: CheckCircle2 },
]

function stepIndex(status: string) {
  const i = DELIVERY_STEPS.findIndex(s => s.key === status)
  return i === -1 ? 0 : i
}

function TrackOrderSection({
  restaurantId,
  primaryColor,
  isDark,
  formatPrice,
}: {
  restaurantId: string
  primaryColor: string
  isDark: boolean
  formatPrice: (n: number) => string
}) {
  const { t } = useLanguage()
  const supabase = createClient()
  const [open, setOpen] = useState(false)
  const [phone, setPhone] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [orders, setOrders] = useState<TrackOrder[] | null>(null)
  const [expanded, setExpanded] = useState<string | null>(null)
  const [liveToast, setLiveToast] = useState<string | null>(null)

  const dimText = isDark ? 'rgba(255,255,255,0.45)' : '#9ca3af'
  const bodyText = isDark ? 'rgba(255,255,255,0.85)' : '#111827'
  const cardBg = isDark ? 'rgba(255,255,255,0.05)' : '#fff'
  const cardBorder = isDark ? 'rgba(255,255,255,0.10)' : '#e5e7eb'
  const inputBg = isDark ? 'rgba(255,255,255,0.07)' : '#f9fafb'

  const search = async () => {
    const raw = phone.trim()
    if (!raw) {
      setError(t.gm_err_enter_phone)
      return
    }
    setLoading(true)
    setError(null)
    setOrders(null)

    // Server-side (SECURITY DEFINER) phone match — RLS can't verify a
    // client-supplied filter, so the lookup itself must happen in the DB
    // function rather than as a raw anon SELECT on delivery_orders.
    const { data: rows, error: dErr } = await supabase.rpc('guest_track_delivery_orders', {
      p_restaurant_id: restaurantId,
      p_phone: raw,
    })

    if (dErr) {
      setError(t.gm_err_fetch)
      setLoading(false)
      return
    }
    const delivRows = (rows ?? []) as {
      id: string
      order_id: string
      customer_name: string
      address_text: string | null
      delivery_fee: number
      status: string
      created_at: string
      order_number: number | null
      order_status: string | null
      total: number | null
      items: { item_name: string; qty: number; item_price: number }[]
    }[]
    if (delivRows.length === 0) {
      setError(t.gm_err_no_orders)
      setLoading(false)
      return
    }

    const allResult: TrackOrder[] = delivRows.map(d => ({
      id: d.id,
      order_number: d.order_number ?? null,
      customer_name: d.customer_name,
      address_text: d.address_text,
      delivery_fee: d.delivery_fee,
      status: d.status,
      created_at: d.created_at,
      order_status: d.order_status ?? 'active',
      total: d.total ?? 0,
      items: d.items ?? [],
    }))

    const todayStr = new Date().toDateString()
    const result = allResult.filter(r => new Date(r.created_at).toDateString() === todayStr)

    if (result.length === 0) {
      setError(t.gm_err_no_orders_today)
      setLoading(false)
      return
    }

    setOrders(result)
    if (result.length > 0) setExpanded(result[0].id)
    setLoading(false)
  }

  const statusLabel = (s: string) => {
    const found = DELIVERY_STEPS.find(x => x.key === s)
    return found ? t[found.labelKey] : s.replace(/_/g, ' ')
  }

  // ── Live tracking ──────────────────────────────────────────
  // Re-runs the same phone lookup on a timer so a status change shows up
  // without the customer re-submitting. (Realtime can't be used: anon has no
  // SELECT on delivery_orders / delivery_notifications, so it never gets
  // their change events.)
  const trackedIds = orders?.map(o => o.id) ?? []
  const trackedIdsKey = trackedIds.join(',')
  const ordersRef = useRef(orders)
  ordersRef.current = orders

  useEffect(() => {
    if (trackedIds.length === 0) return
    const raw = phone.trim()
    const poll = async () => {
      const current = ordersRef.current ?? []
      if (current.every(o => o.status === 'delivered' || o.status === 'cancelled')) return
      const { data } = await supabase.rpc('guest_track_delivery_orders', {
        p_restaurant_id: restaurantId,
        p_phone: raw,
      })
      if (!Array.isArray(data)) return
      const statusById = new Map((data as { id: string; status: string }[]).map(d => [d.id, d.status]))
      const changed = current.find(o => statusById.has(o.id) && statusById.get(o.id) !== o.status)
      if (!changed) return
      setOrders(prev => prev?.map(o => (statusById.has(o.id) ? { ...o, status: statusById.get(o.id)! } : o)) ?? prev)
      setLiveToast(statusLabel(statusById.get(changed.id)!))
    }
    const timer = setInterval(poll, 15000)
    return () => clearInterval(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trackedIdsKey])

  useEffect(() => {
    if (!liveToast) return
    const t = setTimeout(() => setLiveToast(null), 6000)
    return () => clearTimeout(t)
  }, [liveToast])

  return (
    <div className="w-full max-w-sm mt-3 mx-auto px-4">
      {/* Toggle header */}
      <button
        onClick={() => setOpen(o => !o)}
        className="w-full flex items-center justify-between px-5 py-3.5 rounded-2xl transition-all active:scale-[0.98]"
        style={{
          background: open ? `${primaryColor}15` : isDark ? 'rgba(255,255,255,0.06)' : '#f3f4f6',
          border: `1.5px solid ${open ? primaryColor + '40' : isDark ? 'rgba(255,255,255,0.10)' : '#e5e7eb'}`,
        }}
      >
        <div className="flex items-center gap-2.5">
          <div
            className="w-8 h-8 rounded-xl flex items-center justify-center"
            style={{ background: `${primaryColor}20` }}
          >
            <Search className="w-4 h-4" style={{ color: primaryColor }} />
          </div>
          <span className="text-sm font-bold" style={{ color: bodyText }}>
            {t.gm_track_title}
          </span>
        </div>
        {open ? (
          <ChevronUp className="w-4 h-4" style={{ color: dimText }} />
        ) : (
          <ChevronDown className="w-4 h-4" style={{ color: dimText }} />
        )}
      </button>

      {liveToast && (
        <div
          className="mt-2 flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold animate-in fade-in slide-in-from-top-1"
          style={{ background: `${primaryColor}18`, border: `1px solid ${primaryColor}40`, color: bodyText }}
        >
          <Truck className="w-4 h-4 shrink-0" style={{ color: primaryColor }} />
          {liveToast}
        </div>
      )}

      {open && (
        <div
          className="mt-2 rounded-2xl px-4 py-4 space-y-3"
          style={{ background: cardBg, border: `1px solid ${cardBorder}` }}
        >
          {/* Hint */}
          <p className="text-xs" style={{ color: dimText }}>
            {t.gm_track_hint}
          </p>

          {/* Phone input */}
          <div className="flex gap-2">
            <div className="relative flex-1">
              <Phone className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4" style={{ color: dimText }} />
              <input
                type="tel"
                inputMode="tel"
                value={phone}
                onChange={e => {
                  setPhone(e.target.value)
                  setError(null)
                }}
                onKeyDown={e => e.key === 'Enter' && search()}
                placeholder={t.gm_phone_ph}
                className="w-full pl-10 pr-3 py-2.5 rounded-xl text-sm outline-none"
                style={{
                  background: inputBg,
                  border: `1px solid ${error ? 'rgba(239,68,68,0.4)' : isDark ? 'rgba(255,255,255,0.12)' : '#e5e7eb'}`,
                  color: bodyText,
                }}
              />
            </div>
            <button
              onClick={search}
              disabled={loading}
              className="px-4 py-2.5 rounded-xl text-sm font-bold transition-all active:scale-95 disabled:opacity-60 flex items-center gap-1.5"
              style={{ background: primaryColor, color: primaryColor === '#39ff14' ? '#000' : '#fff' }}
            >
              {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
            </button>
          </div>

          {error && (
            <p className="text-xs text-rose-400 flex items-center gap-1.5">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              {error}
            </p>
          )}

          {/* Results */}
          {orders &&
            orders.map(order => {
              const isCancelled = order.status === 'cancelled'
              const step = stepIndex(order.status)
              const isExpanded = expanded === order.id
              return (
                <div
                  key={order.id}
                  className="rounded-2xl overflow-hidden"
                  style={{ border: `1.5px solid ${isCancelled ? 'rgba(239,68,68,0.45)' : cardBorder}` }}
                >
                  {/* Order header row */}
                  <button
                    onClick={() => setExpanded(isExpanded ? null : order.id)}
                    className="w-full flex items-center justify-between px-4 py-3 text-left"
                    style={{
                      background: isCancelled ? 'rgba(239,68,68,0.07)' : isDark ? 'rgba(255,255,255,0.04)' : '#f9fafb',
                    }}
                  >
                    <div>
                      <p className="text-sm font-bold" style={{ color: bodyText }}>
                        {order.order_number ? `${t.gm_order} #${order.order_number}` : t.gm_order}
                        <span className="ml-2 text-xs font-normal" style={{ color: dimText }}>
                          {new Date(order.created_at).toLocaleDateString()}
                        </span>
                      </p>
                      {isCancelled ? (
                        <p className="text-xs mt-0.5 font-bold flex items-center gap-1" style={{ color: '#f87171' }}>
                          ⚠️ {t.gm_order_cancelled}
                        </p>
                      ) : (
                        <p className="text-xs mt-0.5 font-semibold" style={{ color: primaryColor }}>
                          {statusLabel(order.status)}
                        </p>
                      )}
                    </div>
                    {isExpanded ? (
                      <ChevronUp className="w-4 h-4 shrink-0" style={{ color: dimText }} />
                    ) : (
                      <ChevronDown className="w-4 h-4 shrink-0" style={{ color: dimText }} />
                    )}
                  </button>

                  {isExpanded && (
                    <div className="px-4 pb-4 space-y-3">
                      {/* Cancelled banner OR progress bar */}
                      {isCancelled ? (
                        <div
                          className="mt-3 flex items-start gap-3 px-4 py-3 rounded-2xl"
                          style={{ background: 'rgba(239,68,68,0.10)', border: '1px solid rgba(239,68,68,0.25)' }}
                        >
                          <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" style={{ color: '#f87171' }} />
                          <div>
                            <p className="text-sm font-bold" style={{ color: '#f87171' }}>
                              {t.gm_order_cancelled}
                            </p>
                            <p className="text-xs mt-0.5" style={{ color: 'rgba(248,113,113,0.75)' }}>
                              {t.gm_order_cancelled_body}
                            </p>
                          </div>
                        </div>
                      ) : (
                        <div className="pt-2">
                          {/* Animated character row — only active step shows its character */}
                          <div className="flex justify-between mb-1" style={{ height: 44 }}>
                            {DELIVERY_STEPS.map((s, i) => (
                              <div key={s.key} className="flex flex-1 justify-center items-end overflow-visible">
                                {i === step && s.key === 'preparing' && <AnimCookingPot color={primaryColor} />}
                                {i === step && s.key === 'out_for_delivery' && (
                                  <AnimDeliveryBike color={primaryColor} />
                                )}
                                {i === step && s.key === 'delivered' && <AnimDelivered color={primaryColor} />}
                              </div>
                            ))}
                          </div>
                          {/* Timeline nodes + connecting line */}
                          <div className="flex items-center justify-between relative">
                            <div
                              className="absolute top-4 left-0 right-0 h-0.5 mx-4"
                              style={{ background: isDark ? 'rgba(255,255,255,0.08)' : '#e5e7eb' }}
                            />
                            <div
                              className="absolute top-4 left-0 h-0.5 mx-4 transition-all duration-700"
                              style={{
                                background: primaryColor,
                                width: `${(step / (DELIVERY_STEPS.length - 1)) * (100 - 8)}%`,
                              }}
                            />
                            {DELIVERY_STEPS.map((s, i) => {
                              const Icon = s.icon
                              const done = i <= step
                              const isActive = i === step
                              return (
                                <div
                                  key={s.key}
                                  className="relative z-10 flex flex-col items-center gap-1"
                                  style={{ flex: 1 }}
                                >
                                  <motion.div
                                    className="w-8 h-8 rounded-full flex items-center justify-center"
                                    animate={
                                      isActive
                                        ? {
                                            boxShadow: [
                                              `0 0 0 0px ${primaryColor}40`,
                                              `0 0 0 6px ${primaryColor}22`,
                                              `0 0 0 0px ${primaryColor}00`,
                                            ],
                                          }
                                        : {}
                                    }
                                    transition={isActive ? { duration: 1.1, repeat: Infinity } : {}}
                                    style={{
                                      background: done ? primaryColor : isDark ? 'rgba(255,255,255,0.08)' : '#e5e7eb',
                                      boxShadow: done && !isActive ? `0 2px 8px ${primaryColor}50` : undefined,
                                    }}
                                  >
                                    <Icon
                                      className="w-3.5 h-3.5"
                                      style={{ color: done ? (primaryColor === '#39ff14' ? '#000' : '#fff') : dimText }}
                                    />
                                  </motion.div>
                                  <p
                                    className="text-[9px] font-semibold text-center leading-tight w-14"
                                    style={{ color: done ? primaryColor : dimText }}
                                  >
                                    {t[s.labelKey]}
                                  </p>
                                </div>
                              )
                            })}
                          </div>
                        </div>
                      )}

                      {/* Customer info */}
                      <div className="flex items-center gap-2 pt-1">
                        <User className="w-3.5 h-3.5 shrink-0" style={{ color: dimText }} />
                        <span className="text-xs" style={{ color: bodyText }}>
                          {order.customer_name}
                        </span>
                      </div>
                      {order.address_text && (
                        <div className="flex items-start gap-2">
                          <MapPin className="w-3.5 h-3.5 shrink-0 mt-0.5" style={{ color: dimText }} />
                          <span className="text-xs leading-relaxed line-clamp-2" style={{ color: dimText }}>
                            {order.address_text}
                          </span>
                        </div>
                      )}

                      {/* Items */}
                      {order.items.length > 0 &&
                        (() => {
                          const subtotal = order.items.reduce((s, i) => s + i.item_price * i.qty, 0)
                          const delivFee = order.delivery_fee ?? 0
                          const computed = subtotal + delivFee
                          const discount = order.total > 0 && order.total < computed ? computed - order.total : 0
                          const grandTotal = discount > 0 ? order.total : computed
                          return (
                            <div className="rounded-xl overflow-hidden" style={{ border: `1px solid ${cardBorder}` }}>
                              {order.items.map((item, idx) => (
                                <div
                                  key={idx}
                                  className="flex items-center justify-between px-3 py-2"
                                  style={{
                                    borderBottom: `1px solid ${cardBorder}`,
                                    background: isDark ? 'rgba(255,255,255,0.03)' : '#fafafa',
                                  }}
                                >
                                  <span className="text-xs font-semibold" style={{ color: bodyText }}>
                                    {item.qty}× {item.item_name}
                                  </span>
                                  <span className="text-xs font-bold" style={{ color: primaryColor }}>
                                    {formatPrice(item.item_price * item.qty)}
                                  </span>
                                </div>
                              ))}
                              {/* Subtotal */}
                              <div
                                className="flex items-center justify-between px-3 py-1.5"
                                style={{
                                  background: isDark ? 'rgba(255,255,255,0.03)' : '#fafafa',
                                  borderTop: `1px solid ${cardBorder}`,
                                }}
                              >
                                <span
                                  className="text-xs"
                                  style={{ color: isDark ? 'rgba(255,255,255,0.45)' : '#6b7280' }}
                                >
                                  {t.gm_subtotal}
                                </span>
                                <span
                                  className="text-xs"
                                  style={{ color: isDark ? 'rgba(255,255,255,0.45)' : '#6b7280' }}
                                >
                                  {formatPrice(subtotal)}
                                </span>
                              </div>
                              {/* Delivery fee */}
                              <div
                                className="flex items-center justify-between px-3 py-1.5"
                                style={{ background: isDark ? 'rgba(255,255,255,0.03)' : '#fafafa' }}
                              >
                                <span
                                  className="text-xs"
                                  style={{ color: isDark ? 'rgba(255,255,255,0.45)' : '#6b7280' }}
                                >
                                  {t.gm_delivery_fee}
                                </span>
                                <span
                                  className="text-xs"
                                  style={{ color: isDark ? 'rgba(255,255,255,0.45)' : '#6b7280' }}
                                >
                                  {delivFee === 0 ? t.gm_free : formatPrice(delivFee)}
                                </span>
                              </div>
                              {/* Discount */}
                              {discount > 0 && (
                                <div
                                  className="flex items-center justify-between px-3 py-1.5"
                                  style={{ background: isDark ? 'rgba(255,255,255,0.03)' : '#fafafa' }}
                                >
                                  <span className="text-xs text-emerald-500">{t.gm_discount}</span>
                                  <span className="text-xs text-emerald-500">-{formatPrice(discount)}</span>
                                </div>
                              )}
                              {/* Grand total */}
                              <div
                                className="flex items-center justify-between px-3 py-2.5"
                                style={{
                                  background: isDark ? 'rgba(255,255,255,0.05)' : '#f3f4f6',
                                  borderTop: `1px solid ${cardBorder}`,
                                }}
                              >
                                <span className="text-xs font-bold" style={{ color: bodyText }}>
                                  {t.gm_total}
                                </span>
                                <span className="text-sm font-extrabold" style={{ color: primaryColor }}>
                                  {formatPrice(grandTotal)}
                                </span>
                              </div>
                            </div>
                          )
                        })()}
                    </div>
                  )}
                </div>
              )
            })}
        </div>
      )}
    </div>
  )
}

// ── Main Page ──────────────────────────────────────────────────
export default function DeliveryOrderPage() {
  const { slug } = useParams<{ slug: string }>()
  const { t, isRTL } = useLanguage()
  const supabase = createClient()
  const { formatPrice } = useDefaultCurrency()
  const [restaurantId, setRestaurantId] = useState<string | null>(null)

  useEffect(() => {
    if (!slug) return
    supabase
      .from('restaurant_public')
      .select('id')
      .eq('menu_slug', slug)
      .maybeSingle()
      .then(({ data }) => {
        if (data?.id) setRestaurantId(data.id)
      })
  }, [slug]) // eslint-disable-line react-hooks/exhaustive-deps

  // Data
  const [restaurant, setRestaurant] = useState<Restaurant | null>(null)
  const [categories, setCategories] = useState<Category[]>([])
  const [events, setEvents] = useState<EventOffer[]>([])
  const [menuItems, setMenuItems] = useState<MenuItem[]>([])
  const [kitchenNotes, setKitchenNotes] = useState<KitchenNote[]>([])
  const [loading, setLoading] = useState(true)

  // Template
  const [tpl, setTpl] = useState<TplCfg>(TEMPLATE_CONFIGS.classic)
  const [primaryColor, setPrimaryColor] = useState('#f59e0b')
  const [categoryStyle, setCategoryStyle] = useState<TplCfg['catLayout']>('circles')
  const [itemStyle, setItemStyle] = useState<'grid' | 'list' | 'compact' | 'carousel'>('grid')
  const [socialStyle, setSocialStyle] = useState<'pills' | 'grid' | 'icons'>('pills')
  const [eventStyle, setEventStyle] = useState<'cards' | 'story' | 'banner'>('cards')
  const [showPrices, setShowPrices] = useState(true)
  const [showDescs, setShowDescs] = useState(true)
  const [welcomeText, setWelcomeText] = useState<string | null>(null)

  // Online menu toggle
  const [menuEnabled, setMenuEnabled] = useState(true)
  const [faceScanEnabled, setFaceScanEnabled] = useState(true)

  // Ordering-hours window
  const [orderHoursEnabled, setOrderHoursEnabled] = useState(false)
  const [orderOpenTime, setOrderOpenTime] = useState('10:00')
  const [orderCloseTime, setOrderCloseTime] = useState('23:00')
  const [nowTick, setNowTick] = useState(() => Date.now())

  // Delivery config
  const [deliveryEnabled, setDeliveryEnabled] = useState(false)
  const [deliveryFee, setDeliveryFee] = useState(0)
  const [minOrder, setMinOrder] = useState(0)
  const [estimatedTime, setEstimatedTime] = useState(30)
  const [freeDeliveryAbove, setFreeDeliveryAbove] = useState<number | null>(null)
  const [deliveryNote, setDeliveryNote] = useState('')

  // Story viewer
  const [storyIdx, setStoryIdx] = useState<number | null>(null)
  const [storyKey, setStoryKey] = useState(0)
  const storyTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const openStory = (idx: number) => {
    setStoryIdx(idx)
    setStoryKey(k => k + 1)
  }
  const closeStory = () => {
    setStoryIdx(null)
    if (storyTimer.current) clearTimeout(storyTimer.current)
  }
  const goPrev = (e: React.MouseEvent) => {
    e.stopPropagation()
    if (storyIdx !== null && storyIdx > 0) openStory(storyIdx - 1)
  }
  const goNext = (e: React.MouseEvent) => {
    e.stopPropagation()
    if (storyIdx !== null && storyIdx < events.length - 1) openStory(storyIdx + 1)
    else closeStory()
  }

  // Category / items nav
  const [activeId, setActiveId] = useState<string | null>(null)
  const [showItems, setShowItems] = useState(false)

  // Cart
  const [cart, setCart] = useState<Map<string, CartEntry>>(new Map())
  const [showCart, setShowCart] = useState(false)
  const [showModal, setShowModal] = useState(false)
  const [itemModalId, setItemModalId] = useState<string | null>(null)

  // Order
  const [placing, setPlacing] = useState(false)
  const [placeError, setPlaceError] = useState<string | null>(null)
  const [orderPlaced, setOrderPlaced] = useState(false)

  const cartCount = useMemo(() => [...cart.values()].reduce((s, e) => s + e.qty, 0), [cart])
  const cartTotal = useMemo(() => {
    let total = 0
    cart.forEach((entry, id) => {
      const item = menuItems.find(m => m.id === id)
      if (item) {
        const modPrice = entry.selectedOptions.reduce((s, o) => s + o.price, 0)
        total += (deliveryPrice(item) + modPrice) * entry.qty
      }
    })
    return total
  }, [cart, menuItems])

  const cartItems = useMemo(() => {
    const result: { item: MenuItem; entry: CartEntry }[] = []
    cart.forEach((entry, id) => {
      const item = menuItems.find(m => m.id === id)
      if (item) result.push({ item, entry })
    })
    return result
  }, [cart, menuItems])

  const effectiveDeliveryFee = freeDeliveryAbove !== null && cartTotal >= freeDeliveryAbove ? 0 : deliveryFee

  useEffect(() => {
    if (storyIdx === null) return
    storyTimer.current = setTimeout(() => {
      if (storyIdx < events.length - 1) openStory(storyIdx + 1)
      else closeStory()
    }, 10000)
    return () => {
      if (storyTimer.current) clearTimeout(storyTimer.current)
    }
  }, [storyIdx, storyKey]) // eslint-disable-line react-hooks/exhaustive-deps

  // Re-check the ordering window every 30s so it flips open/closed live
  useEffect(() => {
    if (!orderHoursEnabled) return
    setNowTick(Date.now())
    const id = setInterval(() => setNowTick(Date.now()), 30_000)
    return () => clearInterval(id)
  }, [orderHoursEnabled])

  const orderingOpen = !orderHoursEnabled || withinOrderingWindow(orderOpenTime, orderCloseTime, new Date(nowTick))

  // ── SWR: cached menu data (instant on repeat visits) ──────────
  const { data: menuData, isLoading: menuLoading } = useRestaurantMenu(restaurantId ?? null)
  const needsChoice = useItemsNeedingChoice(restaurantId ?? null)

  useEffect(() => {
    if (menuLoading) return
    if (!menuData?.restaurant) {
      setLoading(false)
      return
    }

    setRestaurant(menuData.restaurant as unknown as Restaurant)
    const deliveryItems = menuData.items.filter(i => i.available_delivery !== false)
    const deliveryCatIds = new Set(deliveryItems.map(i => i.category_id).filter(Boolean))
    setCategories(menuData.categories.filter(c => deliveryCatIds.has(c.id)) as unknown as Category[])
    setEvents(menuData.offers as unknown as EventOffer[])
    setMenuItems(deliveryItems as unknown as MenuItem[])
    setKitchenNotes(menuData.notes as unknown as KitchenNote[])

    // Load template
    if (menuData.template) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const d = menuData.template as any
      const tplId = (d.template ?? 'classic') as TemplateId
      setTpl(TEMPLATE_CONFIGS[tplId] ?? TEMPLATE_CONFIGS.classic)
      if (d.primary_color) setPrimaryColor(d.primary_color)
      if (d.category_style) setCategoryStyle(d.category_style)
      if (d.item_style) setItemStyle(d.item_style)
      if (d.social_style) setSocialStyle(d.social_style)
      if (d.event_style) setEventStyle(d.event_style)
      if (d.show_prices !== undefined) setShowPrices(d.show_prices)
      if (d.show_descriptions !== undefined) setShowDescs(d.show_descriptions)
      if (d.welcome_text) setWelcomeText(d.welcome_text)
      if (d.menu_enabled !== undefined) setMenuEnabled(d.menu_enabled)
      if (d.face_scan_enabled !== undefined) setFaceScanEnabled(d.face_scan_enabled)
      if (d.order_hours_enabled !== undefined) setOrderHoursEnabled(d.order_hours_enabled)
      if (d.order_open_time) setOrderOpenTime(d.order_open_time)
      if (d.order_close_time) setOrderCloseTime(d.order_close_time)
    }

    // Load delivery settings from restaurant.settings
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const rs = ((menuData.restaurant as any).settings ?? {}) as Record<string, unknown>
    setDeliveryEnabled(rs.delivery_enabled === true)
    setDeliveryFee(Number(rs.default_delivery_fee ?? 0))
    setMinOrder(Number(rs.min_order_amount ?? 0))
    setEstimatedTime(Number(rs.estimated_delivery_time ?? 30))
    setFreeDeliveryAbove(rs.free_delivery_above != null ? Number(rs.free_delivery_above) : null)
    setDeliveryNote(typeof rs.delivery_note === 'string' ? rs.delivery_note : '')

    setLoading(false)
  }, [menuData, menuLoading])

  const addOne = (id: string) => {
    if (needsChoice.has(id) && !cart.has(id)) {
      setItemModalId(id)
      return
    }
    setCart(prev => {
      const next = new Map(prev)
      const e = next.get(id)
      next.set(id, e ? { ...e, qty: e.qty + 1 } : { qty: 1, selectedOptions: [], noteIds: [], customNote: '' })
      return next
    })
  }

  const removeOne = (id: string) =>
    setCart(prev => {
      const next = new Map(prev)
      const e = next.get(id)
      if (!e) return prev
      if (e.qty <= 1) next.delete(id)
      else next.set(id, { ...e, qty: e.qty - 1 })
      return next
    })

  const confirmItem = (id: string, entry: CartEntry) => {
    setCart(prev => {
      const next = new Map(prev)
      if (entry.qty <= 0) next.delete(id)
      else next.set(id, entry)
      return next
    })
    setItemModalId(null)
  }

  const getQty = (id: string) => cart.get(id)?.qty ?? 0

  const placeOrder = async (
    custName: string,
    custPhone: string,
    lat: number | null,
    lng: number | null,
    address: string | null,
    couponCode: string | null = null,
    selfieUrl: string | null = null,
  ) => {
    if (!restaurant || cartItems.length === 0) return
    setPlacing(true)
    setPlaceError(null)

    // One server-side call (guest_place_delivery_order): items are re-priced
    // from the menu, the delivery fee and coupon are recomputed, and the order,
    // its items and the delivery row are written in one transaction. Only ids,
    // quantities and free-text notes go up — never a price. Modifier names are
    // added to each item's note server-side from option_ids.
    const items = cartItems.map(({ item, entry }) => {
      const noteParts = [
        ...entry.noteIds.map(nid => kitchenNotes.find(k => k.id === nid)?.text ?? '').filter(Boolean),
        entry.customNote.trim(),
      ].filter(Boolean)
      return {
        menu_item_id: item.id,
        qty: entry.qty,
        option_ids: entry.selectedOptions.map(o => o.option_id),
        note: noteParts.length > 0 ? noteParts.join(', ') : null,
      }
    })

    const { error } = await supabase.rpc('guest_place_delivery_order', {
      p_restaurant_id: restaurant.id,
      p_items: items,
      p_customer: { name: custName, phone: custPhone, lat, lng, address, selfie_url: selfieUrl },
      p_coupon_code: couponCode,
    })
    if (error) {
      console.error('[placeOrder]', error)
      setPlaceError(t.gm_err_create)
      setPlacing(false)
      return
    }

    sendPush(restaurant.id, 'delivery')

    setCart(new Map())
    setShowModal(false)
    setShowCart(false)
    setOrderPlaced(true)
    setPlacing(false)
  }

  // ── Render ──────────────────────────────────────────────────
  if (loading)
    return (
      <div className={`min-h-screen ${TEMPLATE_CONFIGS.classic.pageBg} flex items-center justify-center`}>
        <Loader2 className="w-8 h-8 text-amber-500 animate-spin" />
      </div>
    )
  if (!restaurant)
    return (
      <div className="min-h-screen bg-white flex items-center justify-center">
        <UtensilsCrossed className="w-10 h-10 text-gray-200" />
      </div>
    )
  if (!menuEnabled)
    return (
      <div className={`min-h-screen ${tpl.pageBg} flex flex-col items-center justify-center gap-4 px-6 text-center`}>
        <div
          className="w-16 h-16 rounded-2xl flex items-center justify-center"
          style={{ background: `${primaryColor}20` }}
        >
          <UtensilsCrossed className="w-8 h-8" style={{ color: primaryColor }} />
        </div>
        <h2 className={`text-xl font-bold ${tpl.nameColor}`}>{t.gm_menu_unavailable}</h2>
        <p className={`text-sm ${tpl.welcomeColor}`}>{t.gm_menu_offline_body.replace('{name}', restaurant.name)}</p>
        <MenuLanguageSwitcher isDark={tpl.isDark} accent={primaryColor} />
      </div>
    )
  if (!deliveryEnabled)
    return (
      <div className={`min-h-screen ${tpl.pageBg} flex flex-col items-center justify-center gap-4 px-6 text-center`}>
        <div
          className="w-16 h-16 rounded-2xl flex items-center justify-center"
          style={{ background: `${primaryColor}20` }}
        >
          <Truck className="w-8 h-8" style={{ color: primaryColor }} />
        </div>
        <h2 className={`text-xl font-bold ${tpl.nameColor}`}>{t.gm_delivery_unavailable}</h2>
        <p className={`text-sm ${tpl.welcomeColor}`}>{t.gm_delivery_off_body.replace('{name}', restaurant.name)}</p>
        <MenuLanguageSwitcher isDark={tpl.isDark} accent={primaryColor} />
      </div>
    )

  // Menu colour drives buttons, prices and qty steppers (not the template's fixed palette).
  const onAccent = textOnAccent(primaryColor)
  const accentBtn = { background: primaryColor, color: onAccent }
  const accentText = { color: primaryColor }
  const qtyBox = { background: `${primaryColor}14`, borderColor: `${primaryColor}40` }

  const rst = (restaurant.settings ?? {}) as Record<string, string>
  const socialLinks = [
    {
      key: 'facebook',
      value: rst.facebook ?? '',
      label: 'Facebook',
      icon: <FacebookIcon className="w-5 h-5" />,
      iconBg: '#1877f2',
      textColor: '#1877f2',
      borderColor: '#bfdbfe',
    },
    {
      key: 'instagram',
      value: rst.instagram ?? '',
      label: 'Instagram',
      icon: <InstagramIcon className="w-5 h-5" />,
      iconBg: '#e1306c',
      textColor: '#e1306c',
      borderColor: '#fbcfe8',
    },
    {
      key: 'snapchat',
      value: rst.snapchat ?? '',
      label: 'Snapchat',
      icon: <SnapchatIcon className="w-5 h-5" />,
      iconBg: '#fffc00',
      textColor: '#ca8a04',
      borderColor: '#fef08a',
    },
    {
      key: 'whatsapp',
      value: rst.whatsapp ?? '',
      label: 'WhatsApp',
      icon: <WhatsAppIcon className="w-5 h-5" />,
      iconBg: '#25d366',
      textColor: '#16a34a',
      borderColor: '#bbf7d0',
    },
    {
      key: 'tiktok',
      value: rst.tiktok ?? '',
      label: 'TikTok',
      icon: <TikTokIcon className="w-5 h-5" />,
      iconBg: '#010101',
      textColor: '#111827',
      borderColor: '#e5e7eb',
    },
    {
      key: 'twitter',
      value: rst.twitter ?? '',
      label: 'X',
      icon: <TwitterXIcon className="w-5 h-5" />,
      iconBg: '#14171a',
      textColor: '#111827',
      borderColor: '#e5e7eb',
    },
    {
      key: 'youtube',
      value: rst.youtube ?? '',
      label: 'YouTube',
      icon: <YoutubeIcon className="w-5 h-5" />,
      iconBg: '#ff0000',
      textColor: '#dc2626',
      borderColor: '#fecaca',
    },
    {
      key: 'maps',
      value: rst.maps_url ?? '',
      label: t.gm_location,
      icon: <MapPin className="w-5 h-5" />,
      iconBg: '#10b981',
      textColor: '#059669',
      borderColor: '#a7f3d0',
    },
  ].filter(s => s.value.trim() !== '')

  return (
    <div className={`min-h-screen ${tpl.pageBg} flex flex-col items-center pt-6 sm:pt-14 text-center pb-28`}>
      <style>{`.scroll-hide::-webkit-scrollbar{display:none}`}</style>

      {/* Logo */}
      <motion.div
        initial={{ opacity: 0, y: 28 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
        className="w-20 h-20 sm:w-32 sm:h-32 rounded-full overflow-hidden shadow-xl relative"
        style={{ outline: `4px solid ${primaryColor}`, outlineOffset: '4px', background: '#f3f4f6' }}
      >
        {restaurant.logo_url ? (
          <NextImage src={restaurant.logo_url} alt={restaurant.name} fill className="object-cover" />
        ) : (
          <div className="w-full h-full flex items-center justify-center" style={{ background: primaryColor }}>
            <span className="text-white text-5xl font-bold">{restaurant.name.charAt(0).toUpperCase()}</span>
          </div>
        )}
      </motion.div>

      {/* Name */}
      <motion.h1
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.65, ease: [0.22, 1, 0.36, 1], delay: 0.13 }}
        className={`mt-2 sm:mt-4 text-xl sm:text-2xl font-bold tracking-tight px-6 ${tpl.nameColor}`}
      >
        {restaurant.name}
      </motion.h1>

      {/* Delivery badge */}
      <motion.span
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1], delay: 0.24 }}
        className="mt-1 inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-sm font-semibold"
        style={{ background: `${primaryColor}18`, color: primaryColor }}
      >
        <Truck className="w-3.5 h-3.5" /> {t.gm_delivery_order}
      </motion.span>

      {/* Delivery info strip */}
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1], delay: 0.35 }}
        className="mt-2 flex items-center gap-3 text-xs flex-wrap justify-center"
        style={{ color: tpl.isDark ? 'rgba(255,255,255,0.40)' : '#9ca3af' }}
      >
        <span className="flex items-center gap-1">
          <Clock className="w-3.5 h-3.5" /> ~{estimatedTime} {t.gm_minutes}
        </span>
        <span>·</span>
        <span className="flex items-center gap-1">
          <Package className="w-3.5 h-3.5" />
          {effectiveDeliveryFee === 0 && deliveryFee > 0 ? (
            <span className="text-emerald-500 font-semibold">{t.gm_free_delivery}</span>
          ) : (
            `${t.gm_fee_prefix} ${formatPrice(deliveryFee)}`
          )}
        </span>
        {minOrder > 0 && (
          <>
            <span>·</span>
            <span>
              {t.gm_min_prefix} {formatPrice(minOrder)}
            </span>
          </>
        )}
        {freeDeliveryAbove !== null && effectiveDeliveryFee > 0 && (
          <>
            <span>·</span>
            <span className="text-emerald-500">
              {t.gm_free_above} {formatPrice(freeDeliveryAbove)}
            </span>
          </>
        )}
      </motion.div>

      {/* Delivery note */}
      {deliveryNote && (
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1], delay: 0.42 }}
          className="mt-2 flex items-start gap-1.5 text-xs max-w-xs text-center"
          style={{ color: tpl.isDark ? 'rgba(255,255,255,0.40)' : '#9ca3af' }}
        >
          <MapPin className="w-3 h-3 shrink-0 mt-0.5" />
          <span>{deliveryNote}</span>
        </motion.div>
      )}

      {/* Welcome */}
      <motion.p
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1], delay: 0.46 }}
        className={`mt-1 text-sm px-8 ${tpl.welcomeColor}`}
      >
        {welcomeText ?? t.gm_welcome_delivery}
      </motion.p>

      {/* Language picker */}
      <MenuLanguageSwitcher isDark={tpl.isDark} accent={primaryColor} />

      {/* Order placed banner */}
      {orderPlaced && (
        <div className="mx-6 mt-5 w-full max-w-sm flex items-start gap-3 p-4 rounded-2xl bg-emerald-50 border border-emerald-200">
          <CheckCircle2 className="w-5 h-5 text-emerald-500 shrink-0 mt-0.5" />
          <div className="text-left">
            <p className="text-sm font-bold text-emerald-700">{t.gm_order_placed}</p>
            <p className="text-xs text-emerald-600 mt-0.5">{t.gm_order_placed_body}</p>
          </div>
          <button onClick={() => setOrderPlaced(false)} className="ml-auto text-emerald-400 hover:text-emerald-600">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* ── Track Order ── */}
      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1], delay: 0.57 }}
        className="w-full flex flex-col items-center"
      >
        <TrackOrderSection
          restaurantId={restaurantId ?? ''}
          primaryColor={primaryColor}
          isDark={tpl.isDark}
          formatPrice={formatPrice}
        />
      </motion.div>

      {/* ── Ordering closed notice ── */}
      {!orderingOpen && (
        <motion.div
          initial={{ opacity: 0, y: 16, scale: 0.97 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
          className="w-full max-w-sm mt-5 mx-auto px-4"
        >
          <div
            className="relative overflow-hidden rounded-3xl p-5"
            style={{
              background: tpl.isDark
                ? `linear-gradient(160deg, ${primaryColor}26, ${primaryColor}0d)`
                : `linear-gradient(160deg, ${primaryColor}1f, ${primaryColor}08)`,
              border: `1px solid ${primaryColor}33`,
              boxShadow: `0 18px 40px -18px ${primaryColor}66`,
            }}
          >
            {/* soft corner glow */}
            <div
              className="pointer-events-none absolute -top-12 -end-12 w-36 h-36 rounded-full blur-3xl"
              style={{ background: `${primaryColor}33` }}
            />

            <div className="relative flex flex-col items-center text-center gap-3">
              {/* icon badge */}
              <div
                className="relative w-14 h-14 rounded-2xl flex items-center justify-center shrink-0"
                style={{ background: `${primaryColor}22`, border: `1px solid ${primaryColor}44` }}
              >
                <Clock className="w-7 h-7" style={{ color: primaryColor }} />
                <span
                  className="absolute -top-1 -end-1 w-3.5 h-3.5 rounded-full"
                  style={{ background: '#ef4444', boxShadow: `0 0 0 3px ${tpl.isDark ? '#0d1420' : '#fdeeee'}` }}
                />
              </div>

              <div>
                <p
                  className="text-base font-extrabold tracking-tight"
                  style={{ color: tpl.isDark ? '#fff' : '#111827' }}
                >
                  {t.gm_ordering_closed}
                </p>
                <p
                  className="text-xs mt-1 leading-relaxed mx-auto max-w-[15rem]"
                  style={{ color: tpl.isDark ? 'rgba(255,255,255,0.55)' : '#6b7280' }}
                >
                  {t.gm_ordering_closed_body}
                </p>
              </div>

              {/* hours pill */}
              <div
                className="inline-flex items-center gap-2 px-4 py-2 rounded-full text-xs font-bold tabular-nums"
                style={{
                  background: tpl.isDark ? 'rgba(255,255,255,0.07)' : '#ffffff',
                  border: `1px solid ${primaryColor}33`,
                  color: primaryColor,
                  boxShadow: tpl.isDark ? 'none' : `0 4px 12px ${primaryColor}1f`,
                }}
              >
                <span className="w-1.5 h-1.5 rounded-full" style={{ background: primaryColor }} />
                {fmtHour(orderOpenTime)}
                <span className="opacity-40">–</span>
                {fmtHour(orderCloseTime)}
              </div>
            </div>
          </div>
        </motion.div>
      )}

      {/* ── Category navigation ── */}
      {orderingOpen && categories.length > 0 && (
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.65, ease: [0.22, 1, 0.36, 1], delay: 0.68 }}
          className="w-full mt-3 sm:mt-6 overflow-x-hidden"
        >
          {categoryStyle === 'circles' ? (
            <div
              className="scroll-hide flex gap-3 sm:gap-5 overflow-x-auto px-4 sm:px-6 py-2 sm:py-4 justify-center-safe"
              style={{ scrollbarWidth: 'none', overflowY: 'visible' } as React.CSSProperties}
            >
              {categories.map(cat => {
                const isActive = activeId === cat.id
                return (
                  <button
                    key={cat.id}
                    onClick={() => {
                      setActiveId(cat.id)
                      setShowItems(true)
                    }}
                    className="flex flex-col items-center gap-2.5 sm:gap-4 shrink-0 focus:outline-none"
                  >
                    <div
                      className="w-20 h-20 sm:w-28 sm:h-28 rounded-full flex items-center justify-center overflow-hidden shadow-md transition-all duration-200"
                      style={{
                        background: cat.color,
                        outline: isActive ? `3px solid ${primaryColor}` : 'none',
                        outlineOffset: '3px',
                        boxShadow: isActive ? `0 6px 20px ${primaryColor}55` : '0 3px 10px rgba(0,0,0,0.12)',
                        transform: isActive ? 'scale(1.12)' : 'scale(1)',
                      }}
                    >
                      {cat.icon ? (
                        <span
                          className="flex items-center justify-center w-full h-full leading-none sm:text-[6rem]"
                          style={{ fontSize: '3.9rem', lineHeight: 1 }}
                        >
                          {cat.icon}
                        </span>
                      ) : (
                        <span className="text-white text-6xl sm:text-7xl font-bold leading-none">
                          {cat.name.charAt(0).toUpperCase()}
                        </span>
                      )}
                    </div>
                    <span
                      className="relative z-[1] text-xs font-semibold w-12 sm:w-16 text-center leading-tight line-clamp-1"
                      style={{ color: isActive ? primaryColor : tpl.isDark ? '#9ca3af' : '#6b7280' }}
                    >
                      {cat.name}
                    </span>
                  </button>
                )
              })}
            </div>
          ) : categoryStyle === 'square' ? (
            <div
              className="scroll-hide flex gap-3 overflow-x-auto px-6 py-3 justify-center-safe"
              style={{ scrollbarWidth: 'none' } as React.CSSProperties}
            >
              {categories.map(cat => {
                const isActive = activeId === cat.id
                return (
                  <button
                    key={cat.id}
                    onClick={() => {
                      setActiveId(cat.id)
                      setShowItems(true)
                    }}
                    className="flex flex-col items-center gap-2 shrink-0 focus:outline-none"
                  >
                    <div
                      className="w-20 h-20 rounded-2xl flex items-center justify-center shadow-md transition-all duration-200"
                      style={{
                        background: cat.color,
                        outline: isActive ? `3px solid ${primaryColor}` : 'none',
                        outlineOffset: '3px',
                        boxShadow: isActive ? `0 6px 20px ${primaryColor}55` : '0 3px 10px rgba(0,0,0,0.12)',
                        transform: isActive ? 'scale(1.08)' : 'scale(1)',
                      }}
                    >
                      {cat.icon ? (
                        <span style={{ fontSize: '2.8rem', lineHeight: 1 }}>{cat.icon}</span>
                      ) : (
                        <span className="text-white text-2xl font-bold">{cat.name.charAt(0).toUpperCase()}</span>
                      )}
                    </div>
                    <span
                      className="relative z-[1] text-xs font-semibold w-14 text-center leading-tight line-clamp-1 transition-colors"
                      style={{ color: isActive ? primaryColor : tpl.isDark ? '#9ca3af' : '#6b7280' }}
                    >
                      {cat.name}
                    </span>
                  </button>
                )
              })}
            </div>
          ) : categoryStyle === 'horizontal' ? (
            <div className="flex flex-col gap-2 px-4 max-w-lg mx-auto w-full">
              {categories.map(cat => {
                const isActive = activeId === cat.id
                return (
                  <button
                    key={cat.id}
                    onClick={() => {
                      setActiveId(cat.id)
                      setShowItems(true)
                    }}
                    className="flex items-center gap-3 px-4 py-3 rounded-2xl transition-all active:scale-[0.98] text-left"
                    style={{
                      background: isActive ? `${primaryColor}18` : tpl.isDark ? 'rgba(255,255,255,0.05)' : '#f9fafb',
                      borderLeft: `4px solid ${isActive ? primaryColor : cat.color}`,
                    }}
                  >
                    <div
                      className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
                      style={{ background: cat.color }}
                    >
                      {cat.icon ? (
                        <span style={{ fontSize: '1.5rem', lineHeight: 1 }}>{cat.icon}</span>
                      ) : (
                        <span className="text-white text-base font-bold">{cat.name.charAt(0).toUpperCase()}</span>
                      )}
                    </div>
                    <span
                      className="text-sm font-semibold flex-1"
                      style={{ color: isActive ? primaryColor : tpl.isDark ? '#e5e7eb' : '#374151' }}
                    >
                      {cat.name}
                    </span>
                    <span className="text-xs" style={{ color: tpl.isDark ? '#6b7280' : '#9ca3af' }}>
                      {menuItems.filter(i => i.category_id === cat.id).length} items
                    </span>
                  </button>
                )
              })}
            </div>
          ) : (
            <div
              className="scroll-hide flex gap-2 overflow-x-auto px-6 py-3 justify-center-safe"
              style={{ scrollbarWidth: 'none' } as React.CSSProperties}
            >
              {categories.map(cat => {
                const isActive = activeId === cat.id
                return (
                  <button
                    key={cat.id}
                    onClick={() => {
                      setActiveId(cat.id)
                      setShowItems(true)
                    }}
                    className="shrink-0 flex items-center gap-2 px-4 py-2 rounded-full text-sm font-semibold transition-all active:scale-95"
                    style={
                      isActive
                        ? { background: cat.color, color: '#fff', boxShadow: `0 4px 12px ${cat.color}50` }
                        : {
                            background: tpl.isDark ? 'rgba(255,255,255,0.08)' : '#f3f4f6',
                            color: tpl.isDark ? 'rgba(255,255,255,0.5)' : '#6b7280',
                          }
                    }
                  >
                    {cat.icon && <span className="text-base leading-none">{cat.icon}</span>}
                    {cat.name}
                  </button>
                )
              })}
            </div>
          )}
        </motion.div>
      )}

      {/* ── Items view ── */}
      {orderingOpen &&
        showItems &&
        activeId &&
        (() => {
          const activeCat = categories.find(c => c.id === activeId)
          const catItems = menuItems.filter(i => i.category_id === activeId)
          const catIdx = categories.findIndex(c => c.id === activeId)
          const prevCat = catIdx > 0 ? categories[catIdx - 1] : null
          const nextCat = categories[catIdx + 1] ?? null
          return (
            <div className={`w-full mx-auto mt-4 px-4 pb-10 text-start ${itemStyle === 'carousel' ? '' : 'max-w-lg'}`}>
              <button
                onClick={() => setShowItems(false)}
                className={`mb-4 ms-2 inline-flex items-center gap-2 ps-3 pe-5 py-2.5 rounded-xl text-base font-bold shadow-md transition-all active:scale-95 active:brightness-90`}
                style={accentBtn}
              >
                {isRTL ? <ChevronRight className="w-5 h-5" /> : <ChevronLeft className="w-5 h-5" />} {t.gm_back}
              </button>
              {activeCat && (
                <div className="flex items-center gap-2 mb-4 px-2">
                  <span className="w-3 h-3 rounded-full" style={{ background: activeCat.color }} />
                  <h2 className={`text-lg font-bold ${tpl.sectionTitle}`}>{activeCat.name}</h2>
                  <span className="text-sm text-gray-400">({catItems.length})</span>
                </div>
              )}
              {catItems.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-16 gap-3">
                  <UtensilsCrossed className="w-10 h-10 text-gray-200" />
                  <p className="text-gray-400 text-sm">{t.gm_no_items}</p>
                </div>
              ) : itemStyle === 'carousel' ? (
                // Horizontal slider — swiping past either end opens the prev / next category
                <HorizontalItemRail
                  key={activeId}
                  items={catItems}
                  prev={prevCat}
                  next={nextCat}
                  onPrev={() => {
                    if (prevCat) setActiveId(prevCat.id)
                  }}
                  onNext={() => {
                    if (nextCat) setActiveId(nextCat.id)
                  }}
                  accent={primaryColor}
                  isDark={tpl.isDark}
                  renderItem={item => {
                    const qty = getQty(item.id)
                    return (
                      <div
                        className={`flex-1 rounded-2xl border shadow-sm overflow-hidden flex flex-col ${tpl.itemCardBg} ${tpl.itemCardBorder}`}
                        style={{ boxShadow: qty > 0 ? `0 0 0 2px ${primaryColor}` : undefined }}
                      >
                        <div className="relative w-full aspect-[4/3] bg-gray-50">
                          {item.image_url ? (
                            <NextImage
                              src={item.image_url}
                              alt={item.name}
                              fill
                              sizes="(min-width: 1024px) 288px, (min-width: 640px) 256px, 72vw"
                              className="object-cover"
                            />
                          ) : (
                            <div className="absolute inset-0 flex items-center justify-center">
                              <UtensilsCrossed className="w-6 h-6 text-gray-200" />
                            </div>
                          )}
                          {qty > 0 && (
                            <div
                              className="absolute top-2 start-2 w-6 h-6 rounded-full flex items-center justify-center shadow"
                              style={{ background: primaryColor }}
                            >
                              <span className="text-white text-xs font-bold">{qty}</span>
                            </div>
                          )}
                        </div>
                        <div className="p-3 flex-1 flex flex-col gap-1">
                          <p className={`text-sm font-bold line-clamp-2 leading-snug ${tpl.itemNameColor}`}>
                            {item.name}
                          </p>
                          {showDescs && item.description && (
                            <p
                              className="text-xs line-clamp-2 leading-snug"
                              style={{ color: tpl.isDark ? 'rgba(255,255,255,0.35)' : '#9ca3af' }}
                            >
                              {item.description}
                            </p>
                          )}
                          {showPrices && (
                            <p className={`text-sm font-extrabold mt-auto pt-1`} style={accentText}>
                              {formatPrice(deliveryPrice(item))}
                            </p>
                          )}
                        </div>
                        <div className="px-3 pb-3">
                          {qty === 0 ? (
                            <button
                              onClick={() => addOne(item.id)}
                              className={`w-full flex items-center justify-center gap-1 py-2 rounded-xl text-sm font-bold transition-all active:scale-95 active:brightness-90`}
                              style={accentBtn}
                            >
                              <Plus className="w-4 h-4" /> {t.gm_add}
                            </button>
                          ) : (
                            <div className={`flex items-center justify-between rounded-xl border`} style={qtyBox}>
                              <button
                                onClick={() => removeOne(item.id)}
                                className={`w-9 h-9 flex items-center justify-center active:scale-90 transition-all`}
                                style={accentText}
                              >
                                <Minus className="w-4 h-4" />
                              </button>
                              <span className={`text-sm font-bold tabular-nums flex-1 text-center`} style={accentText}>
                                {qty}
                              </span>
                              <button
                                onClick={() => addOne(item.id)}
                                className={`w-9 h-9 flex items-center justify-center active:scale-90 transition-all`}
                                style={accentText}
                              >
                                <Plus className="w-4 h-4" />
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    )
                  }}
                />
              ) : itemStyle === 'list' ? (
                <div className="space-y-3">
                  {catItems.map(item => {
                    const qty = getQty(item.id)
                    return (
                      <div
                        key={item.id}
                        className={`flex gap-3 rounded-2xl border shadow-sm overflow-hidden ${tpl.itemCardBg} ${tpl.itemCardBorder}`}
                        style={{ boxShadow: qty > 0 ? `0 0 0 2px ${primaryColor}` : undefined }}
                      >
                        <div className="w-48 sm:w-56 aspect-[3/2] self-center shrink-0 bg-gray-100 overflow-hidden relative">
                          {item.image_url ? (
                            <NextImage src={item.image_url} alt={item.name} fill className="object-cover" />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center">
                              <UtensilsCrossed className="w-5 h-5 text-gray-200" />
                            </div>
                          )}
                        </div>
                        <div className="flex flex-col justify-center flex-1 py-3 pe-3 gap-1.5">
                          <p className={`text-sm font-bold line-clamp-1 ${tpl.itemNameColor}`}>{item.name}</p>
                          {showDescs && item.description && (
                            <p
                              className="text-xs line-clamp-1"
                              style={{ color: tpl.isDark ? 'rgba(255,255,255,0.4)' : '#9ca3af' }}
                            >
                              {item.description}
                            </p>
                          )}
                          <div className="flex items-center justify-between mt-0.5 mb-1">
                            {showPrices && (
                              <p className={`text-sm font-extrabold`} style={accentText}>
                                {formatPrice(deliveryPrice(item))}
                              </p>
                            )}
                            {qty === 0 ? (
                              <button
                                onClick={() => addOne(item.id)}
                                className={`flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-bold transition-all active:scale-95 active:brightness-90`}
                                style={accentBtn}
                              >
                                <Plus className="w-3.5 h-3.5" /> {t.gm_add}
                              </button>
                            ) : (
                              <div className={`flex items-center rounded-xl border`} style={qtyBox}>
                                <button
                                  onClick={() => removeOne(item.id)}
                                  className={`w-8 h-8 flex items-center justify-center active:scale-90`}
                                  style={accentText}
                                >
                                  <Minus className="w-3.5 h-3.5" />
                                </button>
                                <span className={`text-xs font-bold w-5 text-center tabular-nums`} style={accentText}>
                                  {qty}
                                </span>
                                <button
                                  onClick={() => addOne(item.id)}
                                  className={`w-8 h-8 flex items-center justify-center active:scale-90`}
                                  style={accentText}
                                >
                                  <Plus className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>
              ) : itemStyle === 'compact' ? (
                <div className="divide-y" style={{ borderColor: tpl.isDark ? 'rgba(255,255,255,0.07)' : '#f3f4f6' }}>
                  {catItems.map(item => {
                    const qty = getQty(item.id)
                    return (
                      <div
                        key={item.id}
                        className="flex items-center gap-3 py-3 px-2 transition-all"
                        style={{ background: qty > 0 ? `${primaryColor}0d` : undefined }}
                      >
                        <div className="flex-1 min-w-0">
                          <p className={`text-sm font-semibold ${tpl.itemNameColor}`}>{item.name}</p>
                          {showDescs && item.description && (
                            <p
                              className="text-xs mt-0.5 line-clamp-1"
                              style={{ color: tpl.isDark ? 'rgba(255,255,255,0.35)' : '#9ca3af' }}
                            >
                              {item.description}
                            </p>
                          )}
                          {showPrices && (
                            <p className={`text-xs font-bold mt-1`} style={accentText}>
                              {formatPrice(deliveryPrice(item))}
                            </p>
                          )}
                        </div>
                        {qty === 0 ? (
                          <button
                            onClick={() => addOne(item.id)}
                            className="w-8 h-8 rounded-full flex items-center justify-center shrink-0 active:scale-90 transition-all"
                            style={{ background: primaryColor }}
                          >
                            <Plus className="w-4 h-4 text-white" />
                          </button>
                        ) : (
                          <div className={`flex items-center rounded-xl border shrink-0`} style={qtyBox}>
                            <button
                              onClick={() => removeOne(item.id)}
                              className={`w-8 h-8 flex items-center justify-center active:scale-90`}
                              style={accentText}
                            >
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                            <span className={`text-xs font-bold w-5 text-center tabular-nums`} style={accentText}>
                              {qty}
                            </span>
                            <button
                              onClick={() => addOne(item.id)}
                              className={`w-8 h-8 flex items-center justify-center active:scale-90`}
                              style={accentText}
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3">
                  {catItems.map(item => {
                    const qty = getQty(item.id)
                    return (
                      <div
                        key={item.id}
                        className={`rounded-2xl border shadow-sm overflow-hidden flex flex-col relative ${tpl.itemCardBg} ${tpl.itemCardBorder}`}
                        style={{ boxShadow: qty > 0 ? `0 0 0 2px ${primaryColor}` : undefined }}
                      >
                        <div className="relative w-full aspect-[3/2] bg-gray-50">
                          {item.image_url ? (
                            <NextImage src={item.image_url} alt={item.name} fill className="object-cover" />
                          ) : (
                            <div className="absolute inset-0 flex items-center justify-center">
                              <UtensilsCrossed className="w-5 h-5 text-gray-200" />
                            </div>
                          )}
                          {qty > 0 && (
                            <div
                              className="absolute top-1.5 left-1.5 w-5 h-5 rounded-full flex items-center justify-center shadow"
                              style={{ background: primaryColor }}
                            >
                              <span className="text-white text-[10px] font-bold">{qty}</span>
                            </div>
                          )}
                        </div>
                        <div className="p-2 flex-1 flex flex-col gap-1">
                          <p className={`text-xs font-bold line-clamp-2 leading-snug ${tpl.itemNameColor}`}>
                            {item.name}
                          </p>
                          {showDescs && item.description && (
                            <p
                              className="text-[10px] line-clamp-2 leading-snug"
                              style={{ color: tpl.isDark ? 'rgba(255,255,255,0.35)' : '#9ca3af' }}
                            >
                              {item.description}
                            </p>
                          )}
                          {showPrices && (
                            <p className={`text-xs font-extrabold mt-auto`} style={accentText}>
                              {formatPrice(deliveryPrice(item))}
                            </p>
                          )}
                        </div>
                        <div className="px-2 pb-2">
                          {qty === 0 ? (
                            <button
                              onClick={() => addOne(item.id)}
                              className={`w-full flex items-center justify-center gap-1 py-1.5 rounded-xl text-xs font-bold transition-all active:scale-95 active:brightness-90`}
                              style={accentBtn}
                            >
                              <Plus className="w-3.5 h-3.5" /> {t.gm_add}
                            </button>
                          ) : (
                            <div className={`flex items-center justify-between rounded-xl border`} style={qtyBox}>
                              <button
                                onClick={() => removeOne(item.id)}
                                className={`w-8 h-8 flex items-center justify-center active:scale-90 transition-all`}
                                style={accentText}
                              >
                                <Minus className="w-3.5 h-3.5" />
                              </button>
                              <span className={`text-xs font-bold tabular-nums flex-1 text-center`} style={accentText}>
                                {qty}
                              </span>
                              <button
                                onClick={() => addOne(item.id)}
                                className={`w-8 h-8 flex items-center justify-center active:scale-90 transition-all`}
                                style={accentText}
                              >
                                <Plus className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )
        })()}

      {/* ── Events & Social ── */}
      {(!showItems || !orderingOpen) && (
        <>
          {events.length > 0 && (
            <motion.div
              className="w-full mt-6"
              initial={{ opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.75, ease: [0.22, 1, 0.36, 1], delay: 0.84 }}
            >
              <h2 className={`text-lg font-bold mb-3 px-4 text-center ${tpl.sectionTitle}`}>{t.gm_events_offers}</h2>
              {eventStyle === 'story' ? (
                <div
                  className="scroll-hide flex gap-4 overflow-x-auto pb-4 pt-2 px-4 justify-center-safe"
                  style={{ scrollbarWidth: 'none' } as React.CSSProperties}
                >
                  {events.map((ev, idx) => (
                    <motion.div
                      key={ev.id}
                      onClick={() => openStory(idx)}
                      initial={{ opacity: 0, y: 32, scale: 0.92 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      transition={{ duration: 0.65, ease: [0.22, 1, 0.36, 1], delay: 0.84 + idx * 0.12 }}
                      className="shrink-0 flex flex-col items-center gap-2 cursor-pointer active:scale-95 transition-transform"
                    >
                      <div
                        className="relative w-20 h-20 rounded-full overflow-hidden shadow-lg"
                        style={{ outline: `3px solid ${primaryColor}`, outlineOffset: '3px', background: '#f3f4f6' }}
                      >
                        {ev.image_url ? (
                          <NextImage src={ev.image_url} alt={ev.title} fill className="object-cover" />
                        ) : (
                          <div className="absolute inset-0 bg-gradient-to-br from-amber-400 to-orange-500" />
                        )}
                      </div>
                      <p
                        className={`text-xs font-semibold text-center w-20 leading-tight line-clamp-2 ${tpl.sectionTitle}`}
                      >
                        {ev.title}
                      </p>
                    </motion.div>
                  ))}
                </div>
              ) : eventStyle === 'banner' ? (
                <div className="flex flex-col gap-3 px-4 max-w-2xl mx-auto">
                  {events.map((ev, idx) => (
                    <motion.div
                      key={ev.id}
                      onClick={() => openStory(idx)}
                      initial={{ opacity: 0, y: 24, scale: 0.96 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      transition={{ duration: 0.65, ease: [0.22, 1, 0.36, 1], delay: 0.84 + idx * 0.12 }}
                      className="relative rounded-2xl overflow-hidden h-40 shadow-lg cursor-pointer active:scale-95 transition-transform"
                      style={{ border: `1.5px solid ${primaryColor}44` }}
                    >
                      {ev.image_url ? (
                        <NextImage src={ev.image_url} alt={ev.title} fill className="object-cover" />
                      ) : (
                        <div className="absolute inset-0 bg-gradient-to-br from-amber-400 to-orange-500" />
                      )}
                      <div className="absolute inset-0 bg-gradient-to-r from-black/70 via-black/30 to-transparent" />
                      <div className="absolute inset-0 flex flex-col justify-center px-4">
                        <p className="text-white text-xl font-bold line-clamp-1">{ev.title}</p>
                        {ev.date_label && <p className="text-white/70 text-sm mt-1">{ev.date_label}</p>}
                        {ev.description && (
                          <p className="text-white/60 text-xs mt-0.5 line-clamp-2">{ev.description}</p>
                        )}
                      </div>
                    </motion.div>
                  ))}
                </div>
              ) : (
                <div
                  className="scroll-hide flex gap-5 overflow-x-auto pb-4 pt-2 px-4 justify-center-safe"
                  style={{ scrollbarWidth: 'none' } as React.CSSProperties}
                >
                  {events.map((ev, idx) => (
                    <motion.div
                      key={ev.id}
                      onClick={() => openStory(idx)}
                      initial={{ opacity: 0, y: 32, scale: 0.92 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      transition={{ duration: 0.65, ease: [0.22, 1, 0.36, 1], delay: 0.84 + idx * 0.12 }}
                      className="shrink-0 rounded-2xl p-[3px] shadow-lg cursor-pointer active:scale-95 transition-transform"
                      style={{ background: primaryColor, boxShadow: `0 4px 18px ${primaryColor}55` }}
                    >
                      <div className="relative rounded-[14px] overflow-hidden w-40 aspect-[9/16]">
                        {ev.image_url ? (
                          <NextImage src={ev.image_url} alt={ev.title} fill className="object-cover" />
                        ) : (
                          <div className="absolute inset-0 bg-gradient-to-br from-amber-400 to-orange-500" />
                        )}
                        <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/20 to-transparent" />
                        <div className="absolute bottom-0 left-0 right-0 p-2">
                          <p className="text-white text-xs font-bold leading-snug line-clamp-2">{ev.title}</p>
                          {ev.date_label && <p className="text-white/70 text-[10px] mt-0.5">{ev.date_label}</p>}
                        </div>
                      </div>
                    </motion.div>
                  ))}
                </div>
              )}
            </motion.div>
          )}

          {socialLinks.length > 0 && (
            <motion.div
              className="w-full max-w-2xl mx-auto mt-4 pb-10"
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1], delay: 1.06 }}
            >
              {socialStyle === 'grid' ? (
                <div className="grid grid-cols-2 gap-3 px-4 py-2">
                  {socialLinks.map((s, idx) => {
                    const href = buildSocialHref(s.key, s.value)
                    return (
                      <motion.a
                        key={s.key}
                        href={href === '#' ? undefined : href}
                        initial={{ opacity: 0, scale: 0.85 }}
                        animate={{ opacity: 1, scale: 1 }}
                        transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1], delay: 1.11 + idx * 0.09 }}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center gap-2.5 px-3.5 py-3 rounded-2xl border bg-white shadow-sm active:scale-95 transition-all"
                        style={{ borderColor: s.borderColor }}
                      >
                        <div
                          className="w-8 h-8 rounded-full flex items-center justify-center shrink-0"
                          style={{ backgroundColor: s.iconBg }}
                        >
                          <span style={{ color: s.key === 'snapchat' ? '#111' : '#fff' }}>{s.icon}</span>
                        </div>
                        <span className="text-sm font-semibold truncate" style={{ color: s.textColor }}>
                          {s.label}
                        </span>
                      </motion.a>
                    )
                  })}
                </div>
              ) : socialStyle === 'icons' ? (
                <div className="flex flex-wrap justify-center gap-5 px-4 py-2">
                  {socialLinks.map((s, idx) => {
                    const href = buildSocialHref(s.key, s.value)
                    return (
                      <motion.a
                        key={s.key}
                        href={href === '#' ? undefined : href}
                        initial={{ opacity: 0, scale: 0.85 }}
                        animate={{ opacity: 1, scale: 1 }}
                        transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1], delay: 1.11 + idx * 0.09 }}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex flex-col items-center gap-1.5 active:scale-95 transition-all"
                      >
                        <div
                          className="w-12 h-12 rounded-full flex items-center justify-center shadow-sm"
                          style={{ backgroundColor: s.iconBg }}
                        >
                          <span style={{ color: s.key === 'snapchat' ? '#111' : '#fff' }}>{s.icon}</span>
                        </div>
                        <span className="text-xs font-medium whitespace-nowrap" style={{ color: s.textColor }}>
                          {s.label}
                        </span>
                      </motion.a>
                    )
                  })}
                </div>
              ) : (
                <div className="flex flex-wrap justify-center gap-3 px-4 py-2">
                  {socialLinks.map((s, idx) => {
                    const href = buildSocialHref(s.key, s.value)
                    return (
                      <motion.a
                        key={s.key}
                        href={href === '#' ? undefined : href}
                        initial={{ opacity: 0, scale: 0.85 }}
                        animate={{ opacity: 1, scale: 1 }}
                        transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1], delay: 1.11 + idx * 0.09 }}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="shrink-0 flex items-center gap-2.5 px-4 py-3 rounded-full border bg-white shadow-sm active:scale-95 transition-all"
                        style={{ borderColor: s.borderColor }}
                      >
                        <div
                          className="w-8 h-8 rounded-full flex items-center justify-center shrink-0"
                          style={{ backgroundColor: s.iconBg }}
                        >
                          <span style={{ color: s.key === 'snapchat' ? '#111' : '#fff' }}>{s.icon}</span>
                        </div>
                        <span className="text-base font-semibold whitespace-nowrap" style={{ color: s.textColor }}>
                          {s.label}
                        </span>
                      </motion.a>
                    )
                  })}
                </div>
              )}
            </motion.div>
          )}
        </>
      )}

      {/* ── Floating cart button ── */}
      {orderingOpen && cartCount > 0 && !showCart && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-40 w-full max-w-sm px-4">
          <button
            onClick={() => setShowCart(true)}
            className="w-full flex items-center justify-between px-5 py-4 rounded-2xl shadow-xl active:scale-95 transition-all"
            style={{ background: primaryColor, boxShadow: `0 8px 32px ${primaryColor}50`, color: onAccent }}
          >
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-xl bg-white/20 flex items-center justify-center">
                <ShoppingCart className="w-4 h-4" />
              </div>
              <div className="text-left">
                <p className="text-xs font-semibold opacity-80">
                  {cartCount} {cartCount !== 1 ? t.gm_items : t.gm_item}
                </p>
                <p className="text-sm font-extrabold">{formatPrice(cartTotal)}</p>
              </div>
            </div>
            <div className="flex items-center gap-1 font-bold text-sm">
              {t.gm_view_order} {isRTL ? <ChevronLeft className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
            </div>
          </button>
        </div>
      )}

      {/* ── Cart sheet ── */}
      {orderingOpen && showCart && (
        <div className="fixed inset-0 z-50 flex flex-col justify-end bg-black/40" onClick={() => setShowCart(false)}>
          <div
            className="bg-white rounded-t-3xl max-h-[85vh] flex flex-col overflow-hidden"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex justify-center pt-3 pb-2">
              <div className="w-10 h-1 rounded-full bg-gray-200" />
            </div>
            <div className="flex items-center justify-between px-5 pb-3 border-b border-gray-100">
              <div>
                <h2 className="text-base font-bold text-gray-900">{t.gm_your_order}</h2>
                <p className="text-xs text-gray-400 mt-0.5">
                  {cartCount} {cartCount !== 1 ? t.gm_items : t.gm_item} · {t.gm_delivery}
                </p>
              </div>
              <button
                onClick={() => setShowCart(false)}
                className="w-8 h-8 rounded-full bg-gray-100 flex items-center justify-center text-gray-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-3 space-y-3">
              {cartItems.map(({ item, entry }) => {
                const modPrice = entry.selectedOptions.reduce((s, o) => s + o.price, 0)
                const lineTotal = (deliveryPrice(item) + modPrice) * entry.qty
                const allNotes = [
                  ...entry.selectedOptions.map(o => o.option_name),
                  ...entry.noteIds.map(nid => kitchenNotes.find(k => k.id === nid)?.text ?? '').filter(Boolean),
                  entry.customNote.trim(),
                ].filter(Boolean)
                return (
                  <div key={item.id} className="rounded-2xl border border-gray-100 bg-gray-50 overflow-hidden">
                    <div className="flex items-center gap-3 px-3 pt-3">
                      <div className="w-11 h-11 rounded-xl overflow-hidden bg-gray-200 shrink-0 relative">
                        {item.image_url ? (
                          <NextImage src={item.image_url} alt={item.name} fill className="object-cover" />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center">
                            <UtensilsCrossed className="w-4 h-4 text-gray-300" />
                          </div>
                        )}
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-bold text-gray-900 line-clamp-1">{item.name}</p>
                        <p className="text-xs font-bold mt-0.5" style={{ color: primaryColor }}>
                          {formatPrice(lineTotal)}
                        </p>
                      </div>
                      <div className="flex items-center gap-1 rounded-xl border border-gray-200 bg-white shrink-0">
                        <button
                          onClick={() => removeOne(item.id)}
                          className="w-8 h-8 flex items-center justify-center text-gray-500 active:scale-90"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <span className="text-sm font-bold text-gray-800 w-5 text-center tabular-nums">
                          {entry.qty}
                        </span>
                        <button
                          onClick={() => addOne(item.id)}
                          className="w-8 h-8 flex items-center justify-center text-gray-500 active:scale-90"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 px-3 pb-3 pt-2">
                      <button
                        onClick={() => setItemModalId(item.id)}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold active:scale-95 transition-all shrink-0"
                        style={{ ...qtyBox, color: primaryColor }}
                      >
                        {isRTL ? <ChevronLeft className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                        {allNotes.length > 0 ? t.gm_edit : t.gm_add_notes}
                      </button>
                      {allNotes.length > 0 && (
                        <p className="text-[11px] text-gray-500 line-clamp-1 flex-1 min-w-0">{allNotes.join(' · ')}</p>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>

            {/* Free delivery progress */}
            {freeDeliveryAbove !== null && effectiveDeliveryFee > 0 && (
              <div className="px-5 pt-3 pb-1">
                <div className="flex justify-between text-xs text-gray-500 mb-1">
                  <span>{t.gm_add_more_free.replace('{x}', formatPrice(freeDeliveryAbove - cartTotal))}</span>
                  <span className="text-emerald-500 font-semibold">
                    {t.gm_free_above} {formatPrice(freeDeliveryAbove)}
                  </span>
                </div>
                <div className="h-1.5 rounded-full bg-gray-100 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-emerald-400 transition-all duration-300"
                    style={{ width: `${Math.min((cartTotal / freeDeliveryAbove) * 100, 100)}%` }}
                  />
                </div>
              </div>
            )}
            {freeDeliveryAbove !== null && effectiveDeliveryFee === 0 && (
              <div className="mx-5 mt-3 flex items-center gap-2 px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-100">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                <p className="text-xs text-emerald-600 font-medium">{t.gm_unlocked_free_delivery}</p>
              </div>
            )}

            {/* Totals */}
            <div className="px-5 pt-3 pb-2 border-t border-gray-100 space-y-2 mt-2">
              <div className="flex justify-between text-sm text-gray-500">
                <span>{t.gm_subtotal}</span>
                <span>{formatPrice(cartTotal)}</span>
              </div>
              <div className="flex justify-between text-sm text-gray-500">
                <span>{t.gm_delivery_fee}</span>
                <span className={effectiveDeliveryFee === 0 && deliveryFee > 0 ? 'text-emerald-500 font-semibold' : ''}>
                  {effectiveDeliveryFee === 0 && deliveryFee > 0 ? t.gm_free : formatPrice(effectiveDeliveryFee)}
                </span>
              </div>
              <div className="flex justify-between text-base font-extrabold text-gray-900 pt-1 border-t border-gray-100">
                <span>{t.gm_total}</span>
                <span style={{ color: primaryColor }}>{formatPrice(cartTotal + effectiveDeliveryFee)}</span>
              </div>
            </div>

            <div className="px-5 pb-6 pt-2">
              {minOrder > 0 && cartTotal < minOrder && (
                <p className="text-xs text-amber-600 text-center mb-2">
                  Minimum order is {formatPrice(minOrder)} — add {formatPrice(minOrder - cartTotal)} more
                </p>
              )}
              <button
                onClick={() => {
                  setShowCart(false)
                  setShowModal(true)
                }}
                disabled={minOrder > 0 && cartTotal < minOrder}
                className="w-full py-4 rounded-2xl font-bold text-sm flex items-center justify-center gap-2 transition-all active:scale-[0.98] disabled:opacity-40"
                style={{ background: primaryColor, color: onAccent, boxShadow: `0 6px 24px ${primaryColor}40` }}
              >
                <Truck className="w-4 h-4" /> {t.gm_place_order} · {formatPrice(cartTotal + effectiveDeliveryFee)}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Item customize modal ── */}
      {itemModalId &&
        (() => {
          const item = menuItems.find(m => m.id === itemModalId)
          if (!item) return null
          const existing = cart.get(itemModalId) ?? { qty: 1, selectedOptions: [], noteIds: [], customNote: '' }
          return (
            <DeliveryItemModal
              item={item}
              initial={existing}
              kitchenNotes={kitchenNotes}
              supabase={supabase}
              formatPrice={formatPrice}
              accent={primaryColor}
              onConfirm={entry => confirmItem(itemModalId, entry)}
              onClose={() => setItemModalId(null)}
            />
          )
        })()}

      {/* ── Delivery Checkout (premium UI + face liveness) ── */}
      {showModal && (
        <DeliveryCheckout
          restaurantId={restaurant?.id ?? ''}
          primaryColor={primaryColor}
          cartCount={cartCount}
          cartTotal={cartTotal}
          formatPrice={formatPrice}
          onClose={() => setShowModal(false)}
          onConfirm={placeOrder}
          placing={placing}
          placeError={placeError}
          deliveryFee={effectiveDeliveryFee}
          estimatedTime={estimatedTime}
          minOrder={minOrder}
          faceScanEnabled={faceScanEnabled}
        />
      )}

      {/* ── Story Viewer ── */}
      {storyIdx !== null &&
        events[storyIdx] &&
        (() => {
          const ev = events[storyIdx]
          return (
            <div
              className="fixed inset-0 z-[200] flex items-center justify-center bg-black sm:bg-black/85 sm:backdrop-blur-lg"
              style={{ animation: 'story-fadein 0.25s ease forwards' }}
            >
              <style>{`
              @keyframes story-fadein   { from{opacity:0} to{opacity:1} }
              @keyframes story-progress { from{transform:scaleX(0)} to{transform:scaleX(1)} }
              @keyframes story-slideup  { from{opacity:0;transform:translateY(40px)} to{opacity:1;transform:translateY(0)} }
              @keyframes story-badge    { from{opacity:0;transform:translateY(-14px) scale(.88)} to{opacity:1;transform:translateY(0) scale(1)} }
              @keyframes story-desc     { from{opacity:0;transform:translateY(24px)} to{opacity:1;transform:translateY(0)} }
            `}</style>

              {/* Backdrop click to close — desktop only */}
              <div className="absolute inset-0 hidden sm:block" onClick={closeStory} />

              {/* Prev arrow (points toward earlier stories — right in RTL) */}
              <button
                onClick={goPrev}
                className={`hidden sm:flex relative z-20 w-10 h-10 rounded-full bg-white/20 backdrop-blur-sm items-center justify-center active:scale-90 transition-transform mx-3 ${storyIdx === 0 ? 'invisible pointer-events-none' : ''}`}
              >
                {isRTL ? (
                  <ChevronRight className="w-5 h-5 text-white" />
                ) : (
                  <ChevronLeft className="w-5 h-5 text-white" />
                )}
              </button>

              {/* Story card — full screen mobile, portrait 9:16 desktop */}
              <div
                className="relative w-full h-full sm:h-[90vh] sm:w-auto sm:aspect-[9/16] sm:rounded-2xl sm:shadow-2xl overflow-hidden bg-black z-10 flex-shrink-0"
                style={
                  ev.image_url
                    ? {
                        backgroundImage: `url("${ev.image_url}")`,
                        backgroundSize: 'cover',
                        backgroundPosition: 'center',
                      }
                    : undefined
                }
              >
                {!ev.image_url && (
                  <div className="absolute inset-0 bg-gradient-to-br from-amber-400 via-orange-500 to-rose-500" />
                )}
                <div className="absolute inset-0 bg-gradient-to-b from-black/55 via-transparent via-40% to-black/85" />
                <div className="absolute inset-0 bg-black/10" />

                {/* Progress bars + close */}
                <div className="absolute top-0 left-0 right-0 flex items-center gap-2 px-4 pt-4 z-10">
                  <div className="flex flex-1 gap-1.5">
                    {events.map((_, i) => (
                      <div key={i} className="flex-1 h-[3px] rounded-full bg-white/30 overflow-hidden">
                        {i === storyIdx && (
                          <div
                            key={storyKey}
                            className={`h-full bg-white rounded-full ${isRTL ? 'origin-right' : 'origin-left'}`}
                            style={{ animation: 'story-progress 10s linear forwards' }}
                          />
                        )}
                        {i < storyIdx && <div className="h-full bg-white rounded-full w-full" />}
                      </div>
                    ))}
                  </div>
                  <button
                    onClick={closeStory}
                    className="w-7 h-7 rounded-full bg-white/20 backdrop-blur-sm flex items-center justify-center active:scale-90 transition-transform shrink-0"
                  >
                    <X className="w-3.5 h-3.5 text-white" />
                  </button>
                </div>

                {/* Bottom content */}
                <div className="absolute bottom-0 left-0 right-0 px-6 pb-10 z-10 space-y-3">
                  {ev.date_label && (
                    <div
                      key={`badge-${storyKey}`}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-full text-sm font-bold shadow-lg"
                      style={{ ...accentBtn, animation: 'story-badge 0.55s cubic-bezier(0.34,1.56,0.64,1) 0.1s both' }}
                    >
                      {ev.date_label}
                    </div>
                  )}
                  <h2
                    key={`title-${storyKey}`}
                    className="text-white font-black leading-[1.1]"
                    style={{
                      fontSize: 'clamp(1.75rem, 5vw, 2.5rem)',
                      textShadow: '0 2px 24px rgba(0,0,0,0.65)',
                      animation: 'story-slideup 0.55s cubic-bezier(0.22,1,0.36,1) 0.22s both',
                    }}
                  >
                    {ev.title}
                  </h2>
                  {ev.description && (
                    <p
                      key={`desc-${storyKey}`}
                      className="text-white/90 leading-relaxed"
                      style={{
                        fontSize: 'clamp(0.875rem, 2vw, 1rem)',
                        textShadow: '0 1px 12px rgba(0,0,0,0.7)',
                        animation: 'story-desc 0.6s ease 0.45s both',
                      }}
                    >
                      {ev.description}
                    </p>
                  )}
                  <p className="text-white/40 text-xs font-medium" dir="ltr">
                    {storyIdx + 1} / {events.length}
                  </p>
                </div>

                {/* Tap zones */}
                <div className="absolute inset-0 flex z-20">
                  <div className="w-1/3 h-full cursor-pointer" onClick={goPrev} />
                  <div className="w-2/3 h-full cursor-pointer" onClick={goNext} />
                </div>
              </div>

              {/* Next arrow (points toward the next story — left in RTL) */}
              <button
                onClick={goNext}
                className={`hidden sm:flex relative z-20 w-10 h-10 rounded-full bg-white/20 backdrop-blur-sm items-center justify-center active:scale-90 transition-transform mx-3 ${storyIdx >= events.length - 1 ? 'invisible pointer-events-none' : ''}`}
              >
                {isRTL ? (
                  <ChevronLeft className="w-5 h-5 text-white" />
                ) : (
                  <ChevronRight className="w-5 h-5 text-white" />
                )}
              </button>
            </div>
          )
        })()}
    </div>
  )
}

// ── Delivery Item Modal ───────────────────────────────────────
function DeliveryItemModal({
  item,
  initial,
  kitchenNotes,
  supabase,
  formatPrice,
  accent,
  onConfirm,
  onClose,
}: {
  item: MenuItem
  initial: CartEntry
  kitchenNotes: KitchenNote[]
  supabase: ReturnType<typeof import('@/lib/supabase/client').createClient>
  formatPrice: (n: number) => string
  accent: string
  onConfirm: (entry: CartEntry) => void
  onClose: () => void
}) {
  const { t } = useLanguage()
  const onAccent = textOnAccent(accent)
  const [local, setLocal] = useState<CartEntry>({
    ...initial,
    selectedOptions: [...initial.selectedOptions],
    noteIds: [...initial.noteIds],
  })
  const [modGroups, setModGroups] = useState<ModGroup[]>([])
  const [loadingMods, setLoadingMods] = useState(true)

  useEffect(() => {
    supabase
      .from('menu_item_modifiers')
      .select('menu_modifiers(id,name,required,min_select,max_select,modifier_options(id,name,price,sort_order))')
      .eq('item_id', item.id)
      .then(({ data }) => {
        if (data) {
          setModGroups(
            (data as any[])
              .map(r => r.menu_modifiers)
              .filter(Boolean)
              .map((m: any) => ({
                id: m.id,
                name: m.name,
                required: m.required,
                min_select: m.min_select,
                max_select: m.max_select,
                options: [...(m.modifier_options ?? [])].sort((a: any, b: any) => a.sort_order - b.sort_order),
              })),
          )
        }
        setLoadingMods(false)
      })
  }, [item.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const toggleNote = (id: string) =>
    setLocal(e => ({
      ...e,
      noteIds: e.noteIds.includes(id) ? e.noteIds.filter(n => n !== id) : [...e.noteIds, id],
    }))

  const toggleOption = (group: ModGroup, opt: { id: string; name: string; price: number }) =>
    setLocal(e => {
      const already = e.selectedOptions.find(o => o.option_id === opt.id)
      if (already) return { ...e, selectedOptions: e.selectedOptions.filter(o => o.option_id !== opt.id) }
      const inGroup = e.selectedOptions.filter(o => o.modifier_id === group.id).length
      if (group.max_select > 1 && inGroup >= group.max_select) return e
      const filtered =
        group.max_select === 1 ? e.selectedOptions.filter(o => o.modifier_id !== group.id) : [...e.selectedOptions]
      return {
        ...e,
        selectedOptions: [
          ...filtered,
          {
            modifier_id: group.id,
            modifier_name: group.name,
            option_id: opt.id,
            option_name: opt.name,
            price: opt.price,
          },
        ],
      }
    })

  const modPrice = local.selectedOptions.reduce((s, o) => s + o.price, 0)
  const basePrice = deliveryPrice(item)
  const lineTotal = (basePrice + modPrice) * local.qty
  const isEditing = initial.qty > 0
  const choicesComplete = modGroups.every(grp => {
    if (grp.options.length === 0) return true
    const need = Math.min(grp.options.length, Math.max(grp.min_select ?? 0, grp.required ? 1 : 0))
    return local.selectedOptions.filter(o => o.modifier_id === grp.id).length >= need
  })

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" />
      <div
        className="relative bg-white rounded-3xl w-full max-w-sm shadow-2xl overflow-hidden flex flex-col max-h-[88vh]"
        onClick={e => e.stopPropagation()}
      >
        {item.image_url ? (
          <div className="shrink-0 relative w-full aspect-[3/2] overflow-hidden">
            <NextImage src={item.image_url} alt={item.name} fill className="object-cover" />
            <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/10 to-transparent" />
            <button
              onClick={onClose}
              className="absolute top-3 right-3 w-8 h-8 rounded-full bg-black/40 backdrop-blur-sm flex items-center justify-center text-white active:scale-95"
            >
              <X className="w-4 h-4" />
            </button>
            <div className="absolute bottom-3 left-4 right-14">
              <p className="text-base font-extrabold text-white leading-tight">{item.name}</p>
              <p className="text-sm font-bold mt-0.5" style={{ color: accent }}>
                {formatPrice(basePrice + modPrice)}
              </p>
            </div>
          </div>
        ) : (
          <div className="shrink-0 flex items-center justify-between px-4 py-4 border-b border-gray-100">
            <div>
              <p className="text-base font-extrabold text-gray-900">{item.name}</p>
              <p className="text-sm font-bold mt-0.5" style={{ color: accent }}>
                {formatPrice(basePrice + modPrice)}
              </p>
            </div>
            <button
              onClick={onClose}
              className="w-8 h-8 rounded-full bg-gray-100 flex items-center justify-center text-gray-500 active:scale-95"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        <div className="shrink-0 flex items-center justify-between px-4 py-3 border-b border-gray-100">
          <span className="text-sm font-semibold text-gray-600">{t.gm_quantity}</span>
          <div className="flex items-center rounded-xl border-2 overflow-hidden" style={{ borderColor: accent }}>
            <button
              onClick={() => setLocal(e => ({ ...e, qty: Math.max(1, e.qty - 1) }))}
              className="w-9 h-9 flex items-center justify-center active:brightness-95 transition-all"
              style={{ color: accent, background: `${accent}14` }}
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <span className="w-9 text-center text-sm font-extrabold text-gray-900 tabular-nums">{local.qty}</span>
            <button
              onClick={() => setLocal(e => ({ ...e, qty: e.qty + 1 }))}
              className="w-9 h-9 flex items-center justify-center active:brightness-90 transition-all"
              style={{ background: accent, color: onAccent }}
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-gray-100">
          {loadingMods ? (
            <div className="flex justify-center py-6">
              <Loader2 className="w-5 h-5 animate-spin" style={{ color: accent }} />
            </div>
          ) : (
            modGroups.map(group => (
              <div key={group.id} className="px-4 py-3">
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-1.5">
                    <span className="text-sm font-bold text-gray-900">{group.name}</span>
                    {group.required && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-red-100 text-red-500 font-bold">
                        {t.gm_required}
                      </span>
                    )}
                  </div>
                  <span className="text-xs text-gray-400">
                    {group.max_select === 1 ? t.gm_choose_1 : `${t.gm_up_to} ${group.max_select}`}
                  </span>
                </div>
                <div className="space-y-1.5">
                  {group.options.map(opt => {
                    const selected = local.selectedOptions.some(o => o.option_id === opt.id)
                    return (
                      <button
                        key={opt.id}
                        onClick={() => toggleOption(group, opt)}
                        className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl border-2 transition-all active:scale-[0.98] ${selected ? '' : 'border-gray-100 bg-gray-50'}`}
                        style={selected ? { borderColor: accent, background: `${accent}14` } : undefined}
                      >
                        <div
                          className={`w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 ${selected ? '' : 'border-gray-300'}`}
                          style={selected ? { borderColor: accent, background: accent } : undefined}
                        >
                          {selected && <div className="w-1.5 h-1.5 rounded-full" style={{ background: onAccent }} />}
                        </div>
                        <span
                          className={`flex-1 text-sm font-medium text-left ${selected ? 'text-gray-900' : 'text-gray-700'}`}
                        >
                          {opt.name}
                        </span>
                        {opt.price > 0 && (
                          <span
                            className={`text-xs font-bold tabular-nums ${selected ? '' : 'text-gray-400'}`}
                            style={selected ? { color: accent } : undefined}
                          >
                            +{formatPrice(opt.price)}
                          </span>
                        )}
                      </button>
                    )
                  })}
                </div>
              </div>
            ))
          )}

          {kitchenNotes.length > 0 && (
            <div className="px-4 py-3">
              <p className="text-sm font-bold text-gray-900 mb-2">{t.gm_kitchen_notes}</p>
              <div className="flex flex-wrap gap-2">
                {kitchenNotes.map(note => {
                  const active = local.noteIds.includes(note.id)
                  return (
                    <button
                      key={note.id}
                      onClick={() => toggleNote(note.id)}
                      className={`px-3 py-1.5 rounded-full border-2 text-xs font-semibold transition-all active:scale-95 ${active ? '' : 'border-gray-200 bg-white text-gray-600'}`}
                      style={active ? { borderColor: accent, background: accent, color: onAccent } : undefined}
                    >
                      {note.text}
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          <div className="px-4 py-3">
            <p className="text-sm font-bold text-gray-900 mb-2">
              {t.gm_special_request} <span className="text-xs text-gray-400 font-normal ml-1">{t.gm_optional}</span>
            </p>
            <input
              value={local.customNote}
              onChange={e => setLocal(en => ({ ...en, customNote: e.target.value }))}
              placeholder={t.gm_note_ph}
              className="w-full border-2 border-gray-100 rounded-xl px-3 py-2.5 text-sm text-gray-800 placeholder-gray-400 focus:outline-none focus:border-gray-300 bg-gray-50"
            />
          </div>
        </div>

        <div className="shrink-0 px-4 pb-4 pt-3 border-t border-gray-100">
          <button
            onClick={() => onConfirm(local)}
            disabled={loadingMods || !choicesComplete}
            className="w-full py-3.5 rounded-2xl text-sm font-extrabold shadow-lg active:scale-[0.98] transition-all flex items-center justify-between px-4 disabled:opacity-50 disabled:active:scale-100"
            style={{ background: accent, color: onAccent, boxShadow: `0 10px 15px -3px ${accent}4d` }}
          >
            <span>{isEditing ? t.gm_update : t.gm_add_to_order}</span>
            <span className="bg-white/25 px-3 py-1 rounded-xl text-sm font-bold">{formatPrice(lineTotal)}</span>
          </button>
        </div>
      </div>
    </div>
  )
}

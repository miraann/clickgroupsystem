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
  Clock,
  Flame,
  ChefHat,
  BellRing,
} from 'lucide-react'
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
import { itemName } from '@/lib/i18n/itemName'
import { useLanguage } from '@/lib/i18n/LanguageContext'
import { textOnAccent } from '@/lib/menuAccent'
import type { SendResult } from '@/lib/orderSend'
import { sendPush } from '@/lib/push'
import { createClient } from '@/lib/supabase/client'

interface Restaurant {
  id: string
  name: string
  logo_url: string | null
  settings: Record<string, string>
}
interface TableInfo {
  restaurant_id: string
  seq: number
  table_number: string
  name: string | null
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
  image_url: string | null
  category_id: string | null
}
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
  name_en?: string | null
  name_ar?: string | null
  required: boolean
  min_select: number
  max_select: number
  options: { id: string; name: string; name_en?: string | null; name_ar?: string | null; price: number }[]
}
interface TrackedItem {
  id: string
  item_name: string
  qty: number
  status: 'pending' | 'sent' | 'cooking' | 'ready' | 'void'
}

function trackedStatus(status: TrackedItem['status']) {
  switch (status) {
    case 'pending':
      return {
        icon: <Clock className="w-4 h-4 text-amber-500" />,
        labelKey: 'gm_st_pending' as const,
        color: 'text-amber-600',
        bg: 'bg-amber-50',
      }
    case 'sent':
      return {
        icon: <ChefHat className="w-4 h-4 text-blue-500" />,
        labelKey: 'gm_st_sent' as const,
        color: 'text-blue-600',
        bg: 'bg-blue-50',
      }
    case 'cooking':
      return {
        icon: <Flame className="w-4 h-4 text-orange-500" />,
        labelKey: 'gm_st_cooking' as const,
        color: 'text-orange-600',
        bg: 'bg-orange-50',
      }
    case 'ready':
      return {
        icon: <CheckCircle2 className="w-4 h-4 text-emerald-500" />,
        labelKey: 'gm_st_ready' as const,
        color: 'text-emerald-600',
        bg: 'bg-emerald-50',
      }
    default:
      return {
        icon: <X className="w-4 h-4 text-gray-400" />,
        labelKey: 'gm_st_cancelled' as const,
        color: 'text-gray-400',
        bg: 'bg-gray-50',
      }
  }
}

// ── Social icons ──────────────────────────────────────────────

// ── Template configs ──────────────────────────────────────────
type TemplateId = 'classic' | 'dark' | 'warm' | 'bold' | 'elegant' | 'neon'

interface TplCfg {
  pageBg: string
  pageText: string
  logoRing: string // CSS color
  nameColor: string
  welcomeColor: string
  catLayout: 'circles' | 'pills'
  catActiveOutline: string // CSS color for circle outline
  sectionTitleColor: string
  itemLayout: 'grid' | 'list'
  itemCardBg: string
  itemCardBorder: string
  itemNameColor: string
  dividerColor: string
}

const TEMPLATE_CONFIGS: Record<TemplateId, TplCfg> = {
  classic: {
    pageBg: 'bg-white',
    pageText: 'text-gray-900',
    logoRing: '#f59e0b',
    nameColor: 'text-gray-900',
    welcomeColor: 'text-gray-400',
    catLayout: 'circles',
    catActiveOutline: '#f59e0b',
    sectionTitleColor: 'text-gray-900',
    itemLayout: 'grid',
    itemCardBg: 'bg-white',
    itemCardBorder: 'border-gray-100',
    itemNameColor: 'text-gray-800',
    dividerColor: 'border-gray-100',
  },
  dark: {
    pageBg: 'bg-[#080c14]',
    pageText: 'text-white',
    logoRing: '#f59e0b',
    nameColor: 'text-white',
    welcomeColor: 'text-white/40',
    catLayout: 'circles',
    catActiveOutline: '#f59e0b',
    sectionTitleColor: 'text-white',
    itemLayout: 'grid',
    itemCardBg: 'bg-white/5',
    itemCardBorder: 'border-white/10',
    itemNameColor: 'text-white/90',
    dividerColor: 'border-white/8',
  },
  warm: {
    pageBg: 'bg-[#fdf6ec]',
    pageText: 'text-[#451a03]',
    logoRing: '#d97706',
    nameColor: 'text-[#451a03]',
    welcomeColor: 'text-amber-700/60',
    catLayout: 'circles',
    catActiveOutline: '#b45309',
    sectionTitleColor: 'text-[#451a03]',
    itemLayout: 'grid',
    itemCardBg: 'bg-white',
    itemCardBorder: 'border-amber-100',
    itemNameColor: 'text-[#451a03]',
    dividerColor: 'border-amber-100',
  },
  bold: {
    pageBg: 'bg-white',
    pageText: 'text-gray-900',
    logoRing: '#7c3aed',
    nameColor: 'text-gray-900',
    welcomeColor: 'text-gray-500',
    catLayout: 'pills',
    catActiveOutline: '#7c3aed',
    sectionTitleColor: 'text-gray-900',
    itemLayout: 'list',
    itemCardBg: 'bg-white',
    itemCardBorder: 'border-gray-100',
    itemNameColor: 'text-gray-900',
    dividerColor: 'border-gray-100',
  },
  elegant: {
    pageBg: 'bg-[#f7f4f0]',
    pageText: 'text-[#1c1917]',
    logoRing: '#a8896c',
    nameColor: 'text-[#1c1917]',
    welcomeColor: 'text-stone-400',
    catLayout: 'pills',
    catActiveOutline: '#a8896c',
    sectionTitleColor: 'text-[#1c1917]',
    itemLayout: 'list',
    itemCardBg: 'bg-white',
    itemCardBorder: 'border-stone-200',
    itemNameColor: 'text-stone-900',
    dividerColor: 'border-stone-200',
  },
  neon: {
    pageBg: 'bg-[#0a0a0f]',
    pageText: 'text-white',
    logoRing: '#39ff14',
    nameColor: 'text-white',
    welcomeColor: 'text-white/40',
    catLayout: 'circles',
    catActiveOutline: '#39ff14',
    sectionTitleColor: 'text-white',
    itemLayout: 'grid',
    itemCardBg: 'bg-white/5',
    itemCardBorder: 'border-white/8',
    itemNameColor: 'text-white/90',
    dividerColor: 'border-white/8',
  },
}

const isOff = (v: unknown) => v === false || v === 'false'

function buildSocialHref(key: string, value: string): string {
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

export default function GuestPage() {
  // The QR link carries the table's code, not its id.
  const { tableId: qrCode } = useParams<{ tableId: string }>()
  const { t, isRTL, lang } = useLanguage()
  const supabase = createClient()
  const { formatPrice } = useDefaultCurrency()

  const [restaurant, setRestaurant] = useState<Restaurant | null>(null)
  const [table, setTable] = useState<TableInfo | null>(null)
  const [restaurantId, setRestaurantId] = useState<string | null>(null)
  const [categories, setCategories] = useState<Category[]>([])
  const [events, setEvents] = useState<EventOffer[]>([])
  const [menuItems, setMenuItems] = useState<MenuItem[]>([])
  const [activeId, setActiveId] = useState<string | null>(null)
  const [showItems, setShowItems] = useState(false)
  const [loading, setLoading] = useState(true)

  const [kitchenNotes, setKitchenNotes] = useState<KitchenNote[]>([])
  const [catStationMap, setCatStationMap] = useState<Map<string, string>>(new Map())

  // ── SWR: cached menu data (instant on repeat visits) ──────────
  const { data: menuData, isLoading: menuLoading } = useRestaurantMenu(restaurantId)
  const needsChoice = useItemsNeedingChoice(restaurantId)

  // Cart: itemId → CartEntry
  const [cart, setCart] = useState<Map<string, CartEntry>>(new Map())
  const [showCart, setShowCart] = useState(false)
  const [itemModalId, setItemModalId] = useState<string | null>(null)
  const [placing, setPlacing] = useState(false)
  const [placeError, setPlaceError] = useState<string | null>(null)
  const [orderPlaced, setOrderPlaced] = useState(false)

  // Template + styles
  const [tpl, setTpl] = useState<TplCfg>(TEMPLATE_CONFIGS.classic)
  const [primaryColor, setPrimaryColor] = useState('#f59e0b')
  const [categoryStyle, setCategoryStyle] = useState<'circles' | 'pills' | 'square' | 'horizontal'>('circles')
  const [itemStyle, setItemStyle] = useState<'grid' | 'list' | 'compact' | 'carousel'>('grid')
  const [socialStyle, setSocialStyle] = useState<'pills' | 'grid' | 'icons'>('pills')
  const [eventStyle, setEventStyle] = useState<'cards' | 'story' | 'banner'>('cards')
  const [showPrices, setShowPrices] = useState(true)
  const [showDescs, setShowDescs] = useState(true)
  const [welcomeText, setWelcomeText] = useState<string | null>(null)

  // Realtime order tracking
  const [currentOrderId, setCurrentOrderId] = useState<string | null>(null)
  const [trackedItems, setTrackedItems] = useState<TrackedItem[]>([])
  // Ordered lines store the main item name; show it in the guest's language.
  const trackedName = useMemo(() => {
    const byName = new Map((menuData?.items ?? []).map(i => [i.name, itemName(i, lang)]))
    return (n: string) => byName.get(n) ?? n
  }, [menuData, lang])

  // ── Story viewer ─────────────────────────────────────────────
  const [storyViewerIndex, setStoryViewerIndex] = useState<number | null>(null)
  const [storyKey, setStoryKey] = useState(0)
  const storyTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const openStory = (idx: number) => {
    setStoryViewerIndex(idx)
    setStoryKey(k => k + 1)
  }
  const closeStory = () => {
    setStoryViewerIndex(null)
    if (storyTimer.current) clearTimeout(storyTimer.current)
  }
  const storyGoPrev = (e: React.MouseEvent) => {
    e.stopPropagation()
    if (storyViewerIndex !== null && storyViewerIndex > 0) openStory(storyViewerIndex - 1)
  }
  const storyGoNext = (e: React.MouseEvent) => {
    e.stopPropagation()
    if (storyViewerIndex !== null && storyViewerIndex < events.length - 1) openStory(storyViewerIndex + 1)
    else closeStory()
  }

  // ── Waiter call ───────────────────────────────────────────────
  const [waiterCalled, setWaiterCalled] = useState(false) // success flash
  const [waiterCooldown, setWaiterCooldown] = useState(false) // 60s block
  const [waiterLoading, setWaiterLoading] = useState(false)

  useEffect(() => {
    if (storyViewerIndex === null) return
    storyTimer.current = setTimeout(() => {
      if (storyViewerIndex < events.length - 1) openStory(storyViewerIndex + 1)
      else closeStory()
    }, 10000)
    return () => {
      if (storyTimer.current) clearTimeout(storyTimer.current)
    }
  }, [storyViewerIndex, storyKey]) // eslint-disable-line react-hooks/exhaustive-deps

  const callWaiter = async () => {
    if (waiterCooldown || waiterLoading || !table || !restaurant) return
    setWaiterLoading(true)
    // Server-side: the label comes from the table, one open call per table.
    const { data, error } = await supabase.rpc('guest_call_waiter', { p_token: qrCode })
    setWaiterLoading(false)
    if (error) return
    // Only a new call notifies staff; pressing again while one is open does not.
    // The 'waiter_call' audit entry is written by a trigger on waiter_calls.
    if (!(data as { already?: boolean } | null)?.already) sendPush(restaurant.id, 'waiter')
    setWaiterCalled(true)
    setWaiterCooldown(true)
    setTimeout(() => setWaiterCalled(false), 4000)
    setTimeout(() => setWaiterCooldown(false), 60000)
  }

  const cartCount = useMemo(() => [...cart.values()].reduce((s, e) => s + e.qty, 0), [cart])
  const cartTotal = useMemo(() => {
    let total = 0
    cart.forEach((entry, id) => {
      const item = menuItems.find(m => m.id === id)
      if (item) total += (item.price + entry.selectedOptions.reduce((s, o) => s + o.price, 0)) * entry.qty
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

  // Step 1: the table behind this QR code (gives restaurant_id)
  useEffect(() => {
    supabase.rpc('guest_table', { p_token: qrCode }).then(({ data: t }) => {
      if (!t) {
        setLoading(false)
        return
      }
      setTable(t as TableInfo)
      setRestaurantId((t as TableInfo).restaurant_id)
    })
  }, [qrCode]) // eslint-disable-line react-hooks/exhaustive-deps

  // Step 2: fetch kds_station_categories scoped to this restaurant via kds_stations
  useEffect(() => {
    if (!restaurantId) return
    const load = async () => {
      const { data: stations } = await supabase.from('kds_stations').select('id').eq('restaurant_id', restaurantId)
      if (!stations?.length) return
      const { data } = await supabase
        .from('kds_station_categories')
        .select('station_id, category_id')
        .in(
          'station_id',
          stations.map(s => s.id),
        )
      const csMap = new Map<string, string>()
      for (const a of data ?? []) csMap.set(a.category_id, a.station_id)
      setCatStationMap(csMap)
    }
    load()
  }, [restaurantId]) // eslint-disable-line react-hooks/exhaustive-deps

  // Step 3: populate state from SWR cached menu data
  useEffect(() => {
    if (!menuData || menuLoading) return
    if (menuData.restaurant) setRestaurant(menuData.restaurant as unknown as Restaurant)
    const guestItems = menuData.items.filter(i => i.available_guest !== false)
    const guestCatIds = new Set(guestItems.map(i => i.category_id).filter(Boolean))
    setCategories(
      menuData.categories
        .filter(c => guestCatIds.has(c.id))
        .map(c => ({ ...c, name: itemName(c, lang) })) as unknown as Category[],
    )
    setEvents(menuData.offers as unknown as EventOffer[])
    // Names in the guest's language; the server takes the real name from the menu when the order is sent.
    setMenuItems(guestItems.map(i => ({ ...i, name: itemName(i, lang) })) as unknown as MenuItem[])
    setKitchenNotes(menuData.notes as unknown as KitchenNote[])

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const d = menuData.template as any
    if (d) {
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
    }
    setLoading(false)
  }, [menuData, menuLoading, lang])

  // Track order item status for the current order. Guests are anon and may not
  // read order_items directly (nor get its realtime changes), so poll the
  // guest_order_items RPC, which returns just this order's items by id.
  useEffect(() => {
    if (!currentOrderId) return
    let cancelled = false
    const poll = async () => {
      const { data } = await supabase.rpc('guest_order_items', { p_order_id: currentOrderId })
      if (cancelled || !Array.isArray(data)) return
      const rows = data as TrackedItem[]
      setTrackedItems(prev => {
        const byId = new Map(rows.map(r => [r.id, r]))
        const updated = prev.map(i => (byId.has(i.id) ? { ...i, status: byId.get(i.id)!.status } : i))
        const known = new Set(prev.map(i => i.id))
        return [...updated, ...rows.filter(r => !known.has(r.id))]
      })
    }
    poll()
    const timer = setInterval(poll, 5000)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [currentOrderId]) // eslint-disable-line react-hooks/exhaustive-deps

  const getQty = (itemId: string) => cart.get(itemId)?.qty ?? 0

  const addOne = (itemId: string) => {
    if (needsChoice.has(itemId) && !cart.has(itemId)) {
      setItemModalId(itemId)
      return
    }
    setCart(prev => {
      const next = new Map(prev)
      const e = next.get(itemId)
      next.set(itemId, e ? { ...e, qty: e.qty + 1 } : { qty: 1, selectedOptions: [], noteIds: [], customNote: '' })
      return next
    })
  }

  const removeOne = (itemId: string) => {
    setCart(prev => {
      const next = new Map(prev)
      const e = next.get(itemId)
      if (!e) return prev
      if (e.qty <= 1) next.delete(itemId)
      else next.set(itemId, { ...e, qty: e.qty - 1 })
      return next
    })
  }

  const confirmItem = (itemId: string, entry: CartEntry) => {
    setCart(prev => {
      const next = new Map(prev)
      if (entry.qty <= 0) next.delete(itemId)
      else next.set(itemId, entry)
      return next
    })
    setItemModalId(null)
  }

  const placeOrder = async () => {
    if (!table || !restaurant || cartItems.length === 0) return
    setPlacing(true)
    setPlaceError(null)

    // Item payload. For a guest, pos_send_to_kitchen ignores item_name /
    // item_price, re-prices from the menu + option_ids, and prepends the
    // modifier names to the note itself — so the note here is only the kitchen
    // notes + free text.
    const itemInputs = cartItems.map(({ item, entry }) => {
      const noteTxts = entry.noteIds.map(id => kitchenNotes.find(n => n.id === id)?.text).filter(Boolean) as string[]
      if (entry.customNote.trim()) noteTxts.push(entry.customNote.trim())
      const modPrice = entry.selectedOptions.reduce((s, o) => s + o.price, 0)
      return {
        menu_item_id: item.id,
        item_name: item.name,
        item_price: item.price + modPrice,
        qty: entry.qty,
        note: noteTxts.length > 0 ? noteTxts.join(' · ') : null,
        station_id: item.category_id ? (catStationMap.get(item.category_id) ?? null) : null,
        option_ids: entry.selectedOptions.map(o => o.option_id),
      }
    })

    // ── Preferred: one atomic RPC. Guest items land as 'pending' for staff
    //    approval; the per-table lock stops a guest and a waiter double-opening
    //    the same table, and orders.total stays correct via the DB trigger. ──
    let orderId: string | undefined
    let insertedItems: { id: string; item_name: string; qty: number; status: string }[] | null = null

    const { data: sent, error: sendErr } = await supabase.rpc('guest_send_to_kitchen', {
      p_token: qrCode,
      p_items: itemInputs,
    })
    if (sendErr) {
      setPlaceError(t.gm_err_create)
      setPlacing(false)
      return
    }
    const atomic = sent as SendResult | null

    // No client-side fallback: guests can't read orders / order_items, so the
    // old multi-step path can't work anymore — the RPC is the only way in.
    if (atomic) {
      orderId = atomic.order_id
      insertedItems = atomic.items.map(i => ({ id: i.id, item_name: i.item_name, qty: i.qty, status: i.status }))
    }

    if (!orderId) {
      setPlaceError(t.gm_err_create)
      setPlacing(false)
      return
    }

    // The 'guest_order' audit entry is written by pos_send_to_kitchen itself.
    sendPush(restaurant.id, 'guest')

    // Set realtime tracking
    setCurrentOrderId(orderId)
    if (insertedItems) {
      setTrackedItems(prev => {
        const existingIds = new Set(prev.map(i => i.id))
        const newItems = (insertedItems as TrackedItem[]).filter(i => !existingIds.has(i.id))
        return [...prev, ...newItems]
      })
    }

    setCart(new Map())
    setShowCart(false)
    setOrderPlaced(true)
    setPlacing(false)
  }

  if (loading)
    return (
      <div className={`min-h-screen ${tpl.pageBg} flex items-center justify-center`}>
        <Loader2 className="w-8 h-8 text-amber-500 animate-spin" />
      </div>
    )

  if (!restaurant)
    return (
      <div className={`min-h-screen ${tpl.pageBg} flex items-center justify-center`}>
        <UtensilsCrossed className="w-10 h-10 text-gray-200" />
      </div>
    )

  const tableLabel = table?.name ? `${table.table_number} · ${table.name}` : (table?.table_number ?? '')

  // Menu colour drives buttons, prices and qty steppers (not the template's fixed palette).
  const onAccent = textOnAccent(primaryColor)
  const accentBtn = { background: primaryColor, color: onAccent }
  const accentText = { color: primaryColor }
  const qtyBox = { background: `${primaryColor}14`, borderColor: `${primaryColor}40` }

  const settings = (restaurant.settings ?? {}) as Record<string, string>

  const socialLinks = [
    {
      key: 'facebook',
      value: settings.facebook ?? '',
      label: 'Facebook',
      icon: <FacebookIcon className="w-5 h-5" />,
      iconBg: '#1877f2',
      textColor: '#1877f2',
      borderColor: '#bfdbfe',
    },
    {
      key: 'instagram',
      value: settings.instagram ?? '',
      label: 'Instagram',
      icon: <InstagramIcon className="w-5 h-5" />,
      iconBg: '#e1306c',
      textColor: '#e1306c',
      borderColor: '#fbcfe8',
    },
    {
      key: 'snapchat',
      value: settings.snapchat ?? '',
      label: 'Snapchat',
      icon: <SnapchatIcon className="w-5 h-5" />,
      iconBg: '#fffc00',
      textColor: '#ca8a04',
      borderColor: '#fef08a',
    },
    {
      key: 'whatsapp',
      value: settings.whatsapp ?? '',
      label: 'WhatsApp',
      icon: <WhatsAppIcon className="w-5 h-5" />,
      iconBg: '#25d366',
      textColor: '#16a34a',
      borderColor: '#bbf7d0',
    },
    {
      key: 'tiktok',
      value: settings.tiktok ?? '',
      label: 'TikTok',
      icon: <TikTokIcon className="w-5 h-5" />,
      iconBg: '#010101',
      textColor: '#111827',
      borderColor: '#e5e7eb',
    },
    {
      key: 'twitter',
      value: settings.twitter ?? '',
      label: 'X',
      icon: <TwitterXIcon className="w-5 h-5" />,
      iconBg: '#14171a',
      textColor: '#111827',
      borderColor: '#e5e7eb',
    },
    {
      key: 'youtube',
      value: settings.youtube ?? '',
      label: 'YouTube',
      icon: <YoutubeIcon className="w-5 h-5" />,
      iconBg: '#ff0000',
      textColor: '#dc2626',
      borderColor: '#fecaca',
    },
    {
      key: 'maps',
      value: settings.maps_url ?? '',
      label: t.gm_location,
      icon: <MapPin className="w-5 h-5" />,
      iconBg: '#10b981',
      textColor: '#059669',
      borderColor: '#a7f3d0',
    },
  ].filter(s => s.value.trim() !== '')

  return (
    <div className={`min-h-screen ${tpl.pageBg} flex flex-col items-center pt-6 sm:pt-14 text-center pb-28`}>
      <style>{`.cat-scroll::-webkit-scrollbar{display:none} .scroll-hide::-webkit-scrollbar{display:none}`}</style>

      {/* Circle logo */}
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

      {/* Restaurant name */}
      <motion.h1
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.65, ease: [0.22, 1, 0.36, 1], delay: 0.13 }}
        className={`mt-2 sm:mt-4 text-xl sm:text-2xl font-bold tracking-tight px-6 ${tpl.nameColor}`}
      >
        {restaurant.name}
      </motion.h1>

      {/* Table number */}
      {tableLabel && (
        <motion.span
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1], delay: 0.24 }}
          className="mt-1 inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-sm font-semibold"
          style={{ background: `${primaryColor}18`, color: primaryColor }}
        >
          {t.gm_table} {tableLabel}
        </motion.span>
      )}

      {/* Welcome message */}
      <motion.p
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1], delay: 0.35 }}
        className={`mt-2 text-sm px-6 ${tpl.welcomeColor}`}
      >
        {welcomeText ?? t.gm_welcome_guest}
      </motion.p>

      {/* Language picker */}
      <MenuLanguageSwitcher isDark={tpl.pageBg.includes('0a0a') || tpl.pageBg.includes('080c')} accent={primaryColor} />

      {/* Dine-in note (from Dine In settings) */}
      {restaurant?.settings?.dine_in_note && (
        <p className={`mt-2 text-xs px-6 opacity-70 ${tpl.welcomeColor}`}>{restaurant.settings.dine_in_note}</p>
      )}

      {/* Order placed success banner */}
      {orderPlaced && (
        <div className="mx-6 mt-5 w-full max-w-sm flex items-start gap-3 p-4 rounded-2xl bg-emerald-50 border border-emerald-200">
          <CheckCircle2 className="w-5 h-5 text-emerald-500 shrink-0 mt-0.5" />
          <div className="text-left">
            <p className="text-sm font-bold text-emerald-700">{t.gm_order_sent}</p>
            <p className="text-xs text-emerald-600 mt-0.5">{t.gm_order_sent_body}</p>
          </div>
          <button onClick={() => setOrderPlaced(false)} className="ml-auto text-emerald-400 hover:text-emerald-600">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Live order status tracker */}
      {trackedItems.filter(i => i.status !== 'void').length > 0 && (
        <div className="mt-4 w-full max-w-sm px-4">
          <div className="bg-white border border-gray-100 rounded-2xl shadow-sm overflow-hidden">
            <div className="flex items-center gap-2 px-4 py-3 border-b border-gray-100 bg-gray-50">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              <span className="text-sm font-bold text-gray-800">{t.gm_live_updates}</span>
            </div>
            <div className="divide-y divide-gray-50">
              {trackedItems
                .filter(i => i.status !== 'void')
                .map(item => {
                  const s = trackedStatus(item.status)
                  return (
                    <div key={item.id} className={`flex items-center gap-3 px-4 py-3 ${s.bg}`}>
                      <div className="shrink-0">{s.icon}</div>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-semibold text-gray-800 truncate">{trackedName(item.item_name)}</p>
                        <p className={`text-xs font-medium mt-0.5 ${s.color}`}>{t[s.labelKey]}</p>
                      </div>
                      <span className="text-xs text-gray-400 font-medium shrink-0">×{item.qty}</span>
                    </div>
                  )
                })}
            </div>
          </div>
        </div>
      )}

      {/* Category navigation */}
      {categories.length > 0 && (
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.65, ease: [0.22, 1, 0.36, 1], delay: 0.46 }}
          className="w-full mt-3 sm:mt-6 overflow-x-hidden"
        >
          {categoryStyle === 'circles' ? (
            /* ── Circles ── */
            <div
              className="cat-scroll flex gap-3 sm:gap-5 overflow-x-auto px-4 sm:px-6 py-2 sm:py-4 justify-center-safe"
              style={{ scrollbarWidth: 'none', msOverflowStyle: 'none', overflowY: 'visible' } as React.CSSProperties}
            >
              {categories.map(cat => {
                const isActive = activeId === cat.id
                const isDark = tpl.pageBg.includes('0a0a') || tpl.pageBg.includes('080c')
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
                      style={{ color: isActive ? primaryColor : isDark ? '#9ca3af' : '#6b7280' }}
                    >
                      {cat.name}
                    </span>
                  </button>
                )
              })}
            </div>
          ) : categoryStyle === 'square' ? (
            /* ── Square cards ── */
            <div
              className="cat-scroll flex gap-3 overflow-x-auto px-6 py-3 justify-center-safe"
              style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' } as React.CSSProperties}
            >
              {categories.map(cat => {
                const isActive = activeId === cat.id
                const isDark = tpl.pageBg.includes('0a0a') || tpl.pageBg.includes('080c')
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
                      style={{ color: isActive ? primaryColor : isDark ? '#9ca3af' : '#6b7280' }}
                    >
                      {cat.name}
                    </span>
                  </button>
                )
              })}
            </div>
          ) : categoryStyle === 'horizontal' ? (
            /* ── Horizontal list ── */
            <div className="flex flex-col gap-2 px-4 max-w-lg mx-auto w-full">
              {categories.map(cat => {
                const isActive = activeId === cat.id
                const isDark = tpl.pageBg.includes('0a0a') || tpl.pageBg.includes('080c')
                return (
                  <button
                    key={cat.id}
                    onClick={() => {
                      setActiveId(cat.id)
                      setShowItems(true)
                    }}
                    className="flex items-center gap-3 px-4 py-3 rounded-2xl transition-all active:scale-[0.98] text-left"
                    style={{
                      background: isActive ? `${primaryColor}18` : isDark ? 'rgba(255,255,255,0.05)' : '#f9fafb',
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
                      style={{ color: isActive ? primaryColor : isDark ? '#e5e7eb' : '#374151' }}
                    >
                      {cat.name}
                    </span>
                    <span className="text-xs" style={{ color: isDark ? '#6b7280' : '#9ca3af' }}>
                      {menuItems.filter(i => i.category_id === cat.id).length} items
                    </span>
                  </button>
                )
              })}
            </div>
          ) : (
            /* ── Pills ── */
            <div
              className="cat-scroll flex gap-2 overflow-x-auto px-6 py-3 justify-center-safe"
              style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' } as React.CSSProperties}
            >
              {categories.map(cat => {
                const isActive = activeId === cat.id
                const isDark = tpl.pageBg.includes('0a0a') || tpl.pageBg.includes('080c')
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
                            background: isDark ? 'rgba(255,255,255,0.08)' : '#f3f4f6',
                            color: isDark ? 'rgba(255,255,255,0.5)' : '#6b7280',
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

      {/* ── Category items view ── */}
      {showItems &&
        activeId &&
        (() => {
          const activeCat = categories.find(c => c.id === activeId)
          const items = menuItems.filter(i => i.category_id === activeId)
          const catIdx = categories.findIndex(c => c.id === activeId)
          const prevCat = catIdx > 0 ? categories[catIdx - 1] : null
          const nextCat = categories[catIdx + 1] ?? null
          return (
            <div className={`w-full mx-auto mt-4 px-4 pb-10 text-start ${itemStyle === 'carousel' ? '' : 'max-w-lg'}`}>
              {/* Back button */}
              <button
                onClick={() => setShowItems(false)}
                className={`mb-4 ms-2 inline-flex items-center gap-2 ps-3 pe-5 py-2.5 rounded-xl text-base font-bold shadow-md transition-all active:scale-95 active:brightness-90`}
                style={accentBtn}
              >
                {isRTL ? <ChevronRight className="w-5 h-5" /> : <ChevronLeft className="w-5 h-5" />} {t.gm_back}
              </button>
              {/* Category title */}
              {activeCat && (
                <div className="flex items-center gap-2 mb-4 px-2">
                  <span className="w-3 h-3 rounded-full" style={{ background: activeCat.color }} />
                  <h2 className={`text-lg font-bold ${tpl.sectionTitleColor}`}>{activeCat.name}</h2>
                  <span className="text-sm text-gray-400">({items.length})</span>
                </div>
              )}
              {items.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-16 gap-3">
                  <UtensilsCrossed className="w-10 h-10 text-gray-200" />
                  <p className="text-gray-400 text-sm">{t.gm_no_items}</p>
                </div>
              ) : itemStyle === 'carousel' ? (
                /* ── Horizontal slider — swiping past either end opens the prev / next category ── */
                <HorizontalItemRail
                  key={activeId}
                  items={items}
                  prev={prevCat}
                  next={nextCat}
                  onPrev={() => {
                    if (prevCat) setActiveId(prevCat.id)
                  }}
                  onNext={() => {
                    if (nextCat) setActiveId(nextCat.id)
                  }}
                  accent={primaryColor}
                  isDark={tpl.pageBg.includes('0a0a') || tpl.pageBg.includes('080c')}
                  renderItem={item => {
                    const qty = getQty(item.id)
                    const isDark = tpl.pageBg.includes('0a0a') || tpl.pageBg.includes('080c')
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
                              style={{ color: isDark ? 'rgba(255,255,255,0.35)' : '#9ca3af' }}
                            >
                              {item.description}
                            </p>
                          )}
                          {showPrices && (
                            <p className={`text-sm font-extrabold mt-auto pt-1`} style={accentText}>
                              {formatPrice(item.price)}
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
                /* ── List layout ── */
                <div className="space-y-3">
                  {items.map(item => {
                    const qty = getQty(item.id)
                    const isDark = tpl.pageBg.includes('0a0a') || tpl.pageBg.includes('080c')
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
                              style={{ color: isDark ? 'rgba(255,255,255,0.4)' : '#9ca3af' }}
                            >
                              {item.description}
                            </p>
                          )}
                          <div className="flex items-center justify-between mt-0.5 mb-1">
                            {showPrices && (
                              <p className={`text-sm font-extrabold`} style={accentText}>
                                {formatPrice(item.price)}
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
                /* ── Compact list (no image) ── */
                <div
                  className="divide-y"
                  style={{
                    borderColor:
                      tpl.pageBg.includes('0a0a') || tpl.pageBg.includes('080c') ? 'rgba(255,255,255,0.07)' : '#f3f4f6',
                  }}
                >
                  {items.map(item => {
                    const qty = getQty(item.id)
                    const isDark = tpl.pageBg.includes('0a0a') || tpl.pageBg.includes('080c')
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
                              style={{ color: isDark ? 'rgba(255,255,255,0.35)' : '#9ca3af' }}
                            >
                              {item.description}
                            </p>
                          )}
                          {showPrices && (
                            <p className={`text-xs font-bold mt-1`} style={accentText}>
                              {formatPrice(item.price)}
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
                /* ── Grid layout ── */
                <div className="grid grid-cols-2 gap-3">
                  {items.map(item => {
                    const qty = getQty(item.id)
                    const isDark = tpl.pageBg.includes('0a0a') || tpl.pageBg.includes('080c')
                    return (
                      <div
                        key={item.id}
                        className={`rounded-2xl border shadow-sm overflow-hidden flex flex-col relative ${tpl.itemCardBg} ${tpl.itemCardBorder}`}
                        style={{ boxShadow: qty > 0 ? `0 0 0 2px ${primaryColor}` : undefined }}
                      >
                        {/* Image */}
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
                        {/* Info */}
                        <div className="p-2 flex-1 flex flex-col gap-1">
                          <p className={`text-xs font-bold line-clamp-2 leading-snug ${tpl.itemNameColor}`}>
                            {item.name}
                          </p>
                          {showDescs && item.description && (
                            <p
                              className="text-[10px] line-clamp-2 leading-snug"
                              style={{ color: isDark ? 'rgba(255,255,255,0.35)' : '#9ca3af' }}
                            >
                              {item.description}
                            </p>
                          )}
                          {showPrices && (
                            <p className={`text-xs font-extrabold mt-auto`} style={accentText}>
                              {formatPrice(item.price)}
                            </p>
                          )}
                        </div>
                        {/* Add / qty controls */}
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

      {/* ── Events & Offers + Social (hidden when browsing items) ── */}
      {!showItems && (
        <>
          {events.length > 0 && (
            <motion.div
              className="w-full mt-6"
              initial={{ opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.75, ease: [0.22, 1, 0.36, 1], delay: 0.62 }}
            >
              <h2 className={`text-lg font-bold mb-3 px-4 text-center ${tpl.sectionTitleColor}`}>
                {t.gm_events_offers}
              </h2>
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
                      transition={{ duration: 0.65, ease: [0.22, 1, 0.36, 1], delay: 0.62 + idx * 0.12 }}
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
                        className={`text-xs font-semibold text-center w-20 leading-tight line-clamp-2 ${tpl.sectionTitleColor}`}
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
                      transition={{ duration: 0.65, ease: [0.22, 1, 0.36, 1], delay: 0.62 + idx * 0.12 }}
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
                      transition={{ duration: 0.65, ease: [0.22, 1, 0.36, 1], delay: 0.62 + idx * 0.12 }}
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
              transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1], delay: 0.86 }}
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
                        transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1], delay: 0.91 + idx * 0.09 }}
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
                        transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1], delay: 0.91 + idx * 0.09 }}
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
                        transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1], delay: 0.91 + idx * 0.09 }}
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

      {/* ── Call Waiter button ── */}
      {table && !showCart && !isOff(restaurant?.settings?.show_call_waiter) && (
        <div className={`fixed z-40 transition-all duration-300 ${cartCount > 0 ? 'bottom-24' : 'bottom-6'} right-4`}>
          <button
            onClick={callWaiter}
            disabled={waiterCooldown || waiterLoading}
            className={`flex items-center gap-2 px-4 py-3 rounded-2xl shadow-xl active:scale-95 transition-all text-sm font-bold
              ${
                waiterCalled
                  ? 'bg-emerald-500 shadow-emerald-500/40 text-white'
                  : waiterCooldown
                    ? 'bg-gray-400/80 text-white/70 cursor-not-allowed'
                    : 'bg-white border-2'
              }`}
            style={
              !waiterCalled && !waiterCooldown
                ? { borderColor: primaryColor, color: primaryColor, boxShadow: `0 20px 25px -5px ${primaryColor}33` }
                : undefined
            }
          >
            {waiterLoading ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <BellRing className={`w-4 h-4 ${waiterCalled ? 'animate-bounce' : ''}`} />
            )}
            {waiterCalled ? t.gm_waiter_coming : waiterCooldown ? t.gm_waiter_called : t.gm_call_waiter}
          </button>
        </div>
      )}

      {/* ── Floating cart button ── */}
      {cartCount > 0 && !showCart && (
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
      {showCart && (
        <div className="fixed inset-0 z-50 flex flex-col justify-end bg-black/40" onClick={() => setShowCart(false)}>
          <div
            className="bg-white rounded-t-3xl max-h-[85vh] flex flex-col overflow-hidden"
            onClick={e => e.stopPropagation()}
          >
            {/* Handle */}
            <div className="flex justify-center pt-3 pb-2">
              <div className="w-10 h-1 rounded-full bg-gray-200" />
            </div>

            {/* Header */}
            <div className="flex items-center justify-between px-5 pb-3 border-b border-gray-100">
              <div>
                <h2 className="text-base font-bold text-gray-900">{t.gm_your_order}</h2>
                <p className="text-xs text-gray-400 mt-0.5">
                  {cartCount} {cartCount !== 1 ? t.gm_items : t.gm_item} · {t.gm_table} {tableLabel}
                </p>
              </div>
              <button
                onClick={() => setShowCart(false)}
                className="w-8 h-8 rounded-full bg-gray-100 flex items-center justify-center text-gray-500 hover:bg-gray-200 transition-all"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Items */}
            <div className="flex-1 overflow-y-auto px-5 py-3 space-y-3">
              {cartItems.map(({ item, entry }) => {
                const modPrice = entry.selectedOptions.reduce((s, o) => s + o.price, 0)
                const lineTotal = (item.price + modPrice) * entry.qty
                const noteTexts = entry.noteIds
                  .map(id => kitchenNotes.find(n => n.id === id)?.text)
                  .filter(Boolean) as string[]
                const allNotes = [
                  ...entry.selectedOptions.map(o => o.option_name),
                  ...noteTexts,
                  ...(entry.customNote.trim() ? [entry.customNote.trim()] : []),
                ]
                return (
                  <div key={item.id} className="rounded-2xl border border-gray-100 bg-gray-50 overflow-hidden">
                    {/* Main row */}
                    <div className="flex items-center gap-3 px-3 pt-3 pb-2">
                      {/* Image */}
                      <div className="w-11 h-11 rounded-xl overflow-hidden bg-gray-200 shrink-0 relative">
                        {item.image_url ? (
                          <NextImage src={item.image_url} alt={item.name} fill className="object-cover" />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center">
                            <UtensilsCrossed className="w-4 h-4 text-gray-300" />
                          </div>
                        )}
                      </div>
                      {/* Name + price */}
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-bold text-gray-900 line-clamp-1">{item.name}</p>
                        <p className="text-xs font-bold mt-0.5" style={{ color: primaryColor }}>
                          {formatPrice(lineTotal)}
                        </p>
                      </div>
                      {/* Qty controls */}
                      <div className="flex items-center gap-1 rounded-xl border border-gray-200 bg-white shrink-0">
                        <button
                          onClick={() => removeOne(item.id)}
                          className="w-8 h-8 flex items-center justify-center text-gray-500 active:scale-90 transition-all"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <span className="text-sm font-bold text-gray-800 w-5 text-center tabular-nums">
                          {entry.qty}
                        </span>
                        <button
                          onClick={() => addOne(item.id)}
                          className="w-8 h-8 flex items-center justify-center text-gray-500 active:scale-90 transition-all"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    {/* Customizations strip + pencil */}
                    <div className="flex items-center gap-2 px-3 pb-3">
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

            {/* Total + place order */}
            <div className="px-5 pt-3 pb-6 border-t border-gray-100 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-sm text-gray-500 font-medium">{t.gm_total}</span>
                <span className="text-base font-extrabold" style={{ color: primaryColor }}>
                  {formatPrice(cartTotal)}
                </span>
              </div>
              {placeError && <p className="text-xs text-rose-500 text-center">{placeError}</p>}
              {isOff(restaurant?.settings?.enable_qr_ordering) ? (
                <div className="w-full flex items-center justify-center gap-2 py-4 rounded-2xl bg-white/8 border border-white/10 text-white/40 text-sm font-semibold">
                  <UtensilsCrossed className="w-4 h-4" />
                  {t.gm_ordering_unavailable}
                </div>
              ) : (
                <button
                  onClick={placeOrder}
                  disabled={placing}
                  className="w-full flex items-center justify-center gap-2 py-4 rounded-2xl text-sm font-bold active:scale-95 transition-all disabled:opacity-60"
                  style={{ background: primaryColor, color: onAccent, boxShadow: `0 6px 24px ${primaryColor}40` }}
                >
                  {placing ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShoppingCart className="w-4 h-4" />}
                  {placing ? t.gm_placing : t.gm_place_order}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── Story Viewer ── */}
      {storyViewerIndex !== null &&
        events[storyViewerIndex] &&
        (() => {
          const ev = events[storyViewerIndex]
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

              {/* Prev arrow (points toward where earlier stories sit — right in RTL) */}
              <button
                onClick={storyGoPrev}
                className={`hidden sm:flex relative z-20 w-10 h-10 rounded-full bg-white/20 backdrop-blur-sm items-center justify-center active:scale-90 transition-transform mx-3 ${storyViewerIndex === 0 ? 'invisible pointer-events-none' : ''}`}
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
                        {i === storyViewerIndex && (
                          <div
                            key={storyKey}
                            className={`h-full bg-white rounded-full ${isRTL ? 'origin-right' : 'origin-left'}`}
                            style={{ animation: 'story-progress 10s linear forwards' }}
                          />
                        )}
                        {i < storyViewerIndex && <div className="h-full bg-white rounded-full w-full" />}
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
                    {storyViewerIndex + 1} / {events.length}
                  </p>
                </div>

                {/* Tap zones */}
                <div className="absolute inset-0 flex z-20">
                  <div className="w-1/3 h-full cursor-pointer" onClick={storyGoPrev} />
                  <div className="w-2/3 h-full cursor-pointer" onClick={storyGoNext} />
                </div>
              </div>

              {/* Next arrow (points toward the next story — left in RTL) */}
              <button
                onClick={storyGoNext}
                className={`hidden sm:flex relative z-20 w-10 h-10 rounded-full bg-white/20 backdrop-blur-sm items-center justify-center active:scale-90 transition-transform mx-3 ${storyViewerIndex >= events.length - 1 ? 'invisible pointer-events-none' : ''}`}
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

      {/* ── Item customize modal ── */}
      {itemModalId &&
        (() => {
          const item = menuItems.find(m => m.id === itemModalId)
          if (!item) return null
          const existing = cart.get(itemModalId) ?? { qty: 1, selectedOptions: [], noteIds: [], customNote: '' }
          return (
            <GuestItemModal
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
    </div>
  )
}

// ── Guest Item Modal ──────────────────────────────────────────
function GuestItemModal({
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
  const { t, lang } = useLanguage()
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
      .select(
        'menu_modifiers(id,name,name_en,name_ar,required,min_select,max_select,modifier_options(id,name,name_en,name_ar,price,sort_order))',
      )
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
                name_en: m.name_en,
                name_ar: m.name_ar,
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
  const lineTotal = (item.price + modPrice) * local.qty
  const isEditing = initial.qty > 0
  const choicesComplete = modGroups.every(grp => {
    if (grp.options.length === 0) return true
    const need = Math.min(grp.options.length, Math.max(grp.min_select ?? 0, grp.required ? 1 : 0))
    return local.selectedOptions.filter(o => o.modifier_id === grp.id).length >= need
  })

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" onClick={onClose}>
      {/* Backdrop */}
      <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" />

      {/* Card */}
      <div
        className="relative bg-white rounded-3xl w-full max-w-sm shadow-2xl overflow-hidden flex flex-col max-h-[88vh]"
        onClick={e => e.stopPropagation()}
      >
        {/* ── Hero image ── */}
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
                {formatPrice(item.price + modPrice)}
              </p>
            </div>
          </div>
        ) : (
          <div className="shrink-0 flex items-center justify-between px-4 py-4 border-b border-gray-100">
            <div>
              <p className="text-base font-extrabold text-gray-900">{item.name}</p>
              <p className="text-sm font-bold mt-0.5" style={{ color: accent }}>
                {formatPrice(item.price + modPrice)}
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

        {/* ── Qty row ── */}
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

        {/* ── Scrollable content ── */}
        <div className="flex-1 overflow-y-auto divide-y divide-gray-100">
          {/* Modifiers */}
          {loadingMods ? (
            <div className="flex justify-center py-6">
              <Loader2 className="w-5 h-5 animate-spin" style={{ color: accent }} />
            </div>
          ) : (
            modGroups.map(group => (
              <div key={group.id} className="px-4 py-3">
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-1.5">
                    <span className="text-sm font-bold text-gray-900">{itemName(group, lang)}</span>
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
                          {itemName(opt, lang)}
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

          {/* Kitchen Notes */}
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

          {/* Special Request */}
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

        {/* ── Footer ── */}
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

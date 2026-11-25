'use client'
import { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import { useOrderMenu } from '@/hooks/useOrderMenu'
import { useRestaurant } from '@/hooks/useRestaurant'
import { browserOnline } from '@/lib/edition'
import { logAudit } from '@/lib/logAudit'
import { enqueueOrder, getQueueCount, syncAllQueued } from '@/lib/offlineQueue'
import { assignOrderNumber } from '@/lib/orderNumber'
import { sendToKitchenAtomic, type SendResult } from '@/lib/orderSend'
import { usePermissions } from '@/lib/permissions/PermissionsContext'
import { printKitchenTicket } from '@/lib/printKitchenTicket'
import { enqueuePrint } from '@/lib/printQueue'
import { refetchOnRejoin } from '@/lib/realtimeResync'
import { createClient } from '@/lib/supabase/client'
import type { DraftEntry, DbOrderItem, DbMenuItem } from './types'

export function useOrderState(table: string, guestCount: number) {
  const supabase = createClient()

  // ── Restaurant identity (from localStorage, no query) ─────────
  const [restaurantId] = useState<string | null>(() =>
    typeof window !== 'undefined' ? localStorage.getItem('restaurant_id') : null,
  )
  const { restaurant } = useRestaurant(restaurantId)
  const restaurantName = restaurant?.name ?? ''

  // ── Staff identity, for "who sent this" on the kitchen ticket ──
  // Never a login email (same rule as the receipt's cashier field) — see
  // payment-screen.tsx's identical cashier resolution.
  const { isOwner, isPinStaff, staffName, roleName } = usePermissions()
  const [authFullName, setAuthFullName] = useState<string | null>(null)
  useEffect(() => {
    supabase.auth.getUser().then(({ data: { user } }) => {
      setAuthFullName((user?.user_metadata?.full_name as string) ?? null)
    })
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const staffLabel = isOwner
    ? 'SuperAdmin'
    : isPinStaff && staffName
      ? staffName
      : authFullName || staffName || roleName || 'Staff'

  // ── Menu data (shared SWR cache, reused between table opens) ──
  const { menu, loading: menuLoading } = useOrderMenu(restaurantId)
  const { menuItems, kitchenNotes } = menu
  // Hide categories with no available items so staff never land on an empty tab.
  const categories = useMemo(() => {
    const used = new Set(menuItems.map(m => m.category_id))
    return menu.categories.filter(c => used.has(c.id))
  }, [menu.categories, menuItems])
  const catStationMap = useMemo(() => new Map<string, string>(menu.catStationMap), [menu.catStationMap])

  // ── Order identity ───────────────────────────────────────────
  const [orderId, setOrderId] = useState<string | null>(null)
  const [orderNum, setOrderNum] = useState<string | null>(null)
  // Guest count saved on the existing order — lets the page hydrate the header
  // when the URL carries no ?guests= param (e.g. opening the table from a tile).
  const [dbGuests, setDbGuests] = useState<number | null>(null)

  // ── Ordered items (order-specific) ───────────────────────────
  const [dbItems, setDbItems] = useState<DbOrderItem[]>([])

  // ── Draft (items not yet sent) ───────────────────────────────
  const [draft, setDraft] = useState<Map<string, DraftEntry>>(new Map())

  // ── UI state owned by the hook ───────────────────────────────
  // `activeCategory` derives its default from the (cached) menu so no effect
  // is needed to seed it; an explicit user pick takes precedence.
  const [pickedCategory, setActiveCategory] = useState<string>('')
  const activeCategory = pickedCategory || categories[0]?.id || ''
  const [activeTab, setActiveTab] = useState<'ordering' | 'ordered'>('ordering')
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [initError, setInitError] = useState<string | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [actionItem, setActionItem] = useState<DbOrderItem | null>(null)
  // Flips true when this order's status leaves 'active' from a write this tab
  // didn't make — i.e. another device (or this same table's payment screen on
  // another device) paid/closed/voided it while this screen was still open.
  const [orderClosedElsewhere, setOrderClosedElsewhere] = useState(false)

  // ── Offline queue state ──────────────────────────────────────
  const [isOnline, setIsOnline] = useState(true)
  const [queueCount, setQueueCount] = useState(0)
  const [syncing, setSyncing] = useState(false)

  // Refs for use inside event handlers registered once at mount
  const restaurantIdRef = useRef<string | null>(null)
  const initRef = useRef<() => Promise<void>>(() => Promise.resolve())
  useEffect(() => {
    restaurantIdRef.current = restaurantId
  }, [restaurantId])

  // ── Online / offline detection + auto-sync ──────────────────
  useEffect(() => {
    setIsOnline(browserOnline())
    setQueueCount(getQueueCount())

    const onOnline = async () => {
      setIsOnline(true)
      const count = getQueueCount()
      if (count === 0) return
      setSyncing(true)
      await syncAllQueued(supabase)
      setQueueCount(getQueueCount())
      setSyncing(false)
      initRef.current()
    }
    const onOffline = () => setIsOnline(browserOnline())

    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    return () => {
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // ── Init — only the order-specific reads; menu comes from cache ─
  const init = useCallback(async () => {
    setLoading(true)
    setInitError(null)

    const rid = restaurantId ?? ''
    if (!rid) {
      setInitError('Restaurant not found.')
      setLoading(false)
      return
    }

    const { data: existing, error: existingErr } = await supabase
      .from('orders')
      .select('id,order_num,guests')
      .eq('restaurant_id', rid)
      .eq('table_number', parseInt(table))
      .eq('status', 'active')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    if (existingErr) {
      setInitError(existingErr.message)
      setLoading(false)
      return
    }

    const ex = existing as { id: string; order_num?: string | null; guests?: number | null } | null
    const oid = ex?.id ?? null
    setOrderId(oid)
    setOrderNum(ex?.order_num ?? null)
    setDbGuests(ex?.guests ?? null)

    if (oid) {
      const { data: orderItems } = await supabase
        .from('order_items')
        .select('id,item_name,item_price,qty,status,note')
        .eq('order_id', oid)
        .neq('status', 'void')
        .order('created_at')
      const loaded = (orderItems ?? []) as DbOrderItem[]
      setDbItems(loaded)
      if (loaded.length > 0) setActiveTab('ordered')
    } else {
      setDbItems([])
    }
    setLoading(false)
  }, [table, restaurantId]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    initRef.current = init
  }, [init])
  useEffect(() => {
    init()
  }, [init])

  // ── Reset order identity when the table itself changes ────────
  // The order screen for /dashboard/order/[table] is the same React
  // component across a client-side navigation between tables (only the
  // route param changes), so without this, switching straight from a table
  // with an open order to a brand-new one left orderId/orderNum/dbItems/draft
  // holding the PREVIOUS table's values until init()'s async fetch resolved —
  // a fast tap on Send in that window could attach new items to the old
  // table's order number instead of getting the new table's own number.
  useEffect(() => {
    setOrderId(null)
    setOrderNum(null)
    setDbGuests(null)
    setDbItems([])
    setDraft(new Map())
    setActiveTab('ordering')
  }, [table])

  // ── Realtime: KDS status updates + the order itself being closed out
  // from under this screen (paid/voided/closed on another device) ───
  useEffect(() => {
    if (!orderId) return
    const channel = supabase
      .channel(`order-items-${orderId}`)
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'order_items', filter: `order_id=eq.${orderId}` },
        payload => {
          const updated = payload.new as { id: string; status: string }
          setDbItems(prev =>
            prev.map(i => (i.id === updated.id ? { ...i, status: updated.status as DbOrderItem['status'] } : i)),
          )
        },
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'orders', filter: `id=eq.${orderId}` },
        payload => {
          const updated = payload.new as { status: string }
          if (updated.status !== 'active') setOrderClosedElsewhere(true)
        },
      )
      .subscribe(refetchOnRejoin(() => initRef.current()))
    return () => {
      supabase.removeChannel(channel)
    }
  }, [orderId]) // eslint-disable-line react-hooks/exhaustive-deps

  // ── Draft helpers ─────────────────────────────────────────────
  const draftAdd = (item: DbMenuItem) => {
    setDraft(prev => {
      const m = new Map(prev)
      const ex = m.get(item.id)
      m.set(
        item.id,
        ex ? { ...ex, qty: ex.qty + 1 } : { qty: 1, selectedNoteIds: [], customNote: '', selectedOptions: [] },
      )
      return m
    })
    setActiveTab('ordering')
  }

  const draftChange = (itemId: string, delta: number) => {
    setDraft(prev => {
      const m = new Map(prev)
      const ex = m.get(itemId)
      if (!ex) return m
      const next = ex.qty + delta
      next <= 0 ? m.delete(itemId) : m.set(itemId, { ...ex, qty: next })
      return m
    })
  }

  const draftSet = (itemId: string, entry: DraftEntry) => {
    setDraft(prev => {
      const m = new Map(prev)
      m.set(itemId, entry)
      return m
    })
  }

  // ── Create order on first send ────────────────────────────────
  const createOrderIfNeeded = async (): Promise<string | null> => {
    if (orderId) return orderId
    if (!restaurantId) return null
    const { data: newOrder, error } = await supabase
      .from('orders')
      .insert({
        restaurant_id: restaurantId,
        table_number: parseInt(table),
        guests: guestCount,
        status: 'active',
        total: 0,
      })
      .select('id')
      .single()
    if (error || !newOrder) {
      setSendError(error?.message ?? 'Failed to open table')
      return null
    }
    setOrderId(newOrder.id)
    return newOrder.id
  }

  // ── Mint a fresh order number for THIS send ────────────────────
  // Mirrors pos_send_to_kitchen (20260913_03), which reassigns order_num on
  // every send instead of only the table's first — two separate kitchen
  // tickets for the same still-open table must never carry the same number.
  const nextOrderNumber = async (oid: string): Promise<string | null> => {
    if (!restaurantId) return null
    try {
      const ordNum = await assignOrderNumber(supabase, restaurantId, oid)
      setOrderNum(ordNum)
      return ordNum
    } catch (e) {
      // Number assignment failed (see legacyAssignOrderNumber) — surface it
      // rather than silently leaving the order numberless or mis-numbered.
      setSendError(e instanceof Error ? e.message : 'Failed to assign order number')
      return null
    }
  }

  // ── Update guest count in DB ──────────────────────────────────
  const updateGuestInDb = async (count: number) => {
    if (orderId) {
      await supabase.from('orders').update({ guests: count }).eq('id', orderId)
    }
  }

  // ── Manual queue sync ─────────────────────────────────────────
  const syncQueuedOrders = useCallback(async () => {
    if (!browserOnline() || syncing) return
    setSyncing(true)
    await syncAllQueued(supabase)
    setQueueCount(getQueueCount())
    setSyncing(false)
    init()
  }, [syncing]) // eslint-disable-line react-hooks/exhaustive-deps

  // ── Send all draft items to kitchen ──────────────────────────
  const handleSend = async () => {
    if (draft.size === 0 || loading) return
    setSending(true)
    setSendError(null)
    if (!restaurantId) {
      setSending(false)
      return
    }

    const now = new Date().toISOString()
    const baseRows = Array.from(draft.entries()).map(([menuId, entry]) => {
      const item = menuItems.find(m => m.id === menuId)!
      const modNames = entry.selectedOptions.map(o => o.option_name)
      const noteTexts = entry.selectedNoteIds
        .map(id => kitchenNotes.find(n => n.id === id)?.text)
        .filter(Boolean) as string[]
      if (entry.customNote.trim()) noteTexts.push(entry.customNote.trim())
      const modPrice = entry.selectedOptions.reduce((s, o) => s + o.price, 0)
      const allParts = [...modNames, ...noteTexts]
      return {
        menu_item_id: menuId,
        item_name: item.name,
        item_price: Number(item.price) + modPrice,
        qty: entry.qty,
        status: 'sent' as const,
        sent_at: now,
        note: allParts.length > 0 ? allParts.join(' · ') : null,
        station_id: item.category_id ? (catStationMap.get(item.category_id) ?? null) : null,
      }
    })

    // ── Offline: save to queue, show locally ──────────────────
    if (!browserOnline()) {
      enqueueOrder({
        restaurant_id: restaurantId,
        table_number: parseInt(table),
        table_label: table,
        guests: guestCount,
        items: baseRows.map(r => ({
          menu_item_id: r.menu_item_id,
          item_name: r.item_name,
          item_price: r.item_price,
          qty: r.qty,
          note: r.note,
          station_id: r.station_id,
        })),
        staff_id: typeof window !== 'undefined' ? localStorage.getItem('pos_staff_id') : null,
        staff_name: typeof window !== 'undefined' ? localStorage.getItem('pos_staff_name') : null,
      })
      setDbItems(prev => [
        ...prev,
        ...baseRows.map((r, i) => ({
          id: `queued_${Date.now()}_${i}`,
          item_name: r.item_name,
          item_price: r.item_price,
          qty: r.qty,
          status: 'queued' as const,
          note: r.note,
        })),
      ])
      setDraft(new Map())
      setActiveTab('ordered')
      setQueueCount(getQueueCount())
      setSending(false)
      return
    }

    const mergeInto = (prev: DbOrderItem[], newItems: DbOrderItem[]) => {
      const merged = [...prev]
      newItems.forEach(ni => {
        const ex = merged.find(
          m =>
            m.item_name === ni.item_name &&
            m.item_price === ni.item_price &&
            m.status === 'sent' &&
            !ni.note &&
            !m.note,
        )
        ex ? (ex.qty += ni.qty) : merged.push(ni)
      })
      return merged
    }
    const printTicket = (ordNum: string | null) => {
      const ticketItems = baseRows.map(r => ({ name: r.item_name, qty: r.qty, note: r.note }))
      enqueuePrint({
        kind: 'kitchen',
        title: `Kitchen ticket · Table ${table}`,
        detail: ticketItems.map(i => `${i.qty}× ${i.name}`).join(', '),
        run: () =>
          printKitchenTicket({
            restaurantId,
            tableNum: table,
            orderNum: ordNum,
            items: ticketItems,
            sentBy: staffLabel,
          }),
      })
    }

    // ── Online: one atomic RPC (find/create order + number + items, under a
    //    per-table lock). Falls back to the legacy 4-step path pre-migration. ──
    let atomic: SendResult | null = null
    try {
      atomic = await sendToKitchenAtomic(supabase, {
        restaurantId,
        tableNumber: parseInt(table),
        guests: guestCount,
        items: baseRows.map(r => ({
          menu_item_id: r.menu_item_id,
          item_name: r.item_name,
          item_price: r.item_price,
          qty: r.qty,
          note: r.note,
          station_id: r.station_id,
        })),
      })
    } catch (e) {
      setSendError(e instanceof Error ? e.message : 'Failed to send')
      setSending(false)
      return
    }

    if (atomic) {
      setOrderId(atomic.order_id)
      if (atomic.order_num) setOrderNum(atomic.order_num)
      setDbItems(prev => mergeInto(prev, atomic!.items as DbOrderItem[]))
      setDraft(new Map())
      setActiveTab('ordered')
      logAudit(restaurantId, 'send_to_kitchen', {
        table,
        order_id: atomic.order_id,
        item_count: baseRows.length,
        items: baseRows.map(r => `${r.qty}× ${r.item_name}`).join(', '),
      })
      printTicket(atomic.order_num)
      setSending(false)
      return
    }

    // ── Fallback: legacy multi-step path (pre-migration only) ──────────────
    const oid = await createOrderIfNeeded()
    if (!oid) {
      setSending(false)
      return
    }
    const ordNum = await nextOrderNumber(oid)
    if (!ordNum) {
      setSending(false)
      return
    }

    const rows = baseRows.map(r => ({ ...r, order_id: oid }))
    const { data: inserted, error } = await supabase
      .from('order_items')
      .insert(rows)
      .select('id,item_name,item_price,qty,status,note')

    if (error) {
      setSendError(error.message)
    } else if (inserted) {
      const newItems = inserted as DbOrderItem[]
      setDbItems(prev => mergeInto(prev, newItems))
      const allItems = [...dbItems, ...newItems]
      const total = allItems.reduce((s, i) => s + i.item_price * i.qty, 0)
      await supabase.from('orders').update({ total, updated_at: new Date().toISOString() }).eq('id', oid)
      setDraft(new Map())
      setActiveTab('ordered')

      if (restaurantId) {
        logAudit(restaurantId, 'send_to_kitchen', {
          table,
          order_id: oid,
          item_count: rows.length,
          items: rows.map(r => `${r.qty}× ${r.item_name}`).join(', '),
        })
        printTicket(ordNum)
      }
    }
    setSending(false)
  }

  // ── Send a single item (from ItemModal "Send to Kitchen") ─────
  const sendSingleItem = async (menuItem: DbMenuItem, entry: DraftEntry): Promise<boolean> => {
    if (loading) return false
    setSending(true)
    setSendError(null)
    if (!restaurantId) {
      setSending(false)
      return false
    }

    const modNames = entry.selectedOptions.map(o => o.option_name)
    const noteTexts = entry.selectedNoteIds
      .map(id => kitchenNotes.find(n => n.id === id)?.text)
      .filter(Boolean) as string[]
    if (entry.customNote.trim()) noteTexts.push(entry.customNote.trim())
    const modPrice = entry.selectedOptions.reduce((s, o) => s + o.price, 0)
    const allParts = [...modNames, ...noteTexts]
    const now = new Date().toISOString()

    const baseRow = {
      menu_item_id: menuItem.id,
      item_name: menuItem.name,
      item_price: Number(menuItem.price) + modPrice,
      qty: entry.qty,
      status: 'sent' as const,
      sent_at: now,
      note: allParts.length > 0 ? allParts.join(' · ') : null,
      station_id: menuItem.category_id ? (catStationMap.get(menuItem.category_id) ?? null) : null,
    }

    // ── Offline: queue single item ────────────────────────────
    if (!browserOnline()) {
      enqueueOrder({
        restaurant_id: restaurantId,
        table_number: parseInt(table),
        table_label: table,
        guests: guestCount,
        items: [
          {
            menu_item_id: baseRow.menu_item_id,
            item_name: baseRow.item_name,
            item_price: baseRow.item_price,
            qty: baseRow.qty,
            note: baseRow.note,
            station_id: baseRow.station_id,
          },
        ],
        staff_id: typeof window !== 'undefined' ? localStorage.getItem('pos_staff_id') : null,
        staff_name: typeof window !== 'undefined' ? localStorage.getItem('pos_staff_name') : null,
      })
      setDbItems(prev => [
        ...prev,
        {
          id: `queued_${Date.now()}_0`,
          item_name: baseRow.item_name,
          item_price: baseRow.item_price,
          qty: baseRow.qty,
          status: 'queued' as const,
          note: baseRow.note,
        },
      ])
      setDraft(prev => {
        const m = new Map(prev)
        m.delete(menuItem.id)
        return m
      })
      setActiveTab('ordered')
      setQueueCount(getQueueCount())
      setSending(false)
      return true
    }

    // ── Online: atomic RPC first, legacy fallback pre-migration ───────────
    let atomic: SendResult | null = null
    try {
      atomic = await sendToKitchenAtomic(supabase, {
        restaurantId,
        tableNumber: parseInt(table),
        guests: guestCount,
        items: [
          {
            menu_item_id: baseRow.menu_item_id,
            item_name: baseRow.item_name,
            item_price: baseRow.item_price,
            qty: baseRow.qty,
            note: baseRow.note,
            station_id: baseRow.station_id,
          },
        ],
      })
    } catch (e) {
      setSendError(e instanceof Error ? e.message : 'Failed to send')
      setSending(false)
      return false
    }

    if (atomic) {
      setOrderId(atomic.order_id)
      if (atomic.order_num) setOrderNum(atomic.order_num)
      setDbItems(prev => [...prev, ...(atomic!.items as DbOrderItem[])])
      setDraft(prev => {
        const m = new Map(prev)
        m.delete(menuItem.id)
        return m
      })
      setActiveTab('ordered')
      logAudit(restaurantId, 'send_to_kitchen', {
        table,
        order_id: atomic.order_id,
        item_name: menuItem.name,
        qty: entry.qty,
      })
      setSending(false)
      return true
    }

    // ── Fallback: legacy multi-step path (pre-migration only) ─────────────
    const oid = await createOrderIfNeeded()
    if (!oid) {
      setSending(false)
      return false
    }
    if (!(await nextOrderNumber(oid))) {
      setSending(false)
      return false
    }

    const row = { ...baseRow, order_id: oid }
    const { data: inserted, error } = await supabase
      .from('order_items')
      .insert([row])
      .select('id,item_name,item_price,qty,status,note')

    if (error) {
      setSendError(error.message)
      setSending(false)
      return false
    }
    if (inserted) {
      const newItems = inserted as DbOrderItem[]
      setDbItems(prev => [...prev, ...newItems])
      const allItems = [...dbItems, ...newItems]
      const total = allItems.reduce((s, i) => s + i.item_price * i.qty, 0)
      await supabase.from('orders').update({ total, updated_at: new Date().toISOString() }).eq('id', oid)
      setDraft(prev => {
        const m = new Map(prev)
        m.delete(menuItem.id)
        return m
      })
      setActiveTab('ordered')
      if (restaurantId) {
        logAudit(restaurantId, 'send_to_kitchen', {
          table,
          order_id: oid,
          item_name: menuItem.name,
          qty: entry.qty,
        })
      }
    }
    setSending(false)
    return true
  }

  // ── Void a sent item ─────────────────────────────────────────
  const voidItem = async (itemId: string, reason: string) => {
    const {
      data: { user },
    } = await supabase.auth.getUser()
    const voidedBy = user?.user_metadata?.full_name ?? user?.email ?? 'Staff'
    await supabase
      .from('order_items')
      .update({ status: 'void', void_reason: reason, voided_by: voidedBy })
      .eq('id', itemId)
    const remaining = dbItems.filter(i => i.id !== itemId)
    setDbItems(remaining)
    if (orderId && remaining.length === 0) {
      await supabase.from('orders').update({ status: 'closed', updated_at: new Date().toISOString() }).eq('id', orderId)
    }
  }

  // ── Derived values ───────────────────────────────────────────
  const visible = menuItems.filter(m => !activeCategory || m.category_id === activeCategory)
  const sentItems = dbItems.filter(
    i => i.status === 'sent' || i.status === 'cooking' || i.status === 'ready' || i.status === 'queued',
  )
  const draftEntries = Array.from(draft.entries())
    .map(([id, entry]) => ({ item: menuItems.find(m => m.id === id)!, entry }))
    .filter(o => o.item)
  const draftTotal = draftEntries.reduce((s, o) => {
    const modPrice = o.entry.selectedOptions.reduce((m, opt) => m + opt.price, 0)
    return s + (Number(o.item.price) + modPrice) * o.entry.qty
  }, 0)
  const sentTotal = sentItems.filter(i => i.status !== 'queued').reduce((s, i) => s + i.item_price * i.qty, 0)
  const grandTotal = draftTotal + sentItems.reduce((s, i) => s + i.item_price * i.qty, 0)
  const draftQty = (id: string) => draft.get(id)?.qty ?? 0

  return {
    supabase,
    // identity
    restaurantId,
    restaurantName,
    orderId,
    orderNum,
    dbGuests,
    // data
    dbItems,
    setDbItems,
    categories,
    menuItems,
    kitchenNotes,
    // draft
    draft,
    setDraft,
    // ui
    activeCategory,
    setActiveCategory,
    activeTab,
    setActiveTab,
    sending,
    setSending,
    sendError,
    setSendError,
    loading,
    menuLoading,
    initError,
    init,
    editingId,
    setEditingId,
    actionItem,
    setActionItem,
    orderClosedElsewhere,
    // offline
    isOnline,
    queueCount,
    syncing,
    syncQueuedOrders,
    // derived
    visible,
    sentItems,
    draftEntries,
    draftTotal,
    sentTotal,
    grandTotal,
    draftQty,
    // actions
    draftAdd,
    draftChange,
    draftSet,
    handleSend,
    sendSingleItem,
    voidItem,
    createOrderIfNeeded,
    updateGuestInDb,
  }
}

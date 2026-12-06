'use client'
import { AlertCircle, WifiOff, RefreshCw, Loader2 } from 'lucide-react'
import dynamic from 'next/dynamic'
import { useParams, useSearchParams, useRouter } from 'next/navigation'
import { useState, useEffect, useRef, useMemo, useCallback, Suspense } from 'react'
import { mutate as swrMutate } from 'swr'
import { useCheckoutData } from '@/hooks/useCheckoutData'
import { SWR_KEY as DASH_KEY } from '@/hooks/useDashboardTables'
import { useDefaultCurrency } from '@/hooks/useDefaultCurrency'
import { useLanguage } from '@/lib/i18n/LanguageContext'
import { itemName } from '@/lib/i18n/itemName'
import { orderItemAction } from '@/lib/orderActions'
import { usePermissions } from '@/lib/permissions/PermissionsContext'
import { cn } from '@/lib/utils'
import { BottomBar } from './components/BottomBar'
import { GuestEditModal } from './components/GuestEditModal'
import { ItemModal } from './components/ItemModal'
import { MenuPanel } from './components/MenuPanel'
import { OrderedItemModal } from './components/OrderedItemModal'
import { OrderHeader } from './components/OrderHeader'
import { OrderPanel } from './components/OrderPanel'
import { useOrderState } from './useOrderState'

const importPaymentScreen = () => import('@/components/restaurant/payment-screen')
const PaymentScreen = dynamic(importPaymentScreen, { ssr: false })

function OrderPage() {
  const { table } = useParams<{ table: string }>()
  const searchParams = useSearchParams()
  const router = useRouter()
  const { formatPrice } = useDefaultCurrency()
  const { can, isOwner } = usePermissions()
  const { t: tr, lang } = useLanguage()
  const p = (key: string) => isOwner || can(key)

  // ── URL-derived context ───────────────────────────────────────
  const isTakeout = searchParams.get('source') === 'takeout'
  const takeoutName = searchParams.get('name') ?? null
  const takeoutPhone = searchParams.get('phone') ?? null
  const guestCountParam = parseInt(searchParams.get('guests') ?? '0')
  const showPayment = searchParams.get('screen') === 'payment'

  // ── Guest count (URL-synced, written back to DB via hook) ─────
  const [guestCount, setGuestCount] = useState(guestCountParam)
  const [showGuestEdit, setShowGuestEdit] = useState(false)
  const [guestDraft, setGuestDraft] = useState(guestCountParam)

  // ── Mobile layout ─────────────────────────────────────────────
  const [mobilePanel, setMobilePanel] = useState<'menu' | 'order'>('menu')

  // ── Master hook ───────────────────────────────────────────────
  const order = useOrderState(table, guestCount)

  // Sent lines store the main item name; show the menu item's name in the
  // current language when it still matches.
  const menuByName = useMemo(() => new Map(order.menuItems.map(m => [m.name, m])), [order.menuItems])
  const sentName = useCallback(
    (i: { item_name: string }) => {
      const m = menuByName.get(i.item_name)
      return m ? itemName(m, lang) : i.item_name
    },
    [menuByName, lang],
  )

  // When the URL carries no ?guests= param (e.g. the table was opened from a
  // dashboard tile), hydrate the count from the guests saved on the order.
  useEffect(() => {
    if (!guestCountParam && order.dbGuests && order.dbGuests > 0) {
      setGuestCount(order.dbGuests)
      setGuestDraft(order.dbGuests)
    }
  }, [order.dbGuests, guestCountParam])

  // ── Prewarm the payment path so tapping "Pay" is instant ──────
  // Reference data (methods/discounts/surcharges/invoice #) into SWR cache…
  useCheckoutData(order.restaurantId)
  // …and the code-split PaymentScreen chunk itself, once Pay is reachable.
  useEffect(() => {
    if (order.sentItems.length > 0) importPaymentScreen().catch(() => {})
  }, [order.sentItems.length])

  // ── Save guest count ─────────────────────────────────────────
  const saveGuestCount = async (count: number) => {
    setGuestCount(count)
    setShowGuestEdit(false)
    router.replace(`/dashboard/order/${table}?guests=${count}`, { scroll: false })
    await order.updateGuestInDb(count)
  }

  // ── Entrance animation ────────────────────────────────────────
  const [mounted, setMounted] = useState(false)
  useEffect(() => {
    const t = requestAnimationFrame(() => setMounted(true))
    return () => cancelAnimationFrame(t)
  }, [])

  // Tell the CFD to drop this table and go back to idle whenever the payment
  // screen stops being shown — closing it (X → history.back()), the browser
  // back/forward buttons, or navigating away entirely (Home, sidebar, a typed
  // URL) while it was open. onPaid already broadcasts its own idle event, so
  // this is a harmless no-op double-send in that case.
  const showPaymentRef = useRef(showPayment)
  useEffect(() => {
    const wasShowing = showPaymentRef.current
    showPaymentRef.current = showPayment
    if (wasShowing && !showPayment && order.restaurantId) {
      order.supabase
        .channel(`cfd-sync-${order.restaurantId}`)
        .send({ type: 'broadcast', event: 'table_change', payload: { table: 'idle' } })
        .catch(() => {})
    }
  }, [showPayment, order.restaurantId]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    return () => {
      if (showPaymentRef.current && order.restaurantId) {
        order.supabase
          .channel(`cfd-sync-${order.restaurantId}`)
          .send({ type: 'broadcast', event: 'table_change', payload: { table: 'idle' } })
          .catch(() => {})
      }
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Another device paid/closed/voided this order while this screen was still
  // open on it (e.g. one device on the order/food screen, another on Pay for
  // the same table). Ignore it on the device that's *itself* mid-payment —
  // its own PaymentScreen.onPaid already handles that navigation — this is
  // only for a plain ordering screen getting pulled out from under it.
  const kickedOut = order.orderClosedElsewhere && !showPayment
  useEffect(() => {
    if (!kickedOut) return
    const rid = order.restaurantId
    if (rid) swrMutate(DASH_KEY(rid))
    const t = setTimeout(() => router.replace('/dashboard'), 1200)
    return () => clearTimeout(t)
  }, [kickedOut]) // eslint-disable-line react-hooks/exhaustive-deps

  // First-ever load with nothing in any cache yet — brief full-screen hold.
  if (order.loading && order.menuLoading) return null

  if (kickedOut)
    return (
      <div className="flex items-center justify-center h-screen p-6" style={{ background: 'var(--app-bg, #022658)' }}>
        <div className="max-w-sm w-full p-5 rounded-2xl bg-amber-500/10 border border-amber-500/25 flex flex-col items-center gap-3 text-center">
          <AlertCircle className="w-8 h-8 text-amber-400" />
          <p className="text-sm text-amber-400 font-semibold">{tr.ord_paid_elsewhere}</p>
        </div>
      </div>
    )

  if (order.initError)
    return (
      <div className="flex items-center justify-center h-screen p-6" style={{ background: 'var(--app-bg, #022658)' }}>
        <div className="max-w-sm w-full p-5 rounded-2xl bg-rose-500/10 border border-rose-500/25 flex flex-col items-center gap-3 text-center">
          <AlertCircle className="w-8 h-8 text-rose-400" />
          <p className="text-sm text-rose-400 font-semibold">{tr.ord_failed_open}</p>
          <p className="text-xs text-white/40">{order.initError}</p>
          <button
            onClick={order.init}
            className="mt-1 px-4 py-2 rounded-xl bg-white/8 text-xs text-white/50 hover:bg-white/12 active:scale-95 transition-all"
          >
            {tr.retry}
          </button>
        </div>
      </div>
    )

  return (
    <div
      className="flex flex-col h-screen overflow-hidden transition-all duration-300"
      style={{
        background: 'var(--app-bg, #022658)',
        opacity: mounted ? 1 : 0,
        transform: mounted ? 'none' : 'translateY(6px)',
      }}
    >
      <OrderHeader
        table={table}
        isTakeout={isTakeout}
        takeoutName={takeoutName}
        takeoutPhone={takeoutPhone}
        guestCount={guestCount}
        grandTotal={order.grandTotal}
        formatPrice={formatPrice}
        canGuestEdit={p('dashboard.order.guest_edit')}
        onGuestEdit={() => {
          setGuestDraft(guestCount)
          setShowGuestEdit(true)
        }}
      />

      <div className="flex flex-1 overflow-hidden">
        <OrderPanel
          activeTab={order.activeTab}
          setActiveTab={order.setActiveTab}
          mobilePanel={mobilePanel}
          draft={order.draft}
          draftEntries={order.draftEntries}
          draftTotal={order.draftTotal}
          kitchenNotes={order.kitchenNotes}
          sentItems={order.sentItems}
          sentTotal={order.sentTotal}
          loading={order.loading}
          formatPrice={formatPrice}
          onQty={(id, d) => order.draftChange(id, d)}
          onRemove={(id, qty) => order.draftChange(id, -qty)}
          onEdit={id => order.setEditingId(id)}
          onAction={item => order.setActionItem(item)}
          nameOf={sentName}
        />

        <MenuPanel
          mobilePanel={mobilePanel}
          categories={order.categories}
          activeCategory={order.activeCategory}
          onCategory={order.setActiveCategory}
          visible={order.visible}
          draftQty={order.draftQty}
          loading={order.menuLoading}
          onItemTap={order.draftAdd}
          formatPrice={formatPrice}
        />
      </div>

      {/* Offline / queue status banner */}
      {(!order.isOnline || order.queueCount > 0) && (
        <div
          className={cn(
            'shrink-0 px-4 py-2 flex items-center gap-2 text-xs border-t',
            order.queueCount > 0
              ? 'bg-amber-500/8 border-amber-500/15 text-amber-400'
              : 'bg-rose-500/8 border-rose-500/15 text-rose-400',
          )}
        >
          <WifiOff className="w-3.5 h-3.5 shrink-0" />
          {order.queueCount > 0 ? (
            <span>
              {order.queueCount} {tr.ord_queued_suffix}
            </span>
          ) : (
            <span>{tr.ord_offline_msg}</span>
          )}
          {order.isOnline && order.queueCount > 0 && (
            <button
              onClick={order.syncQueuedOrders}
              disabled={order.syncing}
              className="ml-auto flex items-center gap-1 font-semibold hover:text-amber-300 disabled:opacity-50"
            >
              {order.syncing ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />}
              {order.syncing ? tr.ord_syncing : tr.ord_sync_now}
            </button>
          )}
        </div>
      )}

      <BottomBar
        table={table}
        isTakeout={isTakeout}
        guestCount={guestCount}
        grandTotal={order.grandTotal}
        sentTotal={order.sentTotal}
        draftSize={order.draft.size}
        sentCount={order.sentItems.length}
        sending={order.sending}
        sendError={order.sendError}
        mobilePanel={mobilePanel}
        setMobilePanel={setMobilePanel}
        restaurantId={order.restaurantId}
        supabase={order.supabase}
        formatPrice={formatPrice}
        canPay={p('dashboard.pay')}
        canSend={p('dashboard.order.send_kitchen')}
        isOnline={order.isOnline}
        onSend={order.handleSend}
        onPay={() => {
          const url = new URL(window.location.href)
          url.searchParams.set('screen', 'payment')
          router.push(url.pathname + url.search)
        }}
      />

      {/* ── Modals ── */}

      {showGuestEdit && (
        <GuestEditModal
          table={table}
          guestCount={guestCount}
          guestDraft={guestDraft}
          onKey={k => {
            if (k === '⌫') {
              setGuestDraft(v => Math.floor(v / 10))
              return
            }
            const next = guestDraft * 10 + parseInt(k)
            if (next > 99) return
            setGuestDraft(next)
          }}
          onConfirm={() => saveGuestCount(guestDraft)}
          onClose={() => setShowGuestEdit(false)}
        />
      )}

      {order.actionItem && (
        <OrderedItemModal
          item={order.actionItem}
          name={sentName(order.actionItem)}
          restaurantId={order.restaurantId!}
          currentTable={table}
          supabase={order.supabase}
          formatPrice={formatPrice}
          onVoid={async reason => {
            const err = await order.voidItem(order.actionItem!.id, reason)
            if (!err) order.setActionItem(null)
            return err
          }}
          onPriceChange={async newPrice => {
            const itemId = order.actionItem!.id
            const res = await orderItemAction(order.restaurantId, { action: 'price', itemId, price: newPrice })
            if (!res.ok) return res.error
            order.setDbItems(prev => prev.map(i => (i.id === itemId ? { ...i, item_price: newPrice } : i)))
            order.setActionItem(null)
            return null
          }}
          onDiscount={async discountedPrice => {
            const itemId = order.actionItem!.id
            const res = await orderItemAction(order.restaurantId, {
              action: 'discount',
              itemId,
              price: discountedPrice,
            })
            if (!res.ok) return res.error
            order.setDbItems(prev => prev.map(i => (i.id === itemId ? { ...i, item_price: discountedPrice } : i)))
            order.setActionItem(null)
            return null
          }}
          onTransferred={() => {
            order.setDbItems(prev => prev.filter(i => i.id !== order.actionItem!.id))
            order.setActionItem(null)
          }}
          onClose={() => order.setActionItem(null)}
        />
      )}

      {order.editingId &&
        (() => {
          const item = order.menuItems.find(m => m.id === order.editingId)
          const entry = order.draft.get(order.editingId!)
          if (!item || !entry) return null
          const capturedId = order.editingId
          return (
            <ItemModal
              item={item}
              entry={entry}
              kitchenNotes={order.kitchenNotes}
              supabase={order.supabase}
              formatPrice={formatPrice}
              sending={order.sending}
              onConfirm={e => {
                order.draftSet(capturedId, e)
                order.setEditingId(null)
              }}
              onConfirmAndSend={async e => {
                const ok = await order.sendSingleItem(item, e)
                if (ok) order.setEditingId(null)
              }}
              onClose={() => order.setEditingId(null)}
            />
          )
        })()}

      {showPayment && order.orderId && order.restaurantId && (
        <PaymentScreen
          orderId={order.orderId}
          restaurantId={order.restaurantId}
          orderNum={order.orderNum}
          tableNum={isTakeout ? tr.ord_takeout : table}
          cfdTableKey={isTakeout ? 'takeout' : table}
          guests={guestCount}
          items={order.sentItems.map(i => ({ name: i.item_name, price: i.item_price, qty: i.qty }))}
          total={order.grandTotal}
          onClose={() => window.history.back()}
          onPaid={() => {
            const rid = order.restaurantId
            if (rid) {
              order.supabase
                .channel(`cfd-sync-${rid}`)
                .send({ type: 'broadcast', event: 'table_change', payload: { table: 'idle' } })
                .catch(() => {})
              // force the dashboard to re-pull fresh table status on arrival
              swrMutate(DASH_KEY(rid))
            }
            router.replace('/dashboard')
          }}
        />
      )}
    </div>
  )
}

export default function OrderPageWrapper() {
  return (
    <Suspense>
      <OrderPage />
    </Suspense>
  )
}

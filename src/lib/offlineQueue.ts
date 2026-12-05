import { sendToKitchenAtomic } from '@/lib/orderSend'
import type { SupabaseClient } from '@supabase/supabase-js'

export interface QueuedItem {
  menu_item_id: string
  item_name: string
  item_price: number
  qty: number
  note: string | null
  station_id: string | null
  option_ids?: string[]
}

export interface QueuedOrder {
  local_id: string
  restaurant_id: string
  table_number: number
  table_label: string
  guests: number
  items: QueuedItem[]
  queued_at: string
  staff_id: string | null
  staff_name: string | null
}

const QUEUE_KEY = 'offline_order_queue'

export function getQueue(): QueuedOrder[] {
  try {
    const raw = localStorage.getItem(QUEUE_KEY)
    if (!raw) return []
    return JSON.parse(raw) as QueuedOrder[]
  } catch {
    return []
  }
}

export function enqueueOrder(order: Omit<QueuedOrder, 'local_id' | 'queued_at'>): QueuedOrder {
  const entry: QueuedOrder = {
    ...order,
    local_id: crypto.randomUUID(),
    queued_at: new Date().toISOString(),
  }
  const queue = getQueue()
  queue.push(entry)
  localStorage.setItem(QUEUE_KEY, JSON.stringify(queue))
  return entry
}

export function dequeueOrder(localId: string): void {
  const queue = getQueue().filter(o => o.local_id !== localId)
  localStorage.setItem(QUEUE_KEY, JSON.stringify(queue))
}

export function clearQueue(): void {
  localStorage.removeItem(QUEUE_KEY)
}

export function getQueueCount(): number {
  return getQueue().length
}

export async function syncAllQueued(supabase: SupabaseClient): Promise<{ synced: number; failed: number }> {
  const queue = getQueue()
  let synced = 0,
    failed = 0

  for (const bundle of queue) {
    try {
      // One atomic RPC — find/create order + number + items under a per-table
      // lock, so a replay can't double-open a table another device opened
      // while we were offline. Lines are priced on the server.
      const atomic = await sendToKitchenAtomic(supabase, {
        restaurantId: bundle.restaurant_id,
        tableNumber: bundle.table_number,
        guests: bundle.guests,
        items: bundle.items.map(i => ({
          menu_item_id: i.menu_item_id,
          item_name: i.item_name,
          item_price: i.item_price,
          qty: i.qty,
          note: i.note,
          station_id: i.station_id,
          option_ids: i.option_ids ?? [],
        })),
      })
      if (atomic) {
        dequeueOrder(bundle.local_id)
        synced++
      } else {
        failed++
      }
    } catch {
      failed++
    }
  }

  return { synced, failed }
}

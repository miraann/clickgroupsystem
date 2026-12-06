import type { createClient } from '@/lib/supabase/client'

type Client = ReturnType<typeof createClient>

/** Customer display sync channel of a restaurant (signed-in devices only). */
export function cfdChannel(supabase: Client, restaurantId: string) {
  return supabase.channel(`cfd-sync-${restaurantId}`, { config: { private: true } })
}

/** Tell the restaurant's customer displays about a change. Never throws. */
export function cfdSend(
  supabase: Client,
  restaurantId: string,
  event: 'table_change' | 'bill_update',
  payload: Record<string, unknown>,
) {
  return cfdChannel(supabase, restaurantId)
    .send({ type: 'broadcast', event, payload })
    .catch(() => {})
}

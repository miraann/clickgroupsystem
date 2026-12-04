import 'server-only'
import { NextResponse } from 'next/server'
import { IS_OFFLINE_EDITION } from '@/lib/edition'
import { serviceClient } from '@/lib/supabase/service'

// A restaurant can use the system while it is 'active' or 'trial';
// 'suspended' and 'expired' cannot (set from the seller panel). The offline
// edition is governed by its licence instead, so there every status passes.

export const RESTAURANT_SUSPENDED = 'restaurant_suspended'

export function isUsableStatus(status: string | null | undefined): boolean {
  if (IS_OFFLINE_EDITION) return true
  return status === 'active' || status === 'trial'
}

/** The 403 every route returns for a suspended / expired restaurant. */
export function suspendedResponse(): NextResponse {
  return NextResponse.json(
    {
      error: 'This restaurant account is suspended or has expired. Please contact support.',
      code: RESTAURANT_SUSPENDED,
    },
    { status: 403 },
  )
}

// Short per-instance cache so API routes don't read the row on every request.
const TTL_MS = 60_000
const cache = new Map<string, { ok: boolean; ts: number }>()

/** Whether the restaurant may use the system (cached for a minute). */
export async function restaurantIsUsable(restaurantId: string): Promise<boolean> {
  if (IS_OFFLINE_EDITION) return true
  const hit = cache.get(restaurantId)
  if (hit && Date.now() - hit.ts < TTL_MS) return hit.ok

  const { data, error } = await serviceClient()
    .from('restaurants')
    .select('status')
    .eq('id', restaurantId)
    .maybeSingle()
  // A failed read is not cached and not held against the restaurant; the
  // database itself also refuses tenant access for these statuses.
  if (error) return true

  const ok = !!data && isUsableStatus(data.status as string)
  cache.set(restaurantId, { ok, ts: Date.now() })
  return ok
}

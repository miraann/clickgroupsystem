import { NextRequest, NextResponse } from 'next/server'
import { rateLimit } from '@/lib/rate-limit'
import { requireRestaurant, serverError } from '@/lib/api-auth'
import { staffNameFor } from '@/lib/permissions/server'
import { serviceClient } from '@/lib/supabase/service'

export const runtime = 'nodejs'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// One bill print for an open order: counted here with the person from the session.
export async function POST(req: NextRequest) {
  if (!(await rateLimit(req, 'orders/print-count', 30))) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
  }
  try {
    const { restaurantId, orderId } = (await req.json()) as { restaurantId?: string; orderId?: string }
    const { session, error: authErr } = await requireRestaurant(restaurantId)
    if (authErr) return authErr
    if (typeof orderId !== 'string' || !UUID_RE.test(orderId)) {
      return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
    }
    const { data, error } = await serviceClient().rpc('pos_count_print', {
      p_restaurant_id: session.rid,
      p_order_id:      orderId,
      p_by:            await staffNameFor(session),
    })
    if (error) {
      if (error.code === '22023') return NextResponse.json({ error: 'Order not found' }, { status: 400 })
      return serverError(error)
    }
    const r = data as { print_count: number; print_log: { at: string; by: string }[] }
    return NextResponse.json({ printCount: r.print_count, printLog: r.print_log })
  } catch (e) {
    return serverError(e)
  }
}

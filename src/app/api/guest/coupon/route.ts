import { NextRequest, NextResponse } from 'next/server'
import { rateLimit, recordFailure, tooManyFailures } from '@/lib/rate-limit'
import { serviceClient } from '@/lib/supabase/service'

// Discount code check for the delivery checkout. The order itself checks the
// code again when it is placed; this only tells the customer up front.
const WRONG_LIMIT = 100
const WRONG_WINDOW_MS = 10 * 60_000

export async function POST(req: NextRequest) {
  if (!(await rateLimit(req, 'guest/coupon', 10, 60_000))) {
    return NextResponse.json({ ok: false, reason: 'busy' }, { status: 429 })
  }
  try {
    const { restaurant_id, code } = (await req.json()) as { restaurant_id?: string; code?: string }
    const trimmed = code?.trim() ?? ''
    if (!restaurant_id || !/^[0-9a-f-]{36}$/i.test(restaurant_id) || !trimmed || trimmed.length > 64) {
      return NextResponse.json({ ok: false, reason: 'invalid' }, { status: 400 })
    }

    // Wrong codes are also counted per restaurant, whatever IP they come from.
    const wrongKey = `guest/coupon:${restaurant_id}`
    if (await tooManyFailures(wrongKey, WRONG_LIMIT, WRONG_WINDOW_MS)) {
      return NextResponse.json({ ok: false, reason: 'busy' }, { status: 429 })
    }

    const { data, error } = await serviceClient().rpc('guest_check_discount_code', {
      p_restaurant_id: restaurant_id,
      p_code: trimmed,
    })
    if (error) return NextResponse.json({ ok: false, reason: 'error' }, { status: 500 })

    const result = data as { ok: boolean; reason?: string }
    if (!result.ok && result.reason === 'invalid') await recordFailure(wrongKey, WRONG_WINDOW_MS)
    return NextResponse.json(result)
  } catch {
    return NextResponse.json({ ok: false, reason: 'error' }, { status: 500 })
  }
}

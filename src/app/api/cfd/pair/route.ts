import { NextRequest, NextResponse } from 'next/server'
import { LOGIN_ERROR } from '@/lib/loginErrors'
import { startPosSession } from '@/lib/posSession.server'
import { rateLimit, tooManyFailures, recordFailure } from '@/lib/rate-limit'
import { checkRestaurantPassword } from '@/lib/restaurant-password'

// Pairs a Customer Facing Display with a restaurant. Unlike the dashboard
// login there is no PIN step and no __pos_restaurant cookie — the display gets
// only a Supabase session, which is what lets it read its own restaurant's
// active order + items (and receive their realtime changes) under tenant RLS
// now that orders / order_items are no longer anon-readable.
export async function POST(req: NextRequest) {
  if (!(await rateLimit(req, 'cfd/pair', 10, 60_000))) {
    return NextResponse.json(
      { error: 'Too many requests. Try again later.', code: LOGIN_ERROR.rateLimited },
      { status: 429 },
    )
  }

  try {
    const { email, password } = (await req.json()) as { email?: string; password?: string }
    if (!email?.trim() || !password?.trim()) {
      return NextResponse.json(
        { error: 'Email and password are required.', code: LOGIN_ERROR.missingFields },
        { status: 400 },
      )
    }

    // Failed passwords are counted per account, whatever IP they come from —
    // the same counter as /api/restaurant/login, so both add up together.
    const failKey = `restaurant/login:${email.trim().toLowerCase()}`
    if (await tooManyFailures(failKey, 10, 10 * 60_000)) {
      return NextResponse.json(
        { error: 'Too many attempts. Try again later.', code: LOGIN_ERROR.rateLimited },
        { status: 429 },
      )
    }

    const check = await checkRestaurantPassword(email, password.trim())
    if (!check.ok) {
      if (check.status === 401) await recordFailure(failKey, 10 * 60_000)
      return NextResponse.json({ error: check.error, code: check.code }, { status: check.status })
    }
    const { restaurant } = check

    const res = NextResponse.json({
      ok: true,
      restaurant: { name: restaurant.name, menu_slug: restaurant.menu_slug },
    })
    if (!(await startPosSession(req, res, { restaurantId: restaurant.id, kind: 'display' }))) {
      return NextResponse.json(
        { error: 'This restaurant is not fully set up yet. Contact support.', code: LOGIN_ERROR.notSetUp },
        { status: 503 },
      )
    }
    return res
  } catch {
    return NextResponse.json({ error: 'Internal error.', code: LOGIN_ERROR.serverError }, { status: 500 })
  }
}

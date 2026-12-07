import { NextRequest, NextResponse } from 'next/server'
import { devicePassFor, setDevicePass } from '@/lib/devicePass'
import { IS_OFFLINE_EDITION, SECURE_COOKIES } from '@/lib/edition'
import { LOGIN_ERROR } from '@/lib/loginErrors'
import { rateLimit, tooManyFailures, recordFailure } from '@/lib/rate-limit'
import { checkRestaurantPassword } from '@/lib/restaurant-password'
import { createPendingToken, RESTAURANT_PENDING_COOKIE } from '@/lib/session'

export async function POST(req: NextRequest) {
  if (!(await rateLimit(req, 'restaurant/login', 10, 60_000))) {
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

    // Failed passwords are also counted per account, whatever IP they come from.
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

    // Always require PIN step — issue a 5-min pending token and redirect to PIN page
    const pendingToken = await createPendingToken(restaurant.id)
    const res = NextResponse.json({
      requirePin: true,
      hasPin: check.hasOwnerPin,
      restaurant: { name: restaurant.name, menu_slug: restaurant.menu_slug },
    })
    res.cookies.set(RESTAURANT_PENDING_COOKIE, pendingToken, {
      httpOnly: true,
      secure: SECURE_COOKIES,
      sameSite: 'lax',
      path: '/',
      maxAge: 5 * 60,
    })
    // Signing in with the restaurant password also makes this browser one of
    // the restaurant's devices (staff can then use the PIN pad here).
    if (!IS_OFFLINE_EDITION) {
      const existing = await devicePassFor(req, restaurant.id)
      await setDevicePass(res, restaurant.id, existing?.did)
    }
    return res
  } catch {
    return NextResponse.json({ error: 'Internal error.', code: LOGIN_ERROR.serverError }, { status: 500 })
  }
}

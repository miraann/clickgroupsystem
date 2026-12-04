import { NextRequest, NextResponse } from 'next/server'
import { IS_OFFLINE_EDITION, SECURE_COOKIES } from '@/lib/edition'
import { devicePassFor, setDevicePass } from '@/lib/devicePass'
import { createClient } from '@supabase/supabase-js'
import { rateLimit, tooManyFailures, recordFailure } from '@/lib/rate-limit'
import {
  verifyPendingToken, RESTAURANT_PENDING_COOKIE,
  createRestaurantToken, RESTAURANT_COOKIE,
} from '@/lib/session'
import { verifySecret } from '@/lib/crypto'
import { attachRestaurantSupabaseSession } from '@/lib/supabase/session-bridge'
import { isUsableStatus, suspendedResponse } from '@/lib/restaurantStatus'

function serviceClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } },
  )
}

export async function POST(req: NextRequest) {
  if (!(await rateLimit(req, 'restaurant/verify-pin', 5, 60_000))) {
    return NextResponse.json({ error: 'Too many attempts. Try again later.' }, { status: 429 })
  }

  try {
    const pendingCookie = req.cookies.get(RESTAURANT_PENDING_COOKIE)?.value
    if (!pendingCookie) {
      return NextResponse.json({ error: 'Session expired. Please log in again.' }, { status: 401 })
    }

    const rid = await verifyPendingToken(pendingCookie)
    if (!rid) {
      return NextResponse.json({ error: 'Session expired. Please log in again.' }, { status: 401 })
    }

    // Wrong owner PINs are counted per restaurant, whatever IP they come from.
    const failKey = `verify-pin:${rid}`
    if (await tooManyFailures(failKey, 10, 10 * 60_000)) {
      return NextResponse.json({ error: 'Too many attempts. Try again later.' }, { status: 429 })
    }

    const { pin } = await req.json() as { pin?: string }
    if (!pin || !/^\d{4,8}$/.test(pin)) {
      return NextResponse.json({ error: 'Invalid PIN.' }, { status: 400 })
    }

    const supabase = serviceClient()
    const [{ data: restaurant }, { data: secretRow }] = await Promise.all([
      supabase.from('restaurants').select('id, name, menu_slug, status').eq('id', rid).maybeSingle(),
      supabase.from('restaurant_secrets').select('owner_pin_hash').eq('restaurant_id', rid).maybeSingle(),
    ])

    if (!restaurant) {
      return NextResponse.json({ error: 'Restaurant not found.' }, { status: 404 })
    }
    if (!isUsableStatus(restaurant.status as string)) return suspendedResponse()

    // The owner PIN lives only in restaurant_secrets (service-role only). The
    // old settings.owner_pin fallback is gone: restaurants.settings is
    // tenant-writable, so honouring it would let any staff set the owner PIN.
    const pinHash = secretRow?.owner_pin_hash as string | undefined
    if (!pinHash) {
      return NextResponse.json({ error: 'No PIN configured. Ask your seller administrator to set an owner PIN.' }, { status: 403 })
    }

    if (!(await verifySecret(pin, pinHash))) {
      await recordFailure(failKey, 10 * 60_000)
      return NextResponse.json({ error: 'Incorrect PIN.' }, { status: 401 })
    }

    const token = await createRestaurantToken(restaurant.id, 'owner')

    const res = NextResponse.json({
      ok: true,
      restaurant: {
        id:        restaurant.id,
        name:      restaurant.name,
        menu_slug: restaurant.menu_slug,
      },
    })

    res.cookies.set(RESTAURANT_COOKIE, token, {
      httpOnly: true,
      secure:   SECURE_COOKIES,
      sameSite: 'lax',
      path:     '/',
      maxAge:   8 * 3600,
    })

    // Clear the pending cookie
    res.cookies.set(RESTAURANT_PENDING_COOKIE, '', {
      httpOnly: true,
      secure:   SECURE_COOKIES,
      sameSite: 'lax',
      path:     '/',
      maxAge:   0,
    })

    // Mint a real Supabase session so RLS (auth.uid()) applies in the browser.
    const bridge = await attachRestaurantSupabaseSession(req, res, restaurant.id)
    if (bridge !== 'ok') console.warn('[verify-pin] supabase session not attached:', bridge)

    if (!IS_OFFLINE_EDITION) {
      const existing = await devicePassFor(req, restaurant.id)
      await setDevicePass(res, restaurant.id, existing?.did)
    }
    return res
  } catch {
    return NextResponse.json({ error: 'Internal error.' }, { status: 500 })
  }
}

import { NextRequest, NextResponse } from 'next/server'
import { SECURE_COOKIES } from '@/lib/edition'
import { createClient } from '@supabase/supabase-js'
import { rateLimit, tooManyFailures, recordFailure } from '@/lib/rate-limit'
import {
  createRestaurantToken, RESTAURANT_COOKIE,
  verifyPendingToken, RESTAURANT_PENDING_COOKIE,
} from '@/lib/session'
import { verifySecret } from '@/lib/crypto'
import { attachRestaurantSupabaseSession } from '@/lib/supabase/session-bridge'
import { staffIdsWithPin } from '@/lib/staffPin'
import { isUsableStatus, suspendedResponse } from '@/lib/restaurantStatus'

function serviceClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } },
  )
}

const COOKIE_OPTS = {
  httpOnly: true,
  secure:   SECURE_COOKIES,
  sameSite: 'lax' as const,
  path:     '/',
}

// Build the success response: signed __pos_restaurant cookie + a real Supabase
// session (so RLS auth.uid() works in the browser), optionally clearing the
// pending cookie.
async function grantSession(
  req: NextRequest,
  restaurantId: string,
  role: 'owner' | 'staff',
  body: Record<string, unknown>,
  clearPending: boolean,
  staff?: { sid: string; rlid: string | null },
): Promise<NextResponse> {
  const token = await createRestaurantToken(restaurantId, role, {
    sid:  staff?.sid,
    rlid: staff?.rlid ?? undefined,
  })
  const res = NextResponse.json(body)
  res.cookies.set(RESTAURANT_COOKIE, token, { ...COOKIE_OPTS, maxAge: 8 * 3600 })
  if (clearPending) res.cookies.set(RESTAURANT_PENDING_COOKIE, '', { ...COOKIE_OPTS, maxAge: 0 })

  const bridge = await attachRestaurantSupabaseSession(req, res, restaurantId)
  if (bridge !== 'ok') console.warn('[pos/login] supabase session not attached:', bridge)
  return res
}

const PIN_FAIL_LIMIT     = 30
const PIN_FAIL_WINDOW_MS = 10 * 60_000

export async function POST(req: NextRequest) {
  if (!(await rateLimit(req, 'pos/login', 10, 60_000))) {
    return NextResponse.json({ error: 'Too many requests. Try again later.' }, { status: 429 })
  }

  try {
    const { slug, pin } = await req.json() as { slug?: string; pin?: string }

    if (!slug?.trim() || !pin?.trim()) {
      return NextResponse.json({ error: 'Missing slug or PIN.' }, { status: 400 })
    }
    const enteredPin = pin.trim()

    const supabase = serviceClient()

    const { data: restaurant } = await supabase
      .from('restaurants')
      .select('id, name, menu_slug, status')
      .eq('menu_slug', slug.trim())
      .maybeSingle()

    if (!restaurant) {
      return NextResponse.json({ error: 'Restaurant not found.' }, { status: 404 })
    }
    if (!isUsableStatus(restaurant.status as string)) return suspendedResponse()

    // Wrong PINs are also counted per restaurant, whatever IP they come from —
    // the per-IP limit above alone lets a guesser rotating IPs walk a 4-digit
    // PIN space.
    const failKey = `pos/login:${restaurant.id}`
    if (await tooManyFailures(failKey, PIN_FAIL_LIMIT, PIN_FAIL_WINDOW_MS)) {
      return NextResponse.json({ error: 'Too many wrong PINs. Try again in a few minutes.' }, { status: 429 })
    }
    const wrongPin = async () => {
      await recordFailure(failKey, PIN_FAIL_WINDOW_MS)
      return NextResponse.json({ error: 'Incorrect PIN.' }, { status: 401 })
    }

    const { data: secretRow } = await supabase
      .from('restaurant_secrets')
      .select('owner_pin_hash')
      .eq('restaurant_id', restaurant.id)
      .maybeSingle()

    // Owner PIN only from restaurant_secrets — see verify-pin for why the
    // settings.owner_pin fallback was removed.
    const pinHash = secretRow?.owner_pin_hash as string | undefined
    const ownerPinConfigured = !!pinHash
    const checkOwnerPin = async (candidate: string) => !!pinHash && verifySecret(candidate, pinHash)

    const ownerBody = {
      ok: true,
      isOwner: true,
      restaurant: { id: restaurant.id, name: restaurant.name, menu_slug: restaurant.menu_slug },
    }

    // ── Owner PIN path (pending cookie present) ─────────────────────
    const pendingCookie = req.cookies.get(RESTAURANT_PENDING_COOKIE)?.value
    if (pendingCookie) {
      const rid = await verifyPendingToken(pendingCookie)
      if (rid === restaurant.id) {
        if (!ownerPinConfigured) {
          return NextResponse.json({ error: 'No owner PIN configured. Ask your administrator.' }, { status: 403 })
        }
        if (!(await checkOwnerPin(enteredPin))) return wrongPin()
        return grantSession(req, restaurant.id, 'owner', ownerBody, true)
      }
    }

    // ── Staff PIN path ─────────────────────────────────────────────
    // PINs are hashed; matched in Postgres (see staffIdsWithPin). Then pull the
    // role (name + permissions) in the same round-trip as the staff row.
    // Two active staff sharing a PIN → neither logs in (maybeSingle errors).
    const staffIds = await staffIdsWithPin(supabase, restaurant.id, enteredPin)
    const { data: staffRow } = staffIds.length === 0 ? { data: null } : await supabase
      .from('staff')
      .select('id, name, role, color, role_id, restaurant_roles(name, permissions)')
      .eq('restaurant_id', restaurant.id)
      .in('id', staffIds)
      .eq('status', 'active')
      .maybeSingle()

    if (!staffRow) {
      // Fallback: owner PIN directly (no pending cookie required on re-login)
      if (ownerPinConfigured && await checkOwnerPin(enteredPin)) {
        return grantSession(req, restaurant.id, 'owner', ownerBody, false)
      }
      return wrongPin()
    }

    const roleRaw = (staffRow as { restaurant_roles?: unknown }).restaurant_roles
    const role = roleRaw
      ? ((Array.isArray(roleRaw) ? roleRaw[0] : roleRaw) as { name: string; permissions: Record<string, boolean> })
      : null
    const rolePermissions: Record<string, boolean> = role?.permissions ?? {}
    const roleName: string | null = role?.name ?? null

    return grantSession(req, restaurant.id, 'staff', {
      ok: true,
      restaurant: { id: restaurant.id, name: restaurant.name, menu_slug: restaurant.menu_slug },
      staff: {
        id:          staffRow.id,
        name:        staffRow.name,
        role:        staffRow.role,
        color:       staffRow.color,
        role_id:     staffRow.role_id,
        permissions: rolePermissions,
        roleName,
      },
    }, false, { sid: staffRow.id as string, rlid: (staffRow.role_id as string | null) ?? null })
  } catch {
    return NextResponse.json({ error: 'Internal error.' }, { status: 500 })
  }
}

import { NextRequest, NextResponse } from 'next/server'
import { verifySecret } from '@/lib/crypto'
import { devicePassFor, hasLoginSessionFor, setDevicePass } from '@/lib/devicePass'
import { IS_OFFLINE_EDITION, SECURE_COOKIES } from '@/lib/edition'
import { LOGIN_ERROR } from '@/lib/loginErrors'
import { startPosSession } from '@/lib/posSession.server'
import { rateLimit, tooManyFailures, recordFailure } from '@/lib/rate-limit'
import { isUsableStatus, suspendedResponse } from '@/lib/restaurantStatus'
import { verifyPendingToken, RESTAURANT_PENDING_COOKIE } from '@/lib/session'
import { staffIdsWithPin } from '@/lib/staffPin'
import { serviceClient } from '@/lib/supabase/service'

const COOKIE_OPTS = {
  httpOnly: true,
  secure: SECURE_COOKIES,
  sameSite: 'lax' as const,
  path: '/',
}

// Build the success response: a recorded sign-in session (Supabase session so
// RLS auth.uid() works in the browser + signed __pos_restaurant cookie),
// optionally clearing the pending cookie.
async function grantSession(
  req: NextRequest,
  restaurantId: string,
  role: 'owner' | 'staff',
  body: Record<string, unknown>,
  clearPending: boolean,
  staff?: { sid: string; rlid: string | null },
  deviceId?: string,
): Promise<NextResponse> {
  const res = NextResponse.json(body)
  const started = await startPosSession(req, res, { restaurantId, kind: role, staff, deviceId })
  if (!started) {
    return NextResponse.json(
      { error: 'Sign-in is not available right now. Please try again.', code: LOGIN_ERROR.unavailable },
      { status: 503 },
    )
  }
  if (clearPending) res.cookies.set(RESTAURANT_PENDING_COOKIE, '', { ...COOKIE_OPTS, maxAge: 0 })
  if (!IS_OFFLINE_EDITION) await setDevicePass(res, restaurantId, deviceId)
  return res
}

const PIN_FAIL_LIMIT = 30
const DEVICE_PIN_FAIL_LIMIT = 10
const PIN_FAIL_WINDOW_MS = 10 * 60_000

export async function POST(req: NextRequest) {
  if (!(await rateLimit(req, 'pos/login', 10, 60_000))) {
    return NextResponse.json(
      { error: 'Too many requests. Try again later.', code: LOGIN_ERROR.rateLimited },
      { status: 429 },
    )
  }

  try {
    const { slug, pin } = (await req.json()) as { slug?: string; pin?: string }

    if (!slug?.trim() || !pin?.trim()) {
      return NextResponse.json({ error: 'Missing slug or PIN.', code: LOGIN_ERROR.missingFields }, { status: 400 })
    }
    const enteredPin = pin.trim()

    const supabase = serviceClient()

    const { data: restaurant } = await supabase
      .from('restaurants')
      .select('id, name, menu_slug, status')
      .eq('menu_slug', slug.trim())
      .maybeSingle()

    if (!restaurant) {
      return NextResponse.json(
        { error: 'Restaurant not found.', code: LOGIN_ERROR.restaurantNotFound },
        { status: 404 },
      )
    }
    if (!isUsableStatus(restaurant.status as string)) return suspendedResponse()

    // PINs are only taken on the restaurant's own devices: a browser holding
    // its device pass, or one that has just signed in with email + password.
    const pendingCookie = req.cookies.get(RESTAURANT_PENDING_COOKIE)?.value
    const freshPassword = !!pendingCookie && (await verifyPendingToken(pendingCookie)) === restaurant.id
    const device = await devicePassFor(req, restaurant.id)
    const knownDevice = !!device || freshPassword || (await hasLoginSessionFor(req, restaurant.id))
    if (!IS_OFFLINE_EDITION && !knownDevice) {
      return NextResponse.json(
        { error: 'This device is not set up for this restaurant yet.', code: 'device_not_set_up' },
        { status: 403 },
      )
    }

    // Wrong PINs are counted per restaurant (whatever IP they come from) and
    // per device, so one device can't use up every other device's attempts.
    const failKey = `pos/login:${restaurant.id}`
    const deviceFailKey = `pos/login:${restaurant.id}:${device?.did ?? 'password'}`
    if (
      (await tooManyFailures(failKey, PIN_FAIL_LIMIT, PIN_FAIL_WINDOW_MS)) ||
      (await tooManyFailures(deviceFailKey, DEVICE_PIN_FAIL_LIMIT, PIN_FAIL_WINDOW_MS))
    ) {
      return NextResponse.json(
        { error: 'Too many wrong PINs. Try again in a few minutes.', code: LOGIN_ERROR.rateLimited },
        { status: 429 },
      )
    }
    const wrongPin = async () => {
      await recordFailure(failKey, PIN_FAIL_WINDOW_MS)
      await recordFailure(deviceFailKey, PIN_FAIL_WINDOW_MS)
      return NextResponse.json({ error: 'Incorrect PIN.', code: LOGIN_ERROR.wrongPin }, { status: 401 })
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

    // ── Owner PIN path (just signed in with email + password) ───────
    if (freshPassword) {
      if (!ownerPinConfigured) {
        return NextResponse.json(
          { error: 'No owner PIN configured. Ask your administrator.', code: LOGIN_ERROR.noOwnerPin },
          { status: 403 },
        )
      }
      if (!(await checkOwnerPin(enteredPin))) return wrongPin()
      return grantSession(req, restaurant.id, 'owner', ownerBody, true, undefined, device?.did)
    }

    // ── Staff PIN path ─────────────────────────────────────────────
    // PINs are hashed; matched in Postgres (see staffIdsWithPin). Then pull the
    // role (name + permissions) in the same round-trip as the staff row.
    // Two active staff sharing a PIN → neither logs in (maybeSingle errors).
    const staffIds = await staffIdsWithPin(supabase, restaurant.id, enteredPin)
    const { data: staffRow } =
      staffIds.length === 0
        ? { data: null }
        : await supabase
            .from('staff')
            .select('id, name, role, color, role_id, restaurant_roles(name, permissions)')
            .eq('restaurant_id', restaurant.id)
            .in('id', staffIds)
            .eq('status', 'active')
            .maybeSingle()

    if (!staffRow) {
      // Fallback: owner PIN directly (no pending cookie required on re-login)
      if (ownerPinConfigured && (await checkOwnerPin(enteredPin))) {
        return grantSession(req, restaurant.id, 'owner', ownerBody, false, undefined, device?.did)
      }
      return wrongPin()
    }

    const roleRaw = (staffRow as { restaurant_roles?: unknown }).restaurant_roles
    const role = roleRaw
      ? ((Array.isArray(roleRaw) ? roleRaw[0] : roleRaw) as { name: string; permissions: Record<string, boolean> })
      : null
    const rolePermissions: Record<string, boolean> = role?.permissions ?? {}
    const roleName: string | null = role?.name ?? null

    return grantSession(
      req,
      restaurant.id,
      'staff',
      {
        ok: true,
        restaurant: { id: restaurant.id, name: restaurant.name, menu_slug: restaurant.menu_slug },
        staff: {
          id: staffRow.id,
          name: staffRow.name,
          role: staffRow.role,
          color: staffRow.color,
          role_id: staffRow.role_id,
          permissions: rolePermissions,
          roleName,
        },
      },
      false,
      { sid: staffRow.id as string, rlid: (staffRow.role_id as string | null) ?? null },
      device?.did,
    )
  } catch {
    return NextResponse.json({ error: 'Internal error.', code: LOGIN_ERROR.serverError }, { status: 500 })
  }
}

import 'server-only'
import { SECURE_COOKIES } from '@/lib/edition'
import { posSessionState } from '@/lib/posSession.server'
import {
  createDeviceToken,
  DEVICE_COOKIE,
  DEVICE_TTL_SECONDS,
  RESTAURANT_COOKIE,
  verifyDeviceToken,
  verifyRestaurantToken,
} from '@/lib/session'
import type { NextRequest, NextResponse } from 'next/server'

// A device pass marks a browser as one of the restaurant's own devices: it is
// set when someone signs in there with the restaurant email + password, or
// scans the owner's setup QR, and is renewed on every PIN login.

/** Give this browser its device pass for the restaurant (or renew it). */
export async function setDevicePass(res: NextResponse, restaurantId: string, deviceId?: string): Promise<void> {
  res.cookies.set(DEVICE_COOKIE, await createDeviceToken(restaurantId, deviceId), {
    httpOnly: true,
    secure: SECURE_COOKIES,
    sameSite: 'lax',
    path: '/',
    maxAge: DEVICE_TTL_SECONDS,
  })
}

/**
 * Whether the browser still holds a valid login session for `restaurantId`
 * (signed in there within the last hours): such a browser is one of the
 * restaurant's devices too, so it may be given its pass.
 */
export async function hasLoginSessionFor(req: NextRequest, restaurantId: string): Promise<boolean> {
  const token = req.cookies.get(RESTAURANT_COOKIE)?.value
  const session = token ? await verifyRestaurantToken(token) : null
  if (session?.rid !== restaurantId) return false
  return (await posSessionState(session)) === 'alive'
}

/** The browser's device pass, if it belongs to `restaurantId`. */
export async function devicePassFor(req: NextRequest, restaurantId: string): Promise<{ did: string } | null> {
  const token = req.cookies.get(DEVICE_COOKIE)?.value
  const pass = token ? await verifyDeviceToken(token) : null
  return pass && pass.rid === restaurantId ? { did: pass.did } : null
}

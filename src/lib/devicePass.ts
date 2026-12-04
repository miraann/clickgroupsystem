import 'server-only'
import type { NextRequest, NextResponse } from 'next/server'
import { SECURE_COOKIES } from '@/lib/edition'
import { createDeviceToken, DEVICE_COOKIE, DEVICE_TTL_SECONDS, verifyDeviceToken } from '@/lib/session'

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

/** The browser's device pass, if it belongs to `restaurantId`. */
export async function devicePassFor(req: NextRequest, restaurantId: string): Promise<{ did: string } | null> {
  const token = req.cookies.get(DEVICE_COOKIE)?.value
  const pass = token ? await verifyDeviceToken(token) : null
  return pass && pass.rid === restaurantId ? { did: pass.did } : null
}

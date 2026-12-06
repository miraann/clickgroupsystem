// Signed-in sessions of the restaurant's devices (table pos_sessions).
//
// startPosSession signs the browser in to Supabase, records the session and
// sets the signed __pos_restaurant cookie that carries its id. API routes
// check that the session is still signed in (posSessionState); signing a
// person or device out ends both the record and the Supabase session.

import 'server-only'
import { SECURE_COOKIES } from '@/lib/edition'
import { createRestaurantToken, RESTAURANT_COOKIE, type RestaurantSession } from '@/lib/session'
import { serviceClient } from '@/lib/supabase/service'
import { attachRestaurantSupabaseSession, browserSessionId } from '@/lib/supabase/session-bridge'
import type { NextRequest, NextResponse } from 'next/server'

export type PosSessionKind = 'owner' | 'staff' | 'display'

const LOGIN_TTL_SECONDS = 8 * 3600
const DISPLAY_TTL_SECONDS = 180 * 24 * 3600

interface StartOpts {
  restaurantId: string
  kind: PosSessionKind
  staff?: { sid: string; rlid: string | null }
  deviceId?: string
}

/**
 * Sign this browser in for the restaurant and record the session. For owner
 * and staff sign-ins also sets the __pos_restaurant cookie. Returns false when
 * the sign-in could not be completed (the caller answers 503).
 */
export async function startPosSession(req: NextRequest, res: NextResponse, opts: StartOpts): Promise<boolean> {
  const previous = browserSessionId(req)
  const bridge = await attachRestaurantSupabaseSession(req, res, opts.restaurantId)
  if (bridge.status !== 'ok') {
    console.error('[pos-session] sign-in not attached:', bridge.status)
    return false
  }

  const ttl = opts.kind === 'display' ? DISPLAY_TTL_SECONDS : LOGIN_TTL_SECONDS
  const { error } = await serviceClient().rpc('pos_register_session', {
    p_id: bridge.sessionId,
    p_restaurant_id: opts.restaurantId,
    p_kind: opts.kind,
    p_staff_id: opts.staff?.sid ?? null,
    p_device_id: opts.deviceId ?? null,
    p_user_agent: req.headers.get('user-agent') ?? null,
    p_ttl_seconds: ttl,
    p_previous: previous && previous !== bridge.sessionId ? previous : null,
  })
  if (error) {
    console.error('[pos-session] register failed:', error.message)
    return false
  }

  if (opts.kind !== 'display') {
    const token = await createRestaurantToken(opts.restaurantId, opts.kind, bridge.sessionId, {
      sid: opts.staff?.sid,
      rlid: opts.staff?.rlid ?? undefined,
      ttlMs: ttl * 1000,
    })
    res.cookies.set(RESTAURANT_COOKIE, token, {
      httpOnly: true,
      secure: SECURE_COOKIES,
      sameSite: 'lax',
      path: '/',
      maxAge: ttl,
    })
  }
  return true
}

// Short per-instance cache of sessions confirmed as signed in, so a burst of
// API calls doesn't check the database every time. A sign-out reaches other
// server instances within this time.
const ALIVE_TTL_MS = 15_000
const aliveCache = new Map<string, number>()
const cacheKey = (s: RestaurantSession) => `${s.asid}:${s.rid}:${s.sid ?? ''}`

export type PosSessionState = 'alive' | 'ended' | 'unknown'

/** Whether the cookie's session is still signed in ('unknown' when the check failed). */
export async function posSessionState(s: RestaurantSession): Promise<PosSessionState> {
  const key = cacheKey(s)
  const hit = aliveCache.get(key)
  if (hit && Date.now() - hit < ALIVE_TTL_MS) return 'alive'

  const { data, error } = await serviceClient().rpc('pos_session_alive', {
    p_id: s.asid,
    p_restaurant_id: s.rid,
    p_staff_id: s.sid ?? null,
  })
  if (error) {
    console.error('[pos-session] check failed:', error.message)
    return 'unknown'
  }
  if (data !== true) {
    aliveCache.delete(key)
    return 'ended'
  }
  if (aliveCache.size > 5000) aliveCache.clear()
  aliveCache.set(key, Date.now())
  return 'alive'
}

interface RevokeOpts {
  staffId?: string
  kind?: PosSessionKind
  sessionId?: string
  everything?: boolean
  keep?: string
}

/** Sign sessions of a restaurant out. Returns how many were ended. */
export async function revokePosSessions(restaurantId: string, opts: RevokeOpts = {}): Promise<number> {
  const { data, error } = await serviceClient().rpc('pos_revoke_sessions', {
    p_restaurant_id: restaurantId,
    p_staff_id: opts.staffId ?? null,
    p_kind: opts.kind ?? null,
    p_session_id: opts.sessionId ?? null,
    p_everything: opts.everything ?? false,
    p_keep: opts.keep ?? null,
  })
  if (error) throw error
  for (const key of aliveCache.keys()) {
    if (opts.sessionId ? key.startsWith(`${opts.sessionId}:`) : key.includes(`:${restaurantId}:`))
      aliveCache.delete(key)
  }
  return (data as number | null) ?? 0
}

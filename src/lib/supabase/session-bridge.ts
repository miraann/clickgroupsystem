// Server-only. After a PIN check passes, sign the browser in as the
// restaurant's Supabase auth user (provisioned by scripts/provision-auth-users.mjs
// or the seller "create restaurant" route). This is what populates auth.uid()
// so the tenant RLS policies apply. Callers record the returned session id
// (see src/lib/posSession.server.ts).

import 'server-only'
import { createServerClient } from '@supabase/ssr'
import { SUPABASE_COOKIE_OPTIONS } from '@/lib/edition'
import { serviceClient } from '@/lib/supabase/service'
import type { NextRequest, NextResponse } from 'next/server'

export type BridgeResult =
  | { status: 'ok'; sessionId: string }
  | { status: 'not_provisioned' | 'error' }

/** The `session_id` claim of a Supabase access token (signature not checked). */
export function tokenSessionId(accessToken: unknown): string | null {
  if (typeof accessToken !== 'string') return null
  const part = accessToken.split('.')[1]
  if (!part) return null
  try {
    const claims = JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as { session_id?: unknown }
    return typeof claims.session_id === 'string' ? claims.session_id : null
  } catch {
    return null
  }
}

const AUTH_COOKIE_RE = /^sb-.+-auth-token(\.\d+)?$/

/**
 * The Supabase session id this browser already holds, read from its `sb-*`
 * cookie (possibly split in chunks). Used only to end that earlier session;
 * the database checks it belongs to the same restaurant.
 */
export function browserSessionId(req: NextRequest): string | null {
  try {
    const cookies = req.cookies.getAll().filter(c => AUTH_COOKIE_RE.test(c.name))
    if (cookies.length === 0) return null
    const base = cookies[0].name.replace(/\.\d+$/, '')
    const chunk = (name: string) => (name === base ? -1 : Number(name.slice(base.length + 1)))
    let raw = cookies
      .filter(c => c.name === base || c.name.startsWith(`${base}.`))
      .sort((a, b) => chunk(a.name) - chunk(b.name))
      .map(c => c.value)
      .join('')
    if (raw.startsWith('base64-')) raw = Buffer.from(raw.slice(7), 'base64url').toString('utf8')
    const parsed = JSON.parse(raw) as { access_token?: unknown } | unknown[]
    const access = Array.isArray(parsed) ? parsed[0] : parsed.access_token
    return tokenSessionId(access)
  } catch {
    return null
  }
}

/** Expire every `sb-*` auth cookie the browser sent. */
export function clearSupabaseCookies(req: NextRequest, res: NextResponse): void {
  for (const c of req.cookies.getAll()) {
    if (/^sb-.+-auth-token/.test(c.name)) res.cookies.set(c.name, '', { maxAge: 0, path: '/' })
  }
}

/** Writes Supabase `sb-*` session cookies onto `res` for the given restaurant. */
export async function attachRestaurantSupabaseSession(
  req: NextRequest,
  res: NextResponse,
  restaurantId: string,
): Promise<BridgeResult> {
  const sb = serviceClient()
  const [{ data: rest }, { data: secret }] = await Promise.all([
    sb.from('restaurants').select('email').eq('id', restaurantId).maybeSingle(),
    sb.from('restaurant_secrets').select('auth_secret').eq('restaurant_id', restaurantId).maybeSingle(),
  ])

  const email = (rest?.email ?? '').trim().toLowerCase()
  const authSecret = secret?.auth_secret ?? ''
  if (!email || !authSecret) return { status: 'not_provisioned' }

  const authed = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    cookieOptions: SUPABASE_COOKIE_OPTIONS,
    cookies: {
      getAll: () => req.cookies.getAll().map(c => ({ name: c.name, value: c.value })),
      setAll: list => list.forEach(({ name, value, options }) => res.cookies.set(name, value, options)),
    },
  })

  const { data, error } = await authed.auth.signInWithPassword({ email, password: authSecret })
  if (error) {
    console.error('[session-bridge] signInWithPassword failed:', error.message)
    return { status: 'error' }
  }
  const sessionId = tokenSessionId(data.session?.access_token)
  if (!sessionId) {
    console.error('[session-bridge] no session id in token')
    return { status: 'error' }
  }
  return { status: 'ok', sessionId }
}

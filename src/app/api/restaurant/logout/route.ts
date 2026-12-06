import { NextRequest, NextResponse } from 'next/server'
import { SECURE_COOKIES } from '@/lib/edition'
import { revokePosSessions } from '@/lib/posSession.server'
import { RESTAURANT_COOKIE, RESTAURANT_PENDING_COOKIE, verifyRestaurantToken } from '@/lib/session'
import { browserSessionId, clearSupabaseCookies } from '@/lib/supabase/session-bridge'

// Signs this browser out: ends its sign-in session (and the Supabase session
// behind it) and clears the login cookies. The device pass stays, so the PIN
// pad keeps working on this device.
export async function POST(req: NextRequest) {
  const res = NextResponse.json({ ok: true })
  try {
    const token = req.cookies.get(RESTAURANT_COOKIE)?.value
    const session = token ? await verifyRestaurantToken(token) : null
    if (session) {
      await revokePosSessions(session.rid, { sessionId: session.asid })
      const other = browserSessionId(req)
      if (other && other !== session.asid) await revokePosSessions(session.rid, { sessionId: other })
    }
  } catch (e) {
    console.error('[logout] revoke failed:', e)
  }

  const gone = { httpOnly: true, secure: SECURE_COOKIES, sameSite: 'lax' as const, path: '/', maxAge: 0 }
  res.cookies.set(RESTAURANT_COOKIE, '', gone)
  res.cookies.set(RESTAURANT_PENDING_COOKIE, '', gone)
  clearSupabaseCookies(req, res)
  return res
}

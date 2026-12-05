import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { RESTAURANT_COOKIE, verifyRestaurantToken } from '@/lib/session'
import { isUsableStatus, RESTAURANT_SUSPENDED } from '@/lib/restaurantStatus'
import { IS_OFFLINE_EDITION } from '@/lib/edition'
import { devicePassFor, setDevicePass } from '@/lib/devicePass'
import { posSessionState } from '@/lib/posSession.server'

export async function GET(req: NextRequest) {
  const token = req.cookies.get(RESTAURANT_COOKIE)?.value
  if (!token) return NextResponse.json({ ok: false }, { status: 401 })

  const session = await verifyRestaurantToken(token)
  if (!session) return NextResponse.json({ ok: false }, { status: 401 })

  // Signed out elsewhere (staff removed, PIN changed, "sign out all devices" …)
  const state = await posSessionState(session)
  if (state === 'ended') return NextResponse.json({ ok: false }, { status: 401 })
  if (state === 'unknown') return NextResponse.json({ error: 'Please try again.' }, { status: 503 })

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } },
  )

  const { data } = await supabase
    .from('restaurants')
    .select('id, name, menu_slug, status')
    .eq('id', session.rid)
    .maybeSingle()

  if (!data) return NextResponse.json({ ok: false }, { status: 401 })
  if (!isUsableStatus(data.status as string)) {
    return NextResponse.json({ ok: false, code: RESTAURANT_SUSPENDED }, { status: 403 })
  }

  const res = NextResponse.json({
    ok: true,
    restaurant: { id: data.id, name: data.name, menu_slug: data.menu_slug },
    role: session.role,
  })
  // A device that is logged in already belongs to the restaurant: make sure it
  // holds its device pass (devices signed in before passes existed get one here).
  if (!IS_OFFLINE_EDITION && !(await devicePassFor(req, data.id))) {
    await setDevicePass(res, data.id)
  }
  return res
}

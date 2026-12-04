import { NextRequest, NextResponse } from 'next/server'
import { RESTAURANT_COOKIE, verifyRestaurantToken } from '@/lib/session'
import { serviceClient } from '@/lib/supabase/service'
import { isUsableStatus, RESTAURANT_SUSPENDED } from '@/lib/restaurantStatus'
import { IS_OFFLINE_EDITION } from '@/lib/edition'
import { devicePassFor, setDevicePass } from '@/lib/devicePass'

export async function GET(req: NextRequest) {
  const token = req.cookies.get(RESTAURANT_COOKIE)?.value
  if (!token) return NextResponse.json({ ok: false }, { status: 401 })

  const session = await verifyRestaurantToken(token)
  if (!session) return NextResponse.json({ ok: false }, { status: 401 })

  const supabase = serviceClient()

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

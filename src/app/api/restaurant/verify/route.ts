import { NextRequest, NextResponse } from 'next/server'
import { serviceClient } from '@/lib/supabase/service'
import { RESTAURANT_COOKIE, verifyRestaurantToken } from '@/lib/session'

export async function GET(req: NextRequest) {
  const token = req.cookies.get(RESTAURANT_COOKIE)?.value
  if (!token) return NextResponse.json({ ok: false }, { status: 401 })

  const session = await verifyRestaurantToken(token)
  if (!session) return NextResponse.json({ ok: false }, { status: 401 })

  const supabase = serviceClient()

  const { data } = await supabase
    .from('restaurants')
    .select('id, name, menu_slug')
    .eq('id', session.rid)
    .maybeSingle()

  if (!data) return NextResponse.json({ ok: false }, { status: 401 })

  return NextResponse.json({ ok: true, restaurant: data, role: session.role })
}

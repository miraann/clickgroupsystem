import { NextRequest, NextResponse } from 'next/server'
import { devicePassFor, hasLoginSessionFor, setDevicePass } from '@/lib/devicePass'
import { IS_OFFLINE_EDITION } from '@/lib/edition'
import { rateLimit } from '@/lib/rate-limit'
import { isUsableStatus, suspendedResponse } from '@/lib/restaurantStatus'
import { verifyDeviceSetupToken } from '@/lib/session'
import { serviceClient } from '@/lib/supabase/service'

// The staff PIN pad asks here whether this browser is one of the
// restaurant's devices (GET), and redeems the owner's setup QR (POST).

export async function GET(req: NextRequest) {
  if (!(await rateLimit(req, 'pos/device', 30, 60_000))) {
    return NextResponse.json({ error: 'Too many requests. Try again later.' }, { status: 429 })
  }
  const slug = req.nextUrl.searchParams.get('slug')?.trim()
  if (!slug) return NextResponse.json({ error: 'Missing slug.' }, { status: 400 })
  if (IS_OFFLINE_EDITION) return NextResponse.json({ ok: true, registered: true })

  const { data: restaurant } = await serviceClient()
    .from('restaurants')
    .select('id')
    .eq('menu_slug', slug)
    .maybeSingle()
  if (!restaurant) return NextResponse.json({ error: 'Restaurant not found.' }, { status: 404 })

  const rid = restaurant.id as string
  if (await devicePassFor(req, rid)) return NextResponse.json({ ok: true, registered: true })
  if (await hasLoginSessionFor(req, rid)) {
    const res = NextResponse.json({ ok: true, registered: true })
    await setDevicePass(res, rid)
    return res
  }
  return NextResponse.json({ ok: true, registered: false })
}

export async function POST(req: NextRequest) {
  if (!(await rateLimit(req, 'pos/device', 30, 60_000))) {
    return NextResponse.json({ error: 'Too many requests. Try again later.' }, { status: 429 })
  }
  try {
    const { token } = (await req.json()) as { token?: string }
    const rid = token ? await verifyDeviceSetupToken(token) : null
    if (!rid) {
      return NextResponse.json(
        { error: 'This setup code is invalid or has expired.', code: 'setup_expired' },
        { status: 400 },
      )
    }

    const { data: restaurant } = await serviceClient()
      .from('restaurants')
      .select('id, menu_slug, status')
      .eq('id', rid)
      .maybeSingle()
    if (!restaurant) return NextResponse.json({ error: 'Restaurant not found.' }, { status: 404 })
    if (!isUsableStatus(restaurant.status as string)) return suspendedResponse()

    const res = NextResponse.json({ ok: true, slug: restaurant.menu_slug })
    if (!IS_OFFLINE_EDITION) {
      const existing = await devicePassFor(req, rid)
      await setDevicePass(res, rid, existing?.did)
    }
    return res
  } catch {
    return NextResponse.json({ error: 'Internal error.' }, { status: 500 })
  }
}

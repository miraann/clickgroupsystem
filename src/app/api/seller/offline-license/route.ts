import { NextRequest, NextResponse } from 'next/server'
import { requireSeller, serverError } from '@/lib/api-auth'
import { IS_OFFLINE_EDITION } from '@/lib/edition'
import { licenseKeyConfigured, licenseKeyProblem, issuePcLicense, normalizeInstallId } from '@/lib/offlineCloud.server'
import { serviceClient } from '@/lib/supabase/service'

export const runtime = 'nodejs'

const DATE = /^\d{4}-\d{2}-\d{2}$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

// Seller panel: licence / renewal codes for a restaurant's offline desktop
// app. A code is for one PC (its Install ID, shown on the app's licence
// screen); it is signed here and checked on the PC with no internet. The
// restaurant pastes it in, or the PC picks it up at its next check-in.
export async function POST(req: NextRequest) {
  if (IS_OFFLINE_EDITION) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const { error } = await requireSeller()
  if (error) return error
  try {
    if (!licenseKeyConfigured()) return NextResponse.json({ error: licenseKeyProblem() }, { status: 500 })
    // pcRestaurant: a restaurant made on an offline PC, not online (yet) — the
    // seller types the Restaurant ID its licence screen shows.
    const body = (await req.json()) as {
      restaurantId?: string
      installId?: string
      validUntil?: string
      note?: string
      pcRestaurant?: boolean
    }
    const validUntil = body.validUntil ?? ''
    const restaurantId = body.restaurantId?.trim().toLowerCase() ?? ''
    if (!UUID.test(restaurantId))
      return NextResponse.json(
        {
          error: body.pcRestaurant
            ? 'That is not a Restaurant ID — copy it exactly from the PC.'
            : 'Missing restaurant.',
        },
        { status: 400 },
      )
    const installId = normalizeInstallId(body.installId)
    if (!installId)
      return NextResponse.json(
        {
          error: "Enter the PC's Install ID (licence screen of the app, 16 letters and digits).",
        },
        { status: 400 },
      )
    const today = new Date().toISOString().slice(0, 10)
    if (!DATE.test(validUntil) || validUntil < today || validUntil > '2099-12-31') {
      return NextResponse.json({ error: 'Choose an end date from today on.' }, { status: 400 })
    }
    const admin = serviceClient()
    const { data: rest } = await admin.from('restaurants').select('id').eq('id', restaurantId).maybeSingle()
    if (!rest && !body.pcRestaurant) return NextResponse.json({ error: 'Restaurant not found.' }, { status: 404 })

    let code: string
    try {
      code = await issuePcLicense(admin, {
        restaurantId,
        installId,
        validUntil,
        note: body.note?.trim() || null,
        by: 'seller',
      })
    } catch (e) {
      const status = (e as { status?: number }).status
      if (status && status < 500) return NextResponse.json({ error: (e as Error).message }, { status })
      throw e
    }
    return NextResponse.json({
      ok: true,
      code,
      validUntil,
      installId,
      recorded: !!rest,
    })
  } catch (e) {
    return serverError(e)
  }
}

export async function GET(req: NextRequest) {
  if (IS_OFFLINE_EDITION) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const { error } = await requireSeller()
  if (error) return error
  const restaurantId = req.nextUrl.searchParams.get('restaurantId')
  if (!restaurantId) return NextResponse.json({ error: 'Missing restaurant.' }, { status: 400 })
  const admin = serviceClient()
  let { data, error: qErr }: { data: Record<string, unknown>[] | null; error: unknown } = await admin
    .from('offline_licenses')
    .select('id, valid_until, code, note, issued_at, install_id')
    .eq('restaurant_id', restaurantId)
    .order('issued_at', { ascending: false })
    .limit(50)
  // Before migration 20261206_03 there is no install_id column.
  if (qErr)
    ({ data, error: qErr } = await admin
      .from('offline_licenses')
      .select('id, valid_until, code, note, issued_at')
      .eq('restaurant_id', restaurantId)
      .order('issued_at', { ascending: false })
      .limit(50))
  const { data: pcs } = await admin
    .from('offline_pcs')
    .select('install_id, license_until, last_seen_at, revoked_at, moved_to, app_version')
    .eq('restaurant_id', restaurantId)
    .order('created_at', { ascending: false })
  // Before the migrations run there is simply no history to show.
  return NextResponse.json({
    licenses: qErr ? [] : (data ?? []),
    pcs: pcs ?? [],
    keyConfigured: licenseKeyConfigured(),
  })
}

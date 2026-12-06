import { NextRequest, NextResponse } from 'next/server'
import { requireSeller, serverError } from '@/lib/api-auth'
import { IS_OFFLINE_EDITION } from '@/lib/edition'
import {
  getPc,
  issuePcLicense,
  licenseKeyConfigured,
  licenseKeyProblem,
  logPcEvent,
  normalizeInstallId,
} from '@/lib/offlineCloud.server'
import { serviceClient } from '@/lib/supabase/service'

export const runtime = 'nodejs'

// Seller panel: every offline PC (seller → Offline PCs), and moving a PC's
// licence to a new PC (new or reinstalled computer).

export async function GET() {
  if (IS_OFFLINE_EDITION) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const { error } = await requireSeller()
  if (error) return error
  const { data, error: qErr } = await serviceClient()
    .from('offline_pcs')
    .select(
      'install_id, restaurant_id, restaurant_name, app_version, license_until, last_seen_at, last_sale_at, last_backup_at, invoice_count, order_count, revoked_at, moved_to, created_at',
    )
    .order('restaurant_name', { ascending: true })
    .limit(2000)
  // Before migration 20261206_03 there is no list yet.
  return NextResponse.json({
    pcs: qErr ? [] : (data ?? []),
    ready: !qErr,
    keyConfigured: licenseKeyConfigured(),
  })
}

/**
 * { action: 'move', from, to, note? } — the licence of PC `from` goes to PC
 * `to` with the same end date. `from` stops working at its next check-in
 * (or right away if it is never online again: its code is just not renewed).
 */
export async function POST(req: NextRequest) {
  if (IS_OFFLINE_EDITION) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const { error } = await requireSeller()
  if (error) return error
  try {
    if (!licenseKeyConfigured()) return NextResponse.json({ error: licenseKeyProblem() }, { status: 500 })
    const body = (await req.json()) as {
      action?: string
      from?: string
      to?: string
      note?: string
    }
    if (body.action !== 'move') return NextResponse.json({ error: 'Unknown action.' }, { status: 400 })
    const from = normalizeInstallId(body.from)
    const to = normalizeInstallId(body.to)
    if (!from || !to) return NextResponse.json({ error: "Enter the new PC's Install ID." }, { status: 400 })
    if (from === to) return NextResponse.json({ error: 'That is the same PC.' }, { status: 400 })

    const admin = serviceClient()
    const old = await getPc(admin, from)
    if (!old) return NextResponse.json({ error: 'PC not found.' }, { status: 404 })
    if (old.revoked_at)
      return NextResponse.json(
        {
          error: `This licence was already moved to ${old.moved_to ?? 'another PC'}.`,
        },
        { status: 409 },
      )
    const today = new Date().toISOString().slice(0, 10)
    if (!old.license_code || !old.license_until || old.license_until < today)
      return NextResponse.json(
        {
          error: 'This PC has no running licence to move — create a new code instead.',
        },
        { status: 409 },
      )

    const note = body.note?.trim() || null
    let code: string
    try {
      code = await issuePcLicense(admin, {
        restaurantId: old.restaurant_id,
        installId: to,
        validUntil: old.license_until,
        note: note ?? `moved from ${from}`,
        by: 'seller (move)',
      })
    } catch (e) {
      const status = (e as { status?: number }).status
      if (status && status < 500) return NextResponse.json({ error: (e as Error).message }, { status })
      throw e
    }
    const now = new Date().toISOString()
    const { error: upErr } = await admin
      .from('offline_pcs')
      .update({ revoked_at: now, moved_to: to, note, updated_at: now })
      .eq('install_id', from)
    if (upErr) throw upErr
    await logPcEvent(admin, from, old.restaurant_id, 'moved out', {
      to,
      validUntil: old.license_until,
      note,
    })
    await logPcEvent(admin, to, old.restaurant_id, 'moved in', {
      from,
      validUntil: old.license_until,
      note,
    })
    return NextResponse.json({
      ok: true,
      code,
      validUntil: old.license_until,
      installId: to,
    })
  } catch (e) {
    return serverError(e)
  }
}

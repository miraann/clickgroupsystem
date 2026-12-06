import crypto from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { serverError } from '@/lib/api-auth'
import { IS_OFFLINE_EDITION } from '@/lib/edition'
import { getPc, logPcEvent, normalizeInstallId, installIdOfKey } from '@/lib/offlineCloud.server'
import { rateLimit } from '@/lib/rate-limit'
import { serviceClient } from '@/lib/supabase/service'

export const runtime = 'nodejs'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_BODY = 16 * 1024
// PCs of an online restaurant that check in before the seller issued them a code.
const MAX_UNLICENSED_PCS = 5

const isoOrNull = (v: unknown) => {
  if (typeof v !== 'string') return null
  const t = Date.parse(v)
  return Number.isFinite(t) ? new Date(t).toISOString() : null
}
const dateOrNull = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null)
const countOrNull = (v: unknown) =>
  Number.isInteger(v) && (v as number) >= 0 ? Math.min(v as number, 2 ** 31 - 1) : null
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : null)

interface Note {
  installId?: string
  publicKey?: string
  restaurantId?: string
  restaurantName?: string
  appVersion?: string
  licenseUntil?: string | null
  lastSaleAt?: string | null
  lastBackupAt?: string | null
  counts?: { invoices?: number; orders?: number }
  ts?: number
}

// An offline PC's check-in (offline/runtime/heartbeat.cjs), every few hours
// when it has internet: who it is, its version, licence end, last sale and
// last backup, for the seller panel's list of PCs. Signed with the PC's own
// key; its Install ID is a hash of that key, so no one can check in for
// another PC. The answer carries the PC's current code (a renewal made in the
// seller panel) or that its licence was moved to another PC.
export async function POST(req: NextRequest) {
  if (IS_OFFLINE_EDITION) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  if (!(await rateLimit(req, 'offline-cloud/heartbeat', 30, 60_000)))
    return NextResponse.json({ error: 'Too many requests.' }, { status: 429 })
  try {
    const raw = await req.text()
    if (raw.length > MAX_BODY) return NextResponse.json({ error: 'Too large.' }, { status: 413 })
    let note: Note
    try {
      note = JSON.parse(raw) as Note
    } catch {
      return NextResponse.json({ error: 'Bad request.' }, { status: 400 })
    }
    const installId = normalizeInstallId(note.installId)
    const rid = String(note.restaurantId ?? '').toLowerCase()
    const sig = req.headers.get('x-cg-signature') ?? ''
    if (!installId || !UUID.test(rid) || typeof note.publicKey !== 'string' || !Number.isSafeInteger(note.ts))
      return NextResponse.json({ error: 'Bad request.' }, { status: 400 })

    let signed = false
    try {
      const der = Buffer.from(note.publicKey, 'base64')
      const key = crypto.createPublicKey({
        key: der,
        format: 'der',
        type: 'spki',
      })
      signed =
        key.asymmetricKeyType === 'ed25519' &&
        installIdOfKey(der) === installId &&
        crypto.verify(null, Buffer.from(raw), key, Buffer.from(sig, 'base64'))
    } catch {
      signed = false
    }
    if (!signed) return NextResponse.json({ error: 'Not signed by this PC.' }, { status: 401 })

    const admin = serviceClient()
    const serverTime = Date.now()
    const pc = await getPc(admin, installId)
    if (pc) {
      // A PC stays with the restaurant it was licensed for.
      if (pc.restaurant_id !== rid)
        return NextResponse.json({ error: 'Wrong restaurant.', serverTime }, { status: 403 })
      // Each check-in is newer than the one before: an old one can't be sent again.
      if (pc.last_check_in != null && note.ts! <= Number(pc.last_check_in))
        return NextResponse.json({ error: 'Old check-in.', serverTime }, { status: 409 })
    } else {
      // A PC the seller hasn't issued a code for: listed only for a restaurant known online.
      const { data: rest } = await admin.from('restaurants').select('id').eq('id', rid).maybeSingle()
      if (!rest) return NextResponse.json({ ok: false, serverTime }, { status: 404 })
      const { count } = await admin
        .from('offline_pcs')
        .select('install_id', { count: 'exact', head: true })
        .eq('restaurant_id', rid)
        .is('license_code', null)
      if ((count ?? 0) >= MAX_UNLICENSED_PCS) return NextResponse.json({ ok: false, serverTime }, { status: 429 })
    }

    const { data: rest } = await admin.from('restaurants').select('name').eq('id', rid).maybeSingle()
    const row = {
      install_id: installId,
      restaurant_id: rid,
      restaurant_name: (rest?.name as string | undefined) ?? pc?.restaurant_name ?? text(note.restaurantName, 120),
      public_key: note.publicKey,
      app_version: text(note.appVersion, 32),
      // The end date the seller issued wins over what the PC says.
      license_until: pc?.license_code ? pc.license_until : dateOrNull(note.licenseUntil),
      last_seen_at: new Date(serverTime).toISOString(),
      last_check_in: note.ts,
      last_sale_at: isoOrNull(note.lastSaleAt),
      last_backup_at: isoOrNull(note.lastBackupAt),
      invoice_count: countOrNull(note.counts?.invoices),
      order_count: countOrNull(note.counts?.orders),
      updated_at: new Date(serverTime).toISOString(),
    }
    const { error } = await admin.from('offline_pcs').upsert(row)
    if (error) throw error
    if (!pc)
      await logPcEvent(admin, installId, rid, 'first check-in', {
        appVersion: row.app_version,
      })

    const revoked = !!pc?.revoked_at
    return NextResponse.json({
      ok: true,
      serverTime,
      revoked,
      license: revoked ? null : (pc?.license_code ?? null),
    })
  } catch (e) {
    return serverError(e)
  }
}

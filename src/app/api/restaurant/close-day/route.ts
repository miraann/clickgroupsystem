import { NextRequest, NextResponse } from 'next/server'
import { serverError } from '@/lib/api-auth'
import { sealBackup } from '@/lib/backup/cgbak.server'
import { buildDayCloseBackup } from '@/lib/backup/dayClose.server'
import { loadBackupKey } from '@/lib/backup/ownerCheck.server'
import { IS_OFFLINE_EDITION } from '@/lib/edition'
import { logAuditServer } from '@/lib/logAudit.server'
import { requirePermission } from '@/lib/permissions/server'
import { serviceClient } from '@/lib/supabase/service'

// Close the business day. Owner, or a role with "Close Day & Backup".
//   GET  → { open_tables, open_orders, backup_password_set, edition } for the confirm step
//   POST { businessDate, from, to }
//     online:  the day's backup, encrypted with the restaurant's backup key
//              → { mode: 'file', data: base64 .cgbak, summary }; the device saves it.
//     offline: a full backup of this PC's database, saved by the PC itself in
//              its backups folder; then today's sales are sent online if this
//              PC is connected → { mode: 'local', file, dir, size, uploaded }
// Each close is written to the activity log.

export const runtime = 'nodejs'
export const maxDuration = 60

const PERM = 'dashboard.btn_close_day'
const HOUR = 3_600_000

async function openTables(rid: string) {
  const { data, error } = await serviceClient()
    .from('orders')
    .select('table_number')
    .eq('restaurant_id', rid)
    .eq('status', 'active')
    .limit(1000)
  if (error) throw new Error(`orders: ${error.message}`)
  const rows = data ?? []
  return {
    open_orders: rows.length,
    open_tables: new Set(rows.map(r => Number(r.table_number)).filter(n => n > 0)).size,
  }
}

export async function GET() {
  try {
    const { session, error } = await requirePermission(PERM)
    if (error) return error
    const open = await openTables(session.rid)
    const passwordSet = IS_OFFLINE_EDITION ? null : !!(await loadBackupKey(session.rid))
    return NextResponse.json({
      ...open,
      backup_password_set: passwordSet,
      edition: IS_OFFLINE_EDITION ? 'offline' : 'online',
    })
  } catch (e) {
    return serverError(e)
  }
}

/** Offline edition: ask this PC's backend (same machine) for a full database backup. */
async function localBackup(): Promise<{ file: string; dir: string; size: number; uploaded: boolean | null }> {
  const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/offline/v1/backup`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`,
    },
    body: JSON.stringify({ tag: 'close-day' }),
    cache: 'no-store',
  })
  const json = (await res.json().catch(() => null)) as {
    file?: string
    dir?: string
    size?: number
    uploaded?: boolean | null
    error?: string
  } | null
  if (!res.ok || !json?.file) throw new Error(json?.error || `backup failed (${res.status})`)
  return { file: json.file, dir: json.dir ?? '', size: json.size ?? 0, uploaded: json.uploaded ?? null }
}

export async function POST(req: NextRequest) {
  try {
    const { session, error } = await requirePermission(PERM)
    if (error) return error

    const body = (await req.json().catch(() => ({}))) as { businessDate?: unknown; from?: unknown; to?: unknown }
    const businessDate = typeof body.businessDate === 'string' ? body.businessDate : ''
    const from = typeof body.from === 'string' ? new Date(body.from) : null
    const to = typeof body.to === 'string' ? new Date(body.to) : null
    const span = from && to ? to.getTime() - from.getTime() : NaN
    // One business day: 24 h, give or take a daylight-saving hour.
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(businessDate) ||
      !Number.isFinite(span) ||
      span < 22 * HOUR ||
      span > 26 * HOUR ||
      from!.getTime() > Date.now()
    ) {
      return NextResponse.json({ error: 'Invalid business day.', code: 'bad_day' }, { status: 400 })
    }

    if (IS_OFFLINE_EDITION) {
      const [open, saved] = await Promise.all([openTables(session.rid), localBackup()])
      await logAuditServer(session, 'close_day', { business_date: businessDate, ...open, backup: 'local' })
      return NextResponse.json({ mode: 'local', ...saved, summary: open })
    }

    const key = await loadBackupKey(session.rid)
    if (!key) {
      return NextResponse.json({ error: 'No backup password set.', code: 'no_backup_password' }, { status: 409 })
    }

    const backup = await buildDayCloseBackup(serviceClient(), {
      restaurantId: session.rid,
      businessDate,
      from: from!.toISOString(),
      to: to!.toISOString(),
    })
    const file = sealBackup(backup, key, { rid: session.rid, business_date: businessDate })

    await logAuditServer(session, 'close_day', {
      business_date: businessDate,
      orders: backup.summary.orders,
      open_orders: backup.summary.open_orders,
      open_tables: backup.summary.open_tables,
      invoices: backup.summary.invoices,
      revenue: backup.summary.revenue,
    })

    return NextResponse.json({ mode: 'file', data: file.toString('base64'), summary: backup.summary })
  } catch (e) {
    return serverError(e)
  }
}

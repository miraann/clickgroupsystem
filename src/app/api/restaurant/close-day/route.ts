import { NextRequest, NextResponse } from 'next/server'
import { serverError } from '@/lib/api-auth'
import { buildDayCloseBackup } from '@/lib/backup/dayClose.server'
import { logAuditServer } from '@/lib/logAudit.server'
import { requirePermission } from '@/lib/permissions/server'
import { serviceClient } from '@/lib/supabase/service'

// Close the business day: returns that day's backup file (the device saves it
// to its backup folder) and records the close in the activity log.
// Owner, or a role with "Close Day & Backup".

const PERM = 'dashboard.btn_close_day'
const HOUR = 3_600_000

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

    const backup = await buildDayCloseBackup(serviceClient(), {
      restaurantId: session.rid,
      businessDate,
      from: from!.toISOString(),
      to: to!.toISOString(),
    })

    await logAuditServer(session, 'close_day', {
      business_date: businessDate,
      orders: backup.summary.orders,
      open_orders: backup.summary.open_orders,
      invoices: backup.summary.invoices,
      revenue: backup.summary.revenue,
    })

    return NextResponse.json(backup)
  } catch (e) {
    return serverError(e)
  }
}

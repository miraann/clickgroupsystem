import { NextRequest, NextResponse } from 'next/server'
import { serverError } from '@/lib/api-auth'
import { logAuditServer } from '@/lib/logAudit.server'
import { requirePermission, staffNameFor, OWNER_ONLY } from '@/lib/permissions/server'
import { rateLimit } from '@/lib/rate-limit'
import { serviceClient } from '@/lib/supabase/service'

export const runtime = 'nodejs'

// Reopen a paid table from its invoice number. Owner only.
export async function POST(req: NextRequest) {
  if (!(await rateLimit(req, 'orders/recover', 10))) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
  }
  try {
    const body = (await req.json()) as { restaurantId?: string; invoiceNum?: string; reason?: string }
    const { session, error: authErr } = await requirePermission(OWNER_ONLY, body.restaurantId)
    if (authErr) return authErr

    const invoiceNum = typeof body.invoiceNum === 'string' ? body.invoiceNum.trim().slice(0, 40) : ''
    if (!invoiceNum) return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
    const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 300) : ''

    const { data, error } = await serviceClient().rpc('pos_recover_table', {
      p_restaurant_id: session.rid,
      p_invoice_num: invoiceNum,
      p_reason: reason || null,
      p_by: await staffNameFor(session),
    })
    if (error) {
      if (error.code === '22023') {
        const msg = error.message.replace(/^recover: /, '')
        const code = /invoice not found/.test(msg)
          ? 'invoice_not_found'
          : /in use/.test(msg)
            ? 'table_in_use'
            : 'order_not_found'
        return NextResponse.json({ error: msg, code }, { status: 400 })
      }
      return serverError(error)
    }
    const r = data as { order_id: string; table_num: string; invoice_num: string; total: number }
    await logAuditServer(
      session,
      'edit',
      {
        entity: 'table_recovery',
        invoice: r.invoice_num,
        table: r.table_num,
        amount: r.total,
        reason: reason || undefined,
      },
      r.order_id,
    )
    return NextResponse.json({ ok: true, tableNum: r.table_num })
  } catch (e) {
    return serverError(e)
  }
}

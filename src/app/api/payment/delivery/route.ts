import { NextRequest, NextResponse } from 'next/server'
import { serverError } from '@/lib/api-auth'
import { logAuditServer } from '@/lib/logAudit.server'
import { requirePermission, requireModule, staffNameFor } from '@/lib/permissions/server'
import { rateLimit } from '@/lib/rate-limit'
import { serviceClient } from '@/lib/supabase/service'

export const runtime = 'nodejs'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// "Paid" on the delivery screen: the invoice is built from the stored order.
export async function POST(req: NextRequest) {
  if (!(await rateLimit(req, 'payment/delivery', 20))) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
  }
  try {
    const { orderId, restaurantId } = (await req.json()) as { orderId?: string; restaurantId?: string }
    const { session, error: authErr } = await requirePermission('delivery', restaurantId)
    if (authErr) return authErr
    const modErr = await requireModule(session.rid, 'delivery')
    if (modErr) return modErr
    if (typeof orderId !== 'string' || !UUID_RE.test(orderId)) {
      return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
    }

    const { data, error } = await serviceClient().rpc('pos_finalize_delivery', {
      p_restaurant_id: session.rid,
      p_order_id: orderId,
      p_cashier: await staffNameFor(session),
    })
    if (error) {
      if (error.code === '22023') return NextResponse.json({ error: error.message }, { status: 400 })
      return serverError(error)
    }
    const inv = data as {
      already?: boolean
      order_num?: string
      customer_name?: string
      total?: number
      invoice_num?: string
    }
    if (!inv.already) {
      await logAuditServer(
        session,
        'delivery_paid',
        {
          order_id: orderId,
          order_num: inv.order_num,
          customer: inv.customer_name,
          invoice: inv.invoice_num,
          amount: inv.total,
        },
        orderId,
      )
    }
    return NextResponse.json({ invoice: data })
  } catch (e) {
    return serverError(e)
  }
}

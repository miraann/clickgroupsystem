import { NextRequest, NextResponse } from 'next/server'
import { rateLimit } from '@/lib/rate-limit'
import { serverError } from '@/lib/api-auth'
import { requirePermission, requireModule, sessionCan, staffNameFor, forbiddenResponse } from '@/lib/permissions/server'
import { serviceClient } from '@/lib/supabase/service'
import { logAuditServer } from '@/lib/logAudit.server'

export const runtime = 'nodejs'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const uuidOrNull = (v: unknown) => (typeof v === 'string' && UUID_RE.test(v) ? v : null)
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
const str = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null)

// "Pay later" from the payment screen: the amount is worked out from the order.
export async function POST(req: NextRequest) {
  if (!(await rateLimit(req, 'orders/pay-later', 10))) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
  }
  try {
    const body = (await req.json()) as {
      orderId?:       string
      restaurantId?:  string
      discountId?:    string | null
      surchargeId?:   string | null
      tipAmount?:     number
      customerName?:  string
      customerPhone?: string | null
      dueDate?:       string | null
      note?:          string | null
      tableNum?:      string
    }
    const { session, error: authErr } = await requirePermission('dashboard.pay_later', body.restaurantId)
    if (authErr) return authErr
    const modErr = await requireModule(session.rid, 'pay_later')
    if (modErr) return modErr

    const orderId = uuidOrNull(body.orderId)
    const customerName = str(body.customerName, 120)
    if (!orderId || !customerName) {
      return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
    }
    const discountId  = uuidOrNull(body.discountId)
    const surchargeId = uuidOrNull(body.surchargeId)
    const tip         = Math.max(0, num(body.tipAmount))
    if ((discountId && !(await sessionCan(session, 'dashboard.discount')))
      || (surchargeId && !(await sessionCan(session, 'dashboard.surcharge')))
      || (tip > 0 && !(await sessionCan(session, 'dashboard.gratuity')))) {
      return forbiddenResponse()
    }
    const dueDate = typeof body.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.dueDate) ? body.dueDate : null

    const { data, error } = await serviceClient().rpc('pos_pay_later', {
      p_restaurant_id:  session.rid,
      p_order_id:       orderId,
      p_discount_id:    discountId,
      p_surcharge_id:   surchargeId,
      p_tip:            tip,
      p_customer_name:  customerName,
      p_customer_phone: str(body.customerPhone, 40),
      p_due_date:       dueDate,
      p_note:           str(body.note, 500),
      p_table_num:      str(body.tableNum, 20) ?? '',
      p_by:             await staffNameFor(session),
    })
    if (error) {
      if (error.code === '22023') return NextResponse.json({ error: error.message.replace(/^pay later: /, '') }, { status: 400 })
      return serverError(error)
    }
    const r = data as { id: string; total: number; order_num: string | null }
    await logAuditServer(session, 'pay_later', {
      customer: customerName, table: str(body.tableNum, 20), amount: r.total, order_num: r.order_num ?? undefined,
    }, orderId)
    return NextResponse.json({ ok: true, total: r.total, orderNum: r.order_num })
  } catch (e) {
    return serverError(e)
  }
}

import { NextRequest, NextResponse } from 'next/server'
import { rateLimit } from '@/lib/rate-limit'
import { serverError } from '@/lib/api-auth'
import { requirePermission, sessionCan, staffNameFor, forbiddenResponse } from '@/lib/permissions/server'
import { serviceClient } from '@/lib/supabase/service'
import { logAuditServer } from '@/lib/logAudit.server'

export const runtime = 'nodejs'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const uuidOrNull = (v: unknown) => (typeof v === 'string' && UUID_RE.test(v) ? v : null)
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
const str = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null)

export async function POST(req: NextRequest) {
  if (!(await rateLimit(req, 'payment/finalize', 10))) {
    return NextResponse.json({ ok: false, error: 'Too many requests' }, { status: 429 })
  }
  try {
    const body = await req.json() as {
      orderId:         string
      restaurantId:    string
      discountId?:     string | null
      surchargeId?:    string | null
      tipAmount?:      number
      paymentMethodId: string
      amountPaid:      number   // cash tendered; 0 = exact
      note?:           string | null
      customerId?:     string | null
      customerName?:   string | null
      customerPhone?:  string | null
      tableNum:        string   // display only (e.g. "5" or "Takeout")
      guests:          number
    }

    const { session, error: authErr } = await requirePermission('dashboard.pay', body.restaurantId)
    if (authErr) return authErr

    const orderId = uuidOrNull(body.orderId)
    const paymentMethodId = uuidOrNull(body.paymentMethodId)
    if (!orderId || !paymentMethodId) {
      return NextResponse.json({ ok: false, error: 'Invalid request' }, { status: 400 })
    }
    const discountId  = uuidOrNull(body.discountId)
    const surchargeId = uuidOrNull(body.surchargeId)
    const tip         = Math.max(0, num(body.tipAmount))
    const amountPaid  = Math.max(0, num(body.amountPaid))

    // Each extra on the bill needs its own permission.
    if ((discountId && !(await sessionCan(session, 'dashboard.discount')))
      || (surchargeId && !(await sessionCan(session, 'dashboard.surcharge')))
      || (tip > 0 && !(await sessionCan(session, 'dashboard.gratuity')))) {
      return forbiddenResponse()
    }

    // The cashier is whoever is signed in, never a name sent by the browser.
    const cashier = await staffNameFor(session)

    const { data, error } = await serviceClient().rpc('pos_finalize_payment', {
      p_restaurant_id:     session.rid,
      p_order_id:          orderId,
      p_discount_id:       discountId,
      p_surcharge_id:      surchargeId,
      p_tip:               tip,
      p_payment_method_id: paymentMethodId,
      p_amount_paid:       amountPaid,
      p_note:              str(body.note, 500),
      p_customer_id:       uuidOrNull(body.customerId),
      p_customer_name:     str(body.customerName, 120),
      p_customer_phone:    str(body.customerPhone, 40),
      p_table_num:         str(String(body.tableNum ?? ''), 30) ?? '',
      p_guests:            Math.max(0, Math.min(999, Math.trunc(num(body.guests)))),
      p_cashier:           cashier,
    })

    if (error) {
      if (error.code === '22023') {
        const msg = (error.message ?? '').replace(/^payment:\s*/, '')
        return NextResponse.json({ ok: false, error: msg.charAt(0).toUpperCase() + msg.slice(1) }, { status: 400 })
      }
      return serverError(error)
    }
    const paid = data as { already?: boolean; finalTotal?: number; amountPaid?: number; changeAmount?: number; paymentMethodName?: string; invoiceNum?: string }
    if (!paid.already) {
      await logAuditServer(session, 'payment', {
        table:       body.tableNum,
        order_id:    orderId,
        invoice:     paid.invoiceNum,
        total:       paid.finalTotal,
        amount_paid: paid.amountPaid,
        change:      paid.changeAmount,
        method:      paid.paymentMethodName,
      }, orderId)
    }
    return NextResponse.json(data)
  } catch (err: unknown) {
    return serverError(err)
  }
}

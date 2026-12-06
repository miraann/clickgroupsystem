import { NextRequest, NextResponse } from 'next/server'
import { serverError } from '@/lib/api-auth'
import { logAuditServer } from '@/lib/logAudit.server'
import { requirePermission, requireModule, staffNameFor, OWNER_ONLY } from '@/lib/permissions/server'
import { rateLimit } from '@/lib/rate-limit'
import { serviceClient } from '@/lib/supabase/service'

export const runtime = 'nodejs'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const str = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null)

type Action = 'add' | 'pay' | 'delete'
const PERM: Record<Action, string> = { add: 'finance.pay_later', pay: 'finance.pay_later', delete: OWNER_ONLY }

// Pay-later debts: add one by hand, take a payment, or delete (owner only).
export async function POST(req: NextRequest) {
  if (!(await rateLimit(req, 'pay-later', 30))) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
  }
  try {
    const body = (await req.json()) as Record<string, unknown> & { action?: Action; restaurantId?: string }
    const action = body.action
    if (!action || !(action in PERM)) return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
    const { session, error: authErr } = await requirePermission(PERM[action], body.restaurantId)
    if (authErr) return authErr
    const modErr = await requireModule(session.rid, 'pay_later')
    if (modErr) return modErr

    const sb = serviceClient()
    const by = await staffNameFor(session)

    if (action === 'add') {
      const name = str(body.customerName, 120)
      const amount = Number(body.amount)
      if (!name || !Number.isFinite(amount) || amount <= 0 || amount > 1e12) {
        return NextResponse.json({ error: 'Enter a name and a valid amount' }, { status: 400 })
      }
      const due = typeof body.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.dueDate) ? body.dueDate : null
      const { data, error } = await sb
        .from('pay_later')
        .insert({
          restaurant_id: session.rid,
          customer_name: name,
          customer_phone: str(body.customerPhone, 40),
          order_ref: str(body.orderRef, 40),
          table_num: str(body.tableNum, 20),
          original_amount: amount,
          paid_amount: 0,
          due_date: due,
          note: str(body.note, 500),
          status: 'pending',
          created_by: by,
        })
        .select()
        .single()
      if (error) return serverError(error)
      await logAuditServer(session, 'add', { entity: 'pay_later', customer: name, amount }, data.id as string)
      return NextResponse.json({ record: data })
    }

    const id = body.id
    if (typeof id !== 'string' || !UUID_RE.test(id))
      return NextResponse.json({ error: 'Invalid request' }, { status: 400 })

    if (action === 'pay') {
      const amount = Number(body.amount)
      if (!Number.isFinite(amount) || amount <= 0)
        return NextResponse.json({ error: 'Enter a valid amount' }, { status: 400 })
      const { data, error } = await sb.rpc('pos_pay_later_pay', {
        p_restaurant_id: session.rid,
        p_id: id,
        p_amount: amount,
        p_method: str(body.method, 60) ?? 'Cash',
        p_note: str(body.note, 500),
        p_by: by,
      })
      if (error) {
        if (error.code === '22023')
          return NextResponse.json({ error: error.message.replace(/^pay later: /, '') }, { status: 400 })
        return serverError(error)
      }
      const r = data as {
        record: { customer_name: string; paid_amount: number; original_amount: number; status: string }
        payment_id: string
      }
      await logAuditServer(
        session,
        'edit',
        {
          entity: 'pay_later_payment',
          customer: r.record.customer_name,
          amount,
          paid: r.record.paid_amount,
          total: r.record.original_amount,
          status: r.record.status,
        },
        id,
      )
      return NextResponse.json({ record: r.record, paymentId: r.payment_id })
    }

    // delete (owner)
    const { data, error } = await sb
      .from('pay_later')
      .delete()
      .eq('id', id)
      .eq('restaurant_id', session.rid)
      .select('customer_name, original_amount, paid_amount')
      .maybeSingle()
    if (error) return serverError(error)
    if (!data) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    await logAuditServer(
      session,
      'delete',
      {
        entity: 'pay_later',
        customer: data.customer_name,
        amount: data.original_amount,
        paid: data.paid_amount,
      },
      id,
    )
    return NextResponse.json({ ok: true })
  } catch (e) {
    return serverError(e)
  }
}

import { NextRequest, NextResponse } from 'next/server'
import { serverError } from '@/lib/api-auth'
import { logAuditServer } from '@/lib/logAudit.server'
import { requirePermission, requireModule, staffNameFor } from '@/lib/permissions/server'
import { rateLimit } from '@/lib/rate-limit'
import { serviceClient } from '@/lib/supabase/service'

export const runtime = 'nodejs'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type Action = 'void' | 'price' | 'discount' | 'transfer' | 'cancel_delivery'

const PERM: Record<Action, string> = {
  void: 'dashboard.void',
  price: 'dashboard.price',
  discount: 'dashboard.item_discount',
  transfer: 'dashboard.transfer',
  cancel_delivery: 'delivery',
}

interface Body {
  restaurantId?: string
  action?: Action
  itemId?: string
  orderId?: string
  reason?: string
  price?: number
  toTable?: number
}

// Changes to lines already sent to the kitchen. Each one needs its own role
// permission and is recorded with the person from the session.
export async function POST(req: NextRequest) {
  if (!(await rateLimit(req, 'orders/items', 60))) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
  }
  try {
    const body = (await req.json()) as Body
    const action = body.action
    if (!action || !(action in PERM)) {
      return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
    }
    const { session, error: authErr } = await requirePermission(PERM[action], body.restaurantId)
    if (authErr) return authErr

    const id = action === 'cancel_delivery' ? body.orderId : body.itemId
    if (typeof id !== 'string' || !UUID_RE.test(id)) {
      return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
    }

    const sb = serviceClient()
    const by = await staffNameFor(session)
    const fail = (error: { code?: string; message: string }) =>
      error.code === '22023'
        ? NextResponse.json({ error: error.message.replace(/^order: /, '') }, { status: 400 })
        : serverError(error)

    switch (action) {
      case 'void': {
        const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 300) : ''
        if (!reason) return NextResponse.json({ error: 'A reason is required.' }, { status: 400 })
        const { data, error } = await sb.rpc('pos_void_item', {
          p_restaurant_id: session.rid,
          p_item_id: id,
          p_reason: reason,
          p_by: by,
        })
        if (error) return fail(error)
        const r = data as {
          already: boolean
          item_name: string
          qty: number
          price: number
          table: string
          order_closed: boolean
        }
        if (!r.already) {
          await logAuditServer(
            session,
            'void_item',
            {
              item_name: r.item_name,
              qty: r.qty,
              price: r.price,
              reason,
              table: r.table,
            },
            id,
          )
        }
        return NextResponse.json({ ok: true, orderClosed: r.order_closed })
      }

      case 'price':
      case 'discount': {
        const price = Number(body.price)
        if (!Number.isFinite(price) || price < 0) {
          return NextResponse.json({ error: 'Invalid price' }, { status: 400 })
        }
        const { data, error } = await sb.rpc('pos_set_item_price', {
          p_restaurant_id: session.rid,
          p_item_id: id,
          p_price: price,
          p_not_above: action === 'discount',
        })
        if (error) return fail(error)
        const r = data as { item_name: string; qty: number; old_price: number; new_price: number; table: string }
        await logAuditServer(
          session,
          action === 'discount' ? 'apply_discount' : 'edit_price',
          action === 'discount'
            ? {
                item_name: r.item_name,
                qty: r.qty,
                original_price: r.old_price,
                discounted_price: r.new_price,
                table: r.table,
              }
            : { item_name: r.item_name, qty: r.qty, old_price: r.old_price, new_price: r.new_price, table: r.table },
          id,
        )
        return NextResponse.json({ ok: true, price: r.new_price })
      }

      case 'transfer': {
        const toTable = Number(body.toTable)
        if (!Number.isInteger(toTable) || toTable < 1) {
          return NextResponse.json({ error: 'Invalid table' }, { status: 400 })
        }
        const { data, error } = await sb.rpc('pos_transfer_item', {
          p_restaurant_id: session.rid,
          p_item_id: id,
          p_to_table: toTable,
        })
        if (error) return fail(error)
        const r = data as { item_name: string; qty: number; from_table: string; to_table: string }
        await logAuditServer(
          session,
          'transfer_item',
          {
            item_name: r.item_name,
            qty: r.qty,
            from_table: r.from_table,
            to_table: r.to_table,
          },
          id,
        )
        return NextResponse.json({ ok: true })
      }

      case 'cancel_delivery': {
        const modErr = await requireModule(session.rid, 'delivery')
        if (modErr) return modErr
        const { data, error } = await sb.rpc('pos_void_delivery_items', {
          p_restaurant_id: session.rid,
          p_order_id: id,
          p_by: by,
        })
        if (error) return fail(error)
        return NextResponse.json({ ok: true, voided: data as number })
      }
    }
  } catch (e) {
    return serverError(e)
  }
}

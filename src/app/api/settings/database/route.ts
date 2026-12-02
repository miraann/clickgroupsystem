import { NextRequest, NextResponse } from 'next/server'
import { serverError } from '@/lib/api-auth'
import { verifySecret } from '@/lib/crypto'
import { logAuditServer } from '@/lib/logAudit.server'
import { requirePermission, OWNER_ONLY } from '@/lib/permissions/server'
import type { RestaurantSession } from '@/lib/session'
import { serviceClient } from '@/lib/supabase/service'

// Backup / restore / retention wipe / GDPR delete. Owner session required
// (enforced here, not just the client `ownerOnly` flag). The catastrophic action
// — deleting all customer PII — also re-verifies the owner PIN server-side.

const EXPORT_TABLES = [
  'menu_categories',
  'menu_items',
  'staff',
  'tables',
  'table_groups',
  'customers',
  'members',
  'reservations',
  'discounts',
  'payment_methods',
  'surcharges',
  'void_reasons',
  'kitchen_notes',
  'customer_feedback',
  'delivery_zones',
  'inventory_categories',
  'inventory_items',
]
const GDPR_TABLES = ['customers', 'members', 'reservations', 'customer_feedback']

export async function POST(req: NextRequest) {
  try {
    const { session, error } = await requirePermission(OWNER_ONLY)
    if (error) return error

    const body = (await req.json()) as {
      action?: 'export' | 'wipe-orders' | 'gdpr-delete' | 'restore'
      pin?: string
      retention_days?: number
    }
    const sb = serviceClient()

    switch (body.action) {
      case 'export': {
        const result: Record<string, unknown[]> = {}
        const { data: orders } = await sb.from('orders').select('*, order_items(*)').eq('restaurant_id', session.rid)
        result.orders = orders ?? []
        await Promise.all(
          EXPORT_TABLES.map(async table => {
            const { data } = await sb.from(table).select('*').eq('restaurant_id', session.rid)
            result[table] = data ?? []
          }),
        )
        await logAuditServer(session, 'print', { entity: 'db_export' })
        return NextResponse.json({ exported_at: new Date().toISOString(), restaurant_id: session.rid, tables: result })
      }

      case 'wipe-orders': {
        const days = Number(body.retention_days)
        if (!Number.isFinite(days) || days < 1) {
          return NextResponse.json({ error: 'retention_days must be a positive number.' }, { status: 400 })
        }
        const cutoff = new Date()
        cutoff.setDate(cutoff.getDate() - days)
        const { count, error: delErr } = await sb
          .from('orders')
          .delete({ count: 'exact' })
          .eq('restaurant_id', session.rid)
          .in('status', ['completed', 'cancelled', 'void'])
          .lt('created_at', cutoff.toISOString())
        if (delErr) return serverError(delErr)
        await logAuditServer(session, 'delete', { entity: 'orders_retention', days, deleted: count ?? 0 })
        return NextResponse.json({ deleted: count ?? 0 })
      }

      case 'gdpr-delete': {
        if (!(await verifyOwnerPin(session, body.pin))) {
          return NextResponse.json({ error: 'Incorrect owner PIN.' }, { status: 403 })
        }
        await Promise.all(GDPR_TABLES.map(t => sb.from(t).delete().eq('restaurant_id', session.rid)))
        await logAuditServer(session, 'delete', { entity: 'gdpr_customer_data' })
        return NextResponse.json({ ok: true })
      }

      case 'restore':
        return NextResponse.json(
          { error: 'Restore is temporarily unavailable.', code: 'restore_unavailable' },
          { status: 400 },
        )

      default:
        return NextResponse.json({ error: 'Unknown action.' }, { status: 400 })
    }
  } catch (e) {
    return serverError(e)
  }
}

async function verifyOwnerPin(session: RestaurantSession, pin: string | undefined): Promise<boolean> {
  if (!pin || !/^\d{4,8}$/.test(pin)) return false
  const { data: secret } = await serviceClient()
    .from('restaurant_secrets')
    .select('owner_pin_hash')
    .eq('restaurant_id', session.rid)
    .maybeSingle()
  const hash = secret?.owner_pin_hash as string | undefined
  return !!hash && verifySecret(pin, hash)
}

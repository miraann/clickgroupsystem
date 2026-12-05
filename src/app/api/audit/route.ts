import { NextRequest, NextResponse } from 'next/server'
import { requireRestaurant, serverError } from '@/lib/api-auth'
import type { AuditAction } from '@/lib/logAudit'
import { logAuditServer } from '@/lib/logAudit.server'
import { rateLimit } from '@/lib/rate-limit'

// Activity entries sent by the dashboard. The person comes from the session.
// Payments and public events are recorded by their own server code, not here.
const CLIENT_ACTIONS: ReadonlySet<AuditAction> = new Set<AuditAction>([
  'add',
  'edit',
  'delete',
  'toggle',
  'update_settings',
  'print',
  'void_item',
  'edit_price',
  'apply_discount',
  'transfer_item',
  'send_to_kitchen',
  'print_bill',
  'pay_later',
  'kds_cooking',
  'kds_ready',
  'delivery_confirmed',
  'delivery_out',
  'delivery_delivered',
  'delivery_cancelled',
  'pending_approved',
  'pending_declined',
])
const MAX_METADATA_CHARS = 4000

export async function POST(req: NextRequest) {
  if (!(await rateLimit(req, 'audit', 120))) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
  }
  try {
    const { restaurantId, action, metadata, entityId } = (await req.json()) as {
      restaurantId?: string
      action?: string
      metadata?: Record<string, unknown>
      entityId?: string | null
    }
    const { session, error } = await requireRestaurant(restaurantId)
    if (error) return error

    if (!action || !CLIENT_ACTIONS.has(action as AuditAction)) {
      return NextResponse.json({ error: 'Unknown action' }, { status: 400 })
    }
    const meta = metadata && typeof metadata === 'object' && !Array.isArray(metadata) ? metadata : {}
    if (JSON.stringify(meta).length > MAX_METADATA_CHARS) {
      return NextResponse.json({ error: 'Too much detail' }, { status: 413 })
    }
    const entity = typeof entityId === 'string' ? entityId.slice(0, 100) : undefined

    await logAuditServer(session, action as AuditAction, meta, entity)
    return NextResponse.json({ ok: true })
  } catch (e) {
    return serverError(e)
  }
}

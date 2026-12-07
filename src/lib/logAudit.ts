export type AuditAction =
  // Generic CRUD (entity specified in metadata.entity)
  | 'add'
  | 'edit'
  | 'delete'
  | 'toggle'
  | 'update_settings'
  | 'print'
  // Order-specific
  | 'void_item'
  | 'edit_price'
  | 'apply_discount'
  | 'transfer_item'
  | 'send_to_kitchen'
  | 'payment'
  | 'print_bill'
  | 'pay_later'
  // End of the business day (backup file saved on the device)
  | 'close_day'
  | 'restore_backup'
  // KDS
  | 'kds_cooking'
  | 'kds_ready'
  // Delivery
  | 'delivery_confirmed'
  | 'delivery_out'
  | 'delivery_delivered'
  | 'delivery_paid'
  | 'delivery_cancelled'
  // Pending orders (guest / QR)
  | 'pending_approved'
  | 'pending_declined'
  // Public-facing events (no staff session)
  | 'guest_order'
  | 'waiter_call'
  | 'delivery_order'

/**
 * Records an activity entry. The server fills in who did it from the signed
 * session. Fire-and-forget — never blocks the user's action.
 */
export function logAudit(
  restaurantId: string,
  action: AuditAction,
  metadata: Record<string, unknown> = {},
  entityId?: string,
) {
  if (typeof window === 'undefined') return
  fetch('/api/audit', {
    method:    'POST',
    headers:   { 'Content-Type': 'application/json' },
    body:      JSON.stringify({ restaurantId, action, metadata, entityId: entityId ?? null }),
    keepalive: true,
  }).catch(() => {})
}

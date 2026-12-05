// Changes to sent order lines go through the server, which checks the role
// and records who did it.

export type OrderItemAction =
  | { action: 'void'; itemId: string; reason: string }
  | { action: 'price' | 'discount'; itemId: string; price: number }
  | { action: 'transfer'; itemId: string; toTable: number }
  | { action: 'cancel_delivery'; orderId: string }

export type OrderActionResult =
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; error: string }

export async function postOrderAction(
  path: string,
  body: Record<string, unknown>,
): Promise<OrderActionResult> {
  try {
    const res = await fetch(path, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify(body),
    })
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>
    if (!res.ok) return { ok: false, error: typeof data.error === 'string' ? data.error : 'Something went wrong' }
    return { ok: true, data }
  } catch {
    return { ok: false, error: 'No connection. Please try again.' }
  }
}

export function orderItemAction(restaurantId: string | null, body: OrderItemAction): Promise<OrderActionResult> {
  return postOrderAction('/api/orders/items', { restaurantId, ...body })
}

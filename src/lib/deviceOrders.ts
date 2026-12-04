// Delivery orders placed from this browser, per restaurant: the order-status
// box shows these (last 24 hours, newest first, at most 10).

const TTL_MS = 24 * 3600 * 1000
const MAX = 10

interface Entry {
  id: string
  at: number
}

const storageKey = (restaurantId: string) => `cg_delivery_orders_${restaurantId}`

function load(restaurantId: string): Entry[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(storageKey(restaurantId)) ?? '[]')
    if (!Array.isArray(raw)) return []
    const now = Date.now()
    return raw.filter(
      (e): e is Entry => !!e && typeof e.id === 'string' && typeof e.at === 'number' && now - e.at < TTL_MS,
    )
  } catch {
    return []
  }
}

/** Order ids placed from this browser for the restaurant, newest first. */
export function deviceOrderIds(restaurantId: string): string[] {
  return load(restaurantId).map(e => e.id)
}

/** Remember an order placed from this browser. */
export function rememberDeviceOrder(restaurantId: string, orderId: string): void {
  try {
    const rest = load(restaurantId).filter(e => e.id !== orderId)
    localStorage.setItem(
      storageKey(restaurantId),
      JSON.stringify([{ id: orderId, at: Date.now() }, ...rest].slice(0, MAX)),
    )
  } catch {
    /* storage full or blocked: tracking just won't list this order */
  }
}

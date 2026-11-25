// Bill arithmetic shared by the payment screen (what the cashier and the
// customer display see) and /api/payment/finalize (which recomputes the
// amounts server-side before saving the invoice). Both sides must agree to the
// cent, so they call the same functions.

/** `pct` percent of `amount`, rounded to cents. */
export function percentOf(amount: number, pct: number): number {
  return Math.round(amount * pct) / 100
}

/** A discount on `subtotal`: a percentage of it, or a fixed amount that can't exceed it. */
export function discountOn(subtotal: number, type: string, value: number): number {
  return type === 'percentage' ? percentOf(subtotal, value) : Math.min(value, subtotal)
}

/** A surcharge on `subtotal`: a percentage of it, or a fixed amount. */
export function surchargeOn(subtotal: number, type: string, value: number): number {
  return type === 'percentage' ? percentOf(subtotal, value) : value
}

/** What the customer pays: never below zero. */
export function billTotal(subtotal: number, discount: number, surcharge: number, tip: number): number {
  return Math.max(0, subtotal - discount + surcharge + tip)
}

/** Sum of price × qty over order item rows; a missing price counts as 0, a missing qty as 1. */
export function orderSubtotal(items: { item_price: number | null; qty: number | null }[]): number {
  return items.reduce((sum, i) => sum + (i.item_price ?? 0) * (i.qty ?? 1), 0)
}

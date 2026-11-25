import { printViaRoute } from '@/lib/sendToPrinter'

interface KitchenTicketParams {
  restaurantId: string
  tableNum:     string
  orderNum?:    string | null
  items:        { name: string; qty: number; note?: string | null }[]
  note?:        string | null
  /** Staff name who sent the order — printed on the ticket so the kitchen knows who rang it in. */
  sentBy?:      string | null
}

// Fetches the ESC/POS bytes for a kitchen ticket and prints them silently.
// Resolves on success; throws with a readable message when no printer path
// worked — the caller (print queue) records that as a failed job.
export async function printKitchenTicket(params: KitchenTicketParams): Promise<void> {
  const now     = new Date()
  const timeStr = now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })
  const dateStr = now.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' })

  await printViaRoute('/api/print/kitchen', { ...params, timeStr, dateStr }, 'Kitchen printer is not set up')
}

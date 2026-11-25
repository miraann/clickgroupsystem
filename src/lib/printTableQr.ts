import { printViaRoute } from '@/lib/sendToPrinter'

// Print a table's digital-menu QR to the Receipt / Cashier printer.
// Mirrors printReceiptBytes: POST the job, then hand the ESC/POS bytes to
// whatever transport the current runtime has (Electron / Android / WebUSB).
export async function printTableQr(
  restaurantId: string,
  tableNumber: string,
  url: string,
  tableName?: string | null,
): Promise<void> {
  await printViaRoute(
    '/api/print/table-qr',
    { restaurantId, tableNumber, tableName: tableName ?? null, url },
    'Receipt printer is not set up',
  )
}

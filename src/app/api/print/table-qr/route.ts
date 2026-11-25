import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { escpos, cmd, enc, concat } from '@/lib/escpos/commands'
import { pickPrinter, activePrinters } from '@/lib/printerPurpose'
import { buildQrBitmap } from '@/lib/escpos/qr'
import { printJobResponse, printErrorResponse } from '@/lib/printJobResponse'
import { requireRestaurant } from '@/lib/api-auth'
import { rateLimit } from '@/lib/rate-limit'

export const runtime = 'nodejs'

// Prints a table's digital-menu QR to the Receipt / Cashier printer.
// Service role: tenant RLS (20260829_02) hides `printers` / `restaurants`
// from the anon key. Server-only, gated by rateLimit + requireRestaurant (session-bound).
const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  { auth: { persistSession: false } }
)

export async function POST(req: NextRequest) {
  if (!(await rateLimit(req, 'print/table-qr', 20))) {
    return NextResponse.json({ ok: false, error: 'Too many requests' }, { status: 429 })
  }
  try {
    const body = await req.json() as {
      restaurantId: string
      tableNumber:  string
      tableName?:   string | null
      url:          string
    }
    const { restaurantId, tableNumber, url } = body
    const tableName = (body.tableName ?? '').trim()
    if (!restaurantId || !url) {
      return NextResponse.json({ ok: false, error: 'Missing restaurantId or url' }, { status: 400 })
    }

    const { error: authError } = await requireRestaurant(restaurantId)
    if (authError) return authError

    const [{ data: printerRows }, { data: rest }] = await Promise.all([
      activePrinters(supabase, restaurantId),
      supabase.from('restaurants').select('name').eq('id', restaurantId).maybeSingle(),
    ])

    const printer = pickPrinter(printerRows, ['receipt'])
    if (!printer) {
      return NextResponse.json(
        { ok: false, error: 'No active receipt printer configured. Add one in Settings → Device → Printers.' },
        { status: 404 }
      )
    }

    const p = printer as { name: string; connection_type: string; ip_address?: string; port?: number; bt_address?: string; paper_width?: number }
    const paperWidth = p.paper_width ?? 80
    const shopName = (rest as { name?: string } | null)?.name || 'Restaurant'

    // A large, centered QR — ~70% of the paper width so it scans easily off a ticket.
    const qrBitmap = buildQrBitmap(url, paperWidth, 0.70, 3)
    if (!qrBitmap) {
      return NextResponse.json({ ok: false, error: 'Could not render the QR code' }, { status: 500 })
    }

    const parts: Uint8Array[] = [
      escpos.init(),
      escpos.alignCenter(),
      escpos.boldOn(), escpos.doubleHeight(),
      enc(shopName + '\n'),
      escpos.normalSize(), escpos.boldOff(),
      escpos.feed(1),
      qrBitmap,
      cmd(0x0a),
      escpos.boldOn(), escpos.doubleSize(),
      enc((tableNumber ? `TABLE ${tableNumber}` : 'MENU') + '\n'),
      escpos.normalSize(),
    ]
    if (tableName) parts.push(escpos.doubleHeight(), enc(tableName + '\n'), escpos.normalSize())
    parts.push(
      escpos.boldOff(),
      enc('Scan the QR to view the menu & order\n'),
      escpos.feed(4),
      escpos.cut(),
    )
    const bytes = concat(...parts)

    return printJobResponse(bytes, p)
  } catch (err: unknown) {
    return printErrorResponse(err)
  }
}

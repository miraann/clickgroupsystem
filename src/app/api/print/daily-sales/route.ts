import { NextRequest, NextResponse } from 'next/server'
import { requireRestaurant } from '@/lib/api-auth'
import { buildDailySalesReportBytes, DailySalesReportPayload } from '@/lib/escpos'
import { pickPrinter, activePrinters } from '@/lib/printerPurpose'
import { printJobResponse, printErrorResponse } from '@/lib/printJobResponse'
import { rateLimit } from '@/lib/rate-limit'
import { serviceClient } from '@/lib/supabase/service'

export const runtime = 'nodejs'

// Service role: tenant RLS (migration 20260829_02) hides `printers`,
// `receipt_settings` and `restaurants` from the anon key. Server-only
// route, gated by rateLimit + requireRestaurant (session-bound).
const supabase = serviceClient()

export async function POST(req: NextRequest) {
  if (!(await rateLimit(req, 'print/daily-sales', 10))) {
    return NextResponse.json({ ok: false, error: 'Too many requests' }, { status: 429 })
  }
  try {
    const body = (await req.json()) as { restaurantId: string } & Omit<
      DailySalesReportPayload,
      'restaurantName' | 'currencySymbol' | 'paperWidth'
    >

    const { restaurantId } = body
    const { error: authError } = await requireRestaurant(restaurantId)
    if (authError) return authError

    const { data: printerRows } = await activePrinters(supabase, restaurantId)

    // A dedicated "Daily Sales" printer if one is set, else the receipt printer.
    const printer = pickPrinter(printerRows, ['report', 'receipt'])

    if (!printer) {
      return NextResponse.json(
        {
          ok: false,
          error: 'No active Daily Sales / Receipt printer configured. Add one in Settings → Device → Printers.',
        },
        { status: 404 },
      )
    }

    const [{ data: rs }, { data: rest }, { data: currency }] = await Promise.all([
      supabase
        .from('receipt_settings')
        .select('shop_name, currency_symbol, language')
        .eq('restaurant_id', restaurantId)
        .maybeSingle(),
      supabase.from('restaurants').select('name').eq('id', restaurantId).maybeSingle(),
      supabase
        .from('currencies')
        .select('symbol, decimal_places')
        .eq('restaurant_id', restaurantId)
        .eq('is_default', true)
        .maybeSingle(),
    ])

    const p = printer as {
      name: string
      connection_type: string
      ip_address?: string
      port?: number
      bt_address?: string
      paper_width?: number
    }
    const paperWidth = p.paper_width ?? 80

    const payload: DailySalesReportPayload = {
      ...body,
      restaurantName: (rs?.shop_name as string) || (rest as { name?: string } | null)?.name || 'Restaurant',
      // Same source of truth as the rest of the app (useDefaultCurrency) — not
      // the separate receipt_settings.currency_symbol text field, which drifts
      // out of sync whenever the restaurant's default currency changes.
      currencySymbol: (currency?.symbol as string | undefined) || (rs?.currency_symbol as string) || '',
      decimalPlaces: (currency?.decimal_places as number | undefined) ?? 0,
      language: (rs?.language as string) === 'en' ? 'en' : 'ku',
      paperWidth,
    }

    const bytes = await buildDailySalesReportBytes(payload)

    return printJobResponse(bytes, p)
  } catch (err: unknown) {
    return printErrorResponse(err)
  }
}

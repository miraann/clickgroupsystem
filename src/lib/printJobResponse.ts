import { NextResponse } from 'next/server'

interface PrinterTarget {
  name:            string
  connection_type: string
  ip_address?:     string | null
  port?:           number | null
  bt_address?:     string | null
}

/**
 * What every /api/print/* route returns on success: the ESC/POS bytes plus the
 * printer to send them to (the client hands both to sendPrinterBytes). Route-
 * specific fields in `extra` go after the common ones.
 */
export function printJobResponse(bytes: Uint8Array, p: PrinterTarget, extra?: Record<string, unknown>) {
  return NextResponse.json({
    ok:             true,
    bytes:          Buffer.from(bytes).toString('base64'),
    connectionType: p.connection_type,
    printerName:    p.name,
    ipAddress:      p.ip_address ?? null,
    port:           p.port       ?? 9100,
    btAddress:      p.bt_address ?? null,
    ...extra,
  })
}

/** The /api/print/* routes' catch-all error reply. */
export function printErrorResponse(err: unknown) {
  const message = err instanceof Error ? err.message : 'Unknown error'
  return NextResponse.json({ ok: false, error: message }, { status: 500 })
}

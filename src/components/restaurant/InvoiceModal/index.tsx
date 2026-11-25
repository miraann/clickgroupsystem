'use client'
import { X, Printer, Loader2, CheckCircle2, AlertCircle } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useDefaultCurrency } from '@/hooks/useDefaultCurrency'
import { fmtDateNumeric, fmtTime } from '@/lib/format'
import { enqueuePrint } from '@/lib/printQueue'
import { printReceiptBytes } from '@/lib/printReceipt'
import { InvoicePrintTemplate } from './InvoicePrintTemplate'
import { useInvoiceData } from './useInvoiceData'
import type { InvoiceModalProps } from './types'

export default function InvoiceModal({
  mode,
  orderId,
  restaurantId,
  tableNum,
  guests,
  items,
  subtotal,
  discount,
  surcharge,
  tip = 0,
  total,
  paymentMethod,
  paymentMethodType,
  amountPaid,
  changeAmount,
  cashier,
  note,
  customerName,
  customerPhone,
  invoiceNum: invoiceNumProp,
  orderNum: orderNumProp,
  autoPrint = false,
  onClose,
}: InvoiceModalProps) {
  const { formatPrice } = useDefaultCurrency()

  // ── Data ─────────────────────────────────────────────────────
  const { loading, rs, restaurantName, invoiceNum, orderNum, paperWidth } = useInvoiceData({
    restaurantId,
    orderId,
    invoiceNumProp,
    orderNumProp,
  })

  const now = new Date()
  const dateStr = fmtDateNumeric(now)
  const timeStr = fmtTime(now)

  const displayName = rs.shop_name || restaurantName || 'Restaurant'

  // ── Browser print (window.print) ─────────────────────────────
  // Injects the correct paper size as a temporary <style> tag so the
  // browser @page rule matches the physical thermal roll (58mm or 80mm).
  const handlePrint = () => {
    const style = document.createElement('style')
    style.id = '__receipt_page_size__'
    style.textContent = `@page { size: ${paperWidth}mm auto; margin: 2mm; }`
    document.head.appendChild(style)
    window.print()
    setTimeout(() => document.getElementById('__receipt_page_size__')?.remove(), 500)
  }

  // ── ESC/POS hardware print ───────────────────────────────────
  const [printStatus, setPrintStatus] = useState<'idle' | 'sending' | 'ok' | 'error'>('idle')
  const [printError, setPrintError] = useState('')

  const handleHardwarePrint = async (): Promise<boolean> => {
    setPrintStatus('sending')
    setPrintError('')
    const ts = new Date()
    const label = tableNum ? `Receipt · Table ${tableNum}` : 'Receipt'
    const { done } = enqueuePrint({
      kind: 'receipt',
      title: label,
      detail: invoiceNum ? `#${invoiceNum}` : undefined,
      run: () =>
        printReceiptBytes({
          restaurantId,
          tableNum,
          guests,
          invoiceNum,
          orderNum,
          cashier,
          dateStr: fmtDateNumeric(ts),
          timeStr: fmtTime(ts),
          items,
          subtotal,
          discount,
          surcharge,
          tip,
          total,
          paymentMethod,
          paymentMethodType,
          amountPaid,
          change: changeAmount,
          note: note ?? null,
          mode,
          qrUrl: rs.show_qr ? (rs.qr_url ?? null) : null,
        }),
    })

    const ok = await done
    if (ok) {
      setPrintStatus('ok')
      setTimeout(() => setPrintStatus('idle'), 3000)
    } else {
      setPrintError('Printing failed — see the Print Queue on the dashboard')
      setPrintStatus('error')
    }
    return ok
  }

  // Auto-print once data has loaded — silent ESC/POS only, no browser print dialog fallback
  useEffect(() => {
    if (!loading && autoPrint) {
      handleHardwarePrint()
    }
  }, [loading]) // eslint-disable-line react-hooks/exhaustive-deps

  // ── Loading screen ────────────────────────────────────────────
  if (loading)
    return (
      <div className="fixed inset-0 z-[60] bg-black/80 backdrop-blur-sm flex items-center justify-center">
        <Loader2 className="w-8 h-8 text-amber-400 animate-spin" />
      </div>
    )

  // ── Main render ───────────────────────────────────────────────
  return (
    <div className="fixed inset-0 z-[60] bg-black/70 backdrop-blur-sm flex flex-col overflow-hidden">
      {/* ── Sticky action bar — always visible, never scrolls away ── */}
      <div className="shrink-0 flex items-center justify-between px-4 py-3 gap-2 bg-[#080b14] border-b border-white/10">
        <button
          onClick={handlePrint}
          className="flex items-center gap-2 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-sm font-bold active:scale-95 transition-all shadow-lg shadow-amber-500/30"
        >
          <Printer className="w-4 h-4" />
          Print
        </button>

        <div className="flex items-center gap-2">
          <button
            onClick={handleHardwarePrint}
            disabled={printStatus === 'sending'}
            title="ESC/POS direct print via WebUSB (Chrome/Edge)"
            className={`flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-medium transition-all active:scale-95 border disabled:opacity-50 ${
              printStatus === 'ok'
                ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400'
                : printStatus === 'error'
                  ? 'bg-rose-500/15 border-rose-500/30 text-rose-400'
                  : 'bg-white/6 border-white/10 text-white/40 hover:bg-white/10 hover:text-white/60'
            }`}
          >
            {printStatus === 'sending' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : printStatus === 'ok' ? (
              <CheckCircle2 className="w-3.5 h-3.5" />
            ) : printStatus === 'error' ? (
              <AlertCircle className="w-3.5 h-3.5" />
            ) : (
              <Printer className="w-3.5 h-3.5" />
            )}
            {printStatus === 'sending'
              ? 'Sending…'
              : printStatus === 'ok'
                ? 'Sent!'
                : printStatus === 'error'
                  ? 'ESC/POS failed'
                  : 'ESC/POS'}
          </button>
        </div>
      </div>

      {/* ESC/POS error hint */}
      {printStatus === 'error' && printError && (
        <div className="shrink-0 mx-4 mt-2 px-4 py-2.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-rose-400 text-xs space-y-1">
          <p>{printError}</p>
          <p className="text-white/40">
            Use the{' '}
            <button onClick={handlePrint} className="underline text-amber-400 hover:text-amber-300">
              Print
            </button>{' '}
            button above — it sends through the normal Windows printer driver and works with any USB printer.
          </p>
        </div>
      )}

      {/* ── Scrollable receipt area ── */}
      <div className="flex-1 overflow-y-auto">
        <div className="flex flex-col items-center p-4 pb-8">
          <div className="w-full max-w-sm">
            <InvoicePrintTemplate
              mode={mode}
              rs={rs}
              displayName={displayName}
              dateStr={dateStr}
              timeStr={timeStr}
              cashier={cashier}
              tableNum={tableNum}
              guests={guests}
              invoiceNum={invoiceNum}
              orderNum={orderNum}
              customerName={customerName}
              customerPhone={customerPhone}
              paymentMethod={paymentMethod}
              items={items}
              subtotal={subtotal}
              discount={discount}
              surcharge={surcharge}
              tip={tip}
              total={total}
              amountPaid={amountPaid}
              changeAmount={changeAmount}
              note={note}
              formatPrice={formatPrice}
            />
          </div>

          {/* ── Big finger-friendly Done button, centered below the receipt ── */}
          <button
            onClick={onClose}
            className="mt-8 w-full max-w-sm flex items-center justify-center gap-3 px-8 py-5 rounded-2xl bg-orange-500 hover:bg-orange-600 text-white text-xl font-extrabold active:scale-95 transition-all shadow-xl shadow-orange-500/40"
          >
            <X className="w-6 h-6" />
            Done
          </button>
        </div>
      </div>
    </div>
  )
}

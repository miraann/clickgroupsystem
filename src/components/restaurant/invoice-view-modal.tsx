'use client'
import { X, Printer, Loader2, ImageIcon, CheckCircle2, AlertCircle } from 'lucide-react'
import { useState, useEffect } from 'react'
import { useDefaultCurrency } from '@/hooks/useDefaultCurrency'
import { KU } from '@/lib/escpos/kurdish'
import { fmtDateNumeric, fmtTime } from '@/lib/format'
import { useLanguage } from '@/lib/i18n/LanguageContext'
import { pickPrinter, activePrinters } from '@/lib/printerPurpose'
import { enqueuePrint } from '@/lib/printQueue'
import { printReceiptBytes, reprintBodyFromInvoice } from '@/lib/printReceipt'
import { ERR_IP_NEEDS_APP } from '@/lib/sendToPrinter'
import { createClient } from '@/lib/supabase/client'
import { cn } from '@/lib/utils'

interface StoredInvoice {
  id: string
  invoice_num: string
  order_num: string | null
  table_num: string | null
  guests: number
  cashier: string | null
  payment_method: string | null
  items: Array<{ name: string; price: number; qty: number; isDeliveryFee?: boolean }> | null
  subtotal: number
  discount: number
  total: number
  amount_paid: number
  change_amount: number
  created_at: string
  customer_name?: string | null
  customer_phone?: string | null
}

// The preview follows the printed receipt's language (receipt_settings.language,
// same rule as /api/print/receipt: anything but 'en' prints Kurdish) and is
// laid out in that direction, not the page's — Kurdish reuses the thermal labels.
const RECEIPT_LABELS = {
  en: {
    invoiceNo: 'Invoice No.',
    employee: 'Employee',
    cashier: 'Cashier',
    table: 'Table',
    guests: 'guests',
    customer: 'Customer',
    phone: 'Phone',
    paymentMethod: 'Payment Method',
    item: 'Item',
    qty: 'Qty',
    price: 'Price',
    subtotal: 'Subtotal',
    deliveryFee: 'Delivery Fee',
    discount: 'Discount',
    total: 'Total',
    paid: 'Paid',
    change: 'Change',
    totalAmount: 'Total Amount',
    delivery: 'Delivery',
    takeout: 'Takeout',
  },
  ku: {
    invoiceNo: KU.invoiceNo,
    employee: KU.employee,
    cashier: KU.cashier,
    table: 'مێز',
    guests: 'کەس',
    customer: 'کڕیار',
    phone: 'تەلەفۆن',
    paymentMethod: KU.paymentMethod,
    item: KU.item,
    qty: KU.qty,
    price: KU.price,
    subtotal: KU.subtotal,
    deliveryFee: 'کرێی گەیاندن',
    discount: KU.discount,
    total: KU.total,
    paid: KU.amountTendered,
    change: KU.change,
    totalAmount: KU.totalAmount,
    delivery: 'گەیاندن',
    takeout: 'بردن',
  },
}

interface ReceiptSettings {
  language: 'en' | 'ku'
  shop_name: string | null
  logo_url: string | null
  phone: string | null
  address: string | null
  thank_you_msg: string | null
  currency_symbol: string
  show_qr: boolean
  qr_url: string | null
  show_logo: boolean
  show_address: boolean
  show_phone: boolean
}

interface Props {
  invoice: StoredInvoice
  restaurantId: string
  /** How many times Print Receipt was hit for this order before it was paid — fraud-monitoring signal. */
  printCount?: number
  /** Who printed it and when, one entry per click. */
  printTimes?: { at: string; by: string }[]
  /**
   * 'payment' (default 'receipt') matches the post-payment receipt printed
   * from the order screen — no feedback write-in lines, no QR/thank-you
   * footer. Use it for a receipt that's already paid (e.g. delivery
   * "Out for Delivery"), where there's no counter customer to fill those in.
   */
  mode?: 'receipt' | 'payment'
  /** Fire the ESC/POS print immediately once settings have loaded, same as InvoiceModal. */
  autoPrint?: boolean
  onClose: () => void
}

export default function InvoiceViewModal({
  invoice,
  restaurantId,
  printCount = 0,
  printTimes = [],
  mode = 'receipt',
  autoPrint = false,
  onClose,
}: Props) {
  const supabase = createClient()
  const { formatPrice } = useDefaultCurrency()
  const [loading, setLoading] = useState(true)
  const [paperWidth, setPaperWidth] = useState(80)
  const { t } = useLanguage()
  const [rs, setRs] = useState<ReceiptSettings>({
    language: 'ku',
    shop_name: null,
    logo_url: null,
    phone: null,
    address: null,
    thank_you_msg: 'Thank you for your visit!',
    currency_symbol: '$',
    show_qr: true,
    qr_url: null,
    show_logo: true,
    show_address: true,
    show_phone: true,
  })
  const [restaurantName, setRestaurantName] = useState('')
  const [printStatus, setPrintStatus] = useState<'idle' | 'sending' | 'ok' | 'error'>('idle')
  const [printError, setPrintError] = useState('')
  const [fellBack, setFellBack] = useState(false)

  useEffect(() => {
    const load = async () => {
      const [{ data: rest }, { data: rsData }, { data: printerRows }] = await Promise.all([
        supabase.from('restaurants').select('name').eq('id', restaurantId).maybeSingle(),
        supabase.from('receipt_settings').select('*').eq('restaurant_id', restaurantId).maybeSingle(),
        activePrinters(supabase, restaurantId),
      ])
      const printer = pickPrinter(printerRows, ['reprint', 'receipt'])
      if (printer?.paper_width) setPaperWidth(printer.paper_width)
      setRestaurantName(rest?.name ?? '')
      if (rsData) {
        setRs({
          language: rsData.language === 'en' ? 'en' : 'ku',
          shop_name: rsData.shop_name ?? null,
          logo_url: rsData.logo_url ?? null,
          phone: rsData.phone ?? null,
          address: rsData.address ?? null,
          thank_you_msg: rsData.thank_you_msg ?? 'Thank you for your visit!',
          currency_symbol: rsData.currency_symbol ?? '$',
          show_qr: rsData.show_qr ?? true,
          qr_url: rsData.qr_url ?? null,
          show_logo: rsData.show_logo ?? true,
          show_address: rsData.show_address ?? true,
          show_phone: rsData.show_phone ?? true,
        })
      }
      setLoading(false)
    }
    load()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // ── ESC/POS hardware print via the configured Receipt / Cashier printer ──
  const handleHardwarePrint = async (): Promise<boolean> => {
    setPrintStatus('sending')
    setPrintError('')
    setFellBack(false)

    let failure = ''
    const { done } = enqueuePrint({
      kind: 'receipt',
      title: invoice.table_num ? `Receipt · Table ${invoice.table_num}` : 'Receipt',
      detail: invoice.invoice_num ? `#${invoice.invoice_num}` : undefined,
      run: async () => {
        try {
          await printReceiptBytes({ ...reprintBodyFromInvoice(invoice, restaurantId), mode })
        } catch (e) {
          failure = e instanceof Error ? e.message : ''
          throw e
        }
      },
    })

    const ok = await done
    if (ok) {
      setPrintStatus('ok')
      setTimeout(() => setPrintStatus('idle'), 3000)
    } else {
      setPrintError(failure === ERR_IP_NEEDS_APP ? t.ivm_err_ip_browser : failure)
      setPrintStatus('error')
    }
    return ok
  }

  const handlePrintClick = async () => {
    const ok = await handleHardwarePrint()
    if (!ok) {
      setFellBack(true)
      handleBrowserPrint()
    }
  }

  // Auto-print once settings have loaded — silent ESC/POS only, no browser dialog fallback.
  useEffect(() => {
    if (!loading && autoPrint) handleHardwarePrint()
  }, [loading]) // eslint-disable-line react-hooks/exhaustive-deps

  const handleBrowserPrint = () => {
    const marginMm = 2
    const wMm = paperWidth - marginMm * 2
    // Font sizes scale with paper width (58mm→8pt, 80mm→10pt, 104mm→12pt)
    const basePt = Math.max(7, Math.round(paperWidth * 0.105))
    const smPt = Math.max(6, basePt - 1)
    const lgPt = Math.round(basePt * 1.35)
    const xlPt = Math.round(basePt * 1.8)
    const logoSizeMm = Math.round(paperWidth * 0.22)
    const qrSizeMm = Math.round(paperWidth * 0.3)

    const tableLabel =
      invoice.table_num === 'Takeout' || invoice.table_num === 'Delivery'
        ? invoice.table_num
        : invoice.table_num
          ? `Table ${invoice.table_num}`
          : ''
    const guestsStr = invoice.guests > 0 ? ` · ${invoice.guests} guests` : ''

    const logoHtml =
      rs.show_logo && rs.logo_url
        ? `<img src="${rs.logo_url}" style="width:${logoSizeMm}mm;height:${logoSizeMm}mm;border-radius:50%;object-fit:cover;display:block;margin:0 auto 1mm;" />`
        : ''

    const qrHtml =
      rs.show_qr && rs.qr_url
        ? `<hr class="d"/><div style="text-align:center;padding:2mm 0;"><img src="${rs.qr_url}" style="width:${qrSizeMm}mm;height:${qrSizeMm}mm;object-fit:contain;" /></div>`
        : ''

    const customerHtml =
      invoice.customer_name || invoice.customer_phone
        ? `
      <hr class="d"/>
      <div style="padding:1.5mm 0;">
        ${invoice.customer_name ? `<div class="row"><span class="b">Customer</span><span class="xb">${invoice.customer_name}</span></div>` : ''}
        ${invoice.customer_phone ? `<div class="row" style="margin-top:.5mm;"><span class="b">Phone</span><span class="xb">${invoice.customer_phone}</span></div>` : ''}
      </div>`
        : ''

    const allItems = invoice.items ?? []
    const regularItems = allItems.filter(it => !it.isDeliveryFee)
    const deliveryFeeItem = allItems.find(it => it.isDeliveryFee)
    const printDeliveryFee = deliveryFeeItem ? deliveryFeeItem.price : 0

    const itemRows = regularItems
      .map(
        item => `
      <tr>
        <td style="padding:1mm 0;font-weight:700;">${item.name}</td>
        <td style="padding:1mm 0;text-align:center;font-weight:700;">${item.qty}</td>
        <td style="padding:1mm 0;text-align:right;font-weight:700;">${formatPrice(item.price * item.qty)}</td>
      </tr>`,
      )
      .join('')

    const origin = typeof window !== 'undefined' ? window.location.origin : ''
    const html = `<!DOCTYPE html><html><head><meta charset="UTF-8">
<style>
  @font-face { font-family:'KurdishFont'; src:url('${origin}/font/kurdish.ttf') format('truetype'); font-weight:normal; font-style:normal; }
  @page { size: ${paperWidth}mm auto; margin: ${marginMm}mm; }
  *  { box-sizing:border-box; margin:0; padding:0; }
  body { font-family:'Courier New',Courier,monospace; font-size:${basePt}pt; width:${wMm}mm; color:#000; background:#fff; -webkit-print-color-adjust:exact; print-color-adjust:exact; }
  .rest-name { font-family:'KurdishFont','Courier New',Courier,monospace; }
  .d  { border:none; border-top:1px dashed #888; margin:0; }
  .row{ display:flex; justify-content:space-between; align-items:baseline; }
  .b  { font-weight:700; }
  .xb { font-weight:800; }
  .c  { text-align:center; }
  .r  { text-align:right; }
  .sm { font-size:${smPt}pt; }
  .lg { font-size:${lgPt}pt; }
  .xl { font-size:${xlPt}pt; }
  .sec{ padding:1.5mm 0; }
  table { width:100%; border-collapse:collapse; }
  thead th { font-weight:800; border-bottom:1px solid #ccc; padding-bottom:1mm; }
  thead th:first-child{ text-align:left; }
  thead th:nth-child(2){ text-align:center; width:8mm; }
  thead th:last-child  { text-align:right; }
</style></head><body>

<!-- HEADER -->
<div class="sec">
  <div class="row sm">
    <div>
      <div class="xb">${dateStr}</div>
      <div class="xb">${timeStr}</div>
      <div class="b" style="margin-top:1mm;">Cashier</div>
      <div class="xb">${invoice.cashier || '—'}</div>
    </div>
    <div class="c" style="flex:1;padding:0 1mm;">
      ${logoHtml}
      <div class="xb lg rest-name">${name}</div>
      ${rs.show_phone && rs.phone ? `<div class="b">${rs.phone}</div>` : ''}
      ${rs.show_address && rs.address ? `<div class="b">${rs.address}</div>` : ''}
    </div>
    <div class="r sm">
      <div class="b">Invoice No.</div>
      <div class="xb">${invoice.invoice_num}</div>
      <div class="b" style="margin-top:1mm;">Employee</div>
      <div class="xb">${invoice.cashier || '—'}</div>
    </div>
  </div>
</div>

<hr class="d"/>

<!-- ORDER INFO -->
<div class="sec sm">
  <div class="row">
    <span class="xb">${tableLabel}${guestsStr}</span>
    ${invoice.order_num ? `<span class="b">${invoice.order_num}</span>` : ''}
  </div>
</div>

${customerHtml}

<hr class="d"/>

<!-- PAYMENT METHOD -->
<div class="sec c">
  <div class="sm b">Payment Method</div>
  <div class="xb lg">${invoice.payment_method || '—'}</div>
</div>

<hr class="d"/>

<!-- ITEMS -->
<div class="sec">
  <table>
    <thead><tr><th>Item</th><th>Qty</th><th style="text-align:right;">Price</th></tr></thead>
    <tbody>${itemRows}</tbody>
  </table>
</div>

<hr class="d"/>

<!-- TOTALS -->
<div class="sec">
  <div class="row b" style="margin-bottom:.5mm;"><span>Subtotal</span><span>${formatPrice(Number(invoice.subtotal))}</span></div>
  ${printDeliveryFee > 0 ? `<div class="row b" style="margin-bottom:.5mm;"><span>Delivery Fee</span><span>+${formatPrice(printDeliveryFee)}</span></div>` : ''}
  ${Number(invoice.discount) > 0 ? `<div class="row b" style="margin-bottom:.5mm;"><span>Discount</span><span>-${formatPrice(Number(invoice.discount))}</span></div>` : ''}
  <div class="row xb lg" style="border-top:1px solid #999;padding-top:1mm;"><span>Total</span><span>${formatPrice(Number(invoice.total))}</span></div>
  ${
    Number(invoice.amount_paid) > 0 && Number(invoice.amount_paid) > Number(invoice.total)
      ? `
    <div class="row b" style="margin-top:.5mm;"><span>Paid</span><span>${formatPrice(Number(invoice.amount_paid))}</span></div>
    <div class="row b"><span>Change</span><span>${formatPrice(Number(invoice.change_amount))}</span></div>`
      : ''
  }
</div>

<!-- BIG TOTAL BOX -->
<div style="border:1px solid #ddd;border-radius:2mm;padding:2mm;text-align:center;margin-bottom:2mm;">
  <div class="sm b">Total Amount</div>
  <div class="xb xl">${formatPrice(Number(invoice.total))}</div>
</div>

${qrHtml}

<!-- FOOTER -->
<hr class="d"/>
<div class="sec c">
  ${rs.thank_you_msg ? `<div class="xb lg">${rs.thank_you_msg}</div>` : ''}
  <div class="sm" style="margin-top:1mm;color:#666;">Powered by ClickGroup · 07701466787</div>
</div>

<script>
  window.addEventListener('load', function() {
    window.focus();
    window.print();
    setTimeout(function() { window.close(); }, 800);
  });
</script>
</body></html>`

    const pw = window.open('', '_blank', 'width=500,height=700')
    if (!pw) {
      alert('Allow pop-ups to print')
      return
    }
    pw.document.write(html)
    pw.document.close()
  }

  const name = rs.shop_name || restaurantName || 'Restaurant'
  const date = new Date(invoice.created_at)
  const dateStr = fmtDateNumeric(date)
  const timeStr = fmtTime(date)
  const L = RECEIPT_LABELS[rs.language]

  if (loading)
    return (
      <div className="fixed inset-0 z-[70] bg-black/80 backdrop-blur-sm flex items-center justify-center">
        <Loader2 className="w-8 h-8 text-amber-400 animate-spin" />
      </div>
    )

  return (
    <div className="fixed inset-0 z-[70] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
      <div id="invoice-print-root" className="relative w-full max-w-sm">
        {/* Action buttons */}
        <div className="flex items-center justify-between mb-3">
          <button
            onClick={handlePrintClick}
            disabled={printStatus === 'sending'}
            className="flex items-center gap-2 px-4 py-2 rounded-xl bg-white/10 border border-white/15 text-white/70 text-sm font-medium hover:bg-white/15 active:scale-95 transition-all disabled:opacity-50"
          >
            {printStatus === 'sending' ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : printStatus === 'ok' ? (
              <CheckCircle2 className="w-4 h-4" />
            ) : printStatus === 'error' ? (
              <AlertCircle className="w-4 h-4" />
            ) : (
              <Printer className="w-4 h-4" />
            )}
            {printStatus === 'sending' ? t.ivm_sending : printStatus === 'ok' ? t.ivm_sent : t.ivm_print}
          </button>
          <button
            onClick={onClose}
            className="flex items-center gap-2 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-sm font-bold active:scale-95 transition-all shadow-lg shadow-amber-500/30"
          >
            <X className="w-4 h-4" />
            {t.close}
          </button>
        </div>

        {printCount > 0 && (
          <div
            className={cn(
              'mb-3 px-3 py-2 rounded-lg text-xs',
              printCount > 1
                ? 'bg-rose-500/15 border border-rose-500/30 text-rose-300'
                : 'bg-white/5 border border-white/10 text-white/50',
            )}
          >
            <div className="flex items-center gap-2 font-semibold">
              {printCount > 1 ? (
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <Printer className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>
                چاپکراوە {printCount} جار پێش پارەدان
                {printCount > 1 && ' — پشکنین بکە، لەوانەیە دووبارە چاپکردنی نادروست بێت'}
              </span>
            </div>
            {printTimes.length > 0 && (
              <ul className="mt-1.5 space-y-0.5 pl-5" style={{ listStyleType: 'decimal' }}>
                {printTimes.map((e, i) => (
                  <li key={i} className="tabular-nums opacity-90">
                    {new Date(e.at).toLocaleString()} — <span className="font-semibold">{e.by}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {printStatus === 'error' && (
          <div className="mb-3 px-3 py-2 rounded-lg bg-rose-500/10 border border-rose-500/20 text-rose-300 text-[11px] space-y-0.5">
            <p className="font-bold">{t.ivm_print_failed}</p>
            {printError && <p>{printError}</p>}
            {fellBack && <p className="text-white/40">{t.ivm_browser_fallback}</p>}
          </div>
        )}

        {/* Receipt — styled as a torn thermal-paper slip (.paper in globals.css) */}
        <div className="paper-lift">
          <div
            id="invoice-print"
            dir={rs.language === 'ku' ? 'rtl' : 'ltr'}
            className="paper overflow-hidden text-[11px] font-sans"
            style={rs.language === 'ku' ? { fontFamily: "'KurdishFont', sans-serif" } : undefined}
          >
            {/* Header */}
            <div className="px-5 pt-5 pb-4">
              <div className="flex items-start justify-between">
                {/* Left */}
                <div className="space-y-0.5 text-[10px]">
                  <div className="font-extrabold text-black font-mono tabular-nums">
                    <bdi>{dateStr}</bdi>
                  </div>
                  <div className="font-extrabold text-black font-mono tabular-nums">
                    <bdi>{timeStr}</bdi>
                  </div>
                  <div className="font-bold text-black mt-2">{L.cashier}</div>
                  <div className="font-extrabold text-black">{invoice.cashier || '—'}</div>
                </div>

                {/* Center: logo + name */}
                <div className="flex flex-col items-center gap-1.5 px-2 flex-1">
                  {rs.show_logo && rs.logo_url ? (
                    <div className="w-16 h-16 rounded-full overflow-hidden shrink-0">
                      <img src={rs.logo_url} alt="logo" className="paper-ink w-full h-full object-cover" />
                    </div>
                  ) : rs.show_logo ? (
                    <div className="w-16 h-16 rounded-full border-2 border-dashed border-stone-300 flex items-center justify-center shrink-0">
                      <ImageIcon className="w-7 h-7 text-gray-300" />
                    </div>
                  ) : null}
                  <div className="text-center">
                    <p
                      className="font-extrabold text-black text-[14px] leading-tight"
                      style={{ fontFamily: "'KurdishFont', sans-serif" }}
                    >
                      {name}
                    </p>
                    {rs.show_phone && rs.phone && (
                      <p className="font-bold text-black text-[10px] mt-0.5">
                        <bdi>{rs.phone}</bdi>
                      </p>
                    )}
                    {rs.show_address && rs.address && (
                      <p className="font-semibold text-black text-[10px]">{rs.address}</p>
                    )}
                  </div>
                </div>

                {/* Right */}
                <div className="space-y-0.5 text-[10px] text-end">
                  <div className="font-bold text-black">{L.invoiceNo}</div>
                  <div className="font-extrabold text-black font-mono">
                    <bdi>{invoice.invoice_num}</bdi>
                  </div>
                  <div className="font-bold text-black mt-2">{L.employee}</div>
                  <div className="font-extrabold text-black">{invoice.cashier || '—'}</div>
                </div>
              </div>
            </div>

            <div className="border-t border-dashed border-stone-400" />

            {/* Order info row */}
            <div className="px-5 py-2 flex items-center justify-between text-[10px]">
              <div>
                {invoice.table_num === 'Takeout' || invoice.table_num === 'Delivery' ? (
                  <span className="font-extrabold text-black">
                    {invoice.table_num === 'Delivery' ? L.delivery : L.takeout}
                  </span>
                ) : (
                  <>
                    <span className="font-bold text-black">{L.table} </span>
                    <span className="font-extrabold text-black">
                      <bdi>{invoice.table_num || '—'}</bdi>
                    </span>
                  </>
                )}
                {invoice.guests > 0 && (
                  <span className="font-bold text-black">
                    {' '}
                    · <bdi>{invoice.guests}</bdi> {L.guests}
                  </span>
                )}
              </div>
              {invoice.order_num && (
                <div className="font-bold text-black font-mono">
                  <bdi>{invoice.order_num}</bdi>
                </div>
              )}
            </div>

            {/* Customer info row (delivery / takeout) */}
            {(invoice.customer_name || invoice.customer_phone) && (
              <>
                <div className="border-t border-dashed border-stone-400" />
                <div className="px-5 py-2 text-[10px] space-y-0.5">
                  {invoice.customer_name && (
                    <div className="flex justify-between">
                      <span className="font-bold text-black">{L.customer}</span>
                      <span className="font-extrabold text-black">{invoice.customer_name}</span>
                    </div>
                  )}
                  {invoice.customer_phone && (
                    <div className="flex justify-between">
                      <span className="font-bold text-black">{L.phone}</span>
                      <span className="font-extrabold text-black font-mono">
                        <bdi>{invoice.customer_phone}</bdi>
                      </span>
                    </div>
                  )}
                </div>
              </>
            )}

            <div className="border-t border-dashed border-stone-400" />

            {/* Payment method */}
            <div className="px-5 py-2 text-center">
              <p className="text-[10px] font-bold text-black">{L.paymentMethod}</p>
              <p className="font-extrabold text-black text-[13px]">
                {invoice.payment_method === 'Delivery' ? L.delivery : invoice.payment_method || '—'}
              </p>
            </div>

            <div className="border-t border-dashed border-stone-400" />

            {/* Items */}
            <div className="px-5 py-3">
              <table className="w-full text-[10px]">
                <thead>
                  <tr className="border-b border-dashed border-stone-400">
                    <th className="text-start pb-1.5 font-extrabold text-black">{L.item}</th>
                    <th className="text-center pb-1.5 font-extrabold text-black w-8">{L.qty}</th>
                    <th className="text-end pb-1.5 font-extrabold text-black">{L.price}</th>
                  </tr>
                </thead>
                <tbody>
                  {(invoice.items ?? [])
                    .filter(it => !it.isDeliveryFee)
                    .map((item, i) => (
                      <tr key={i} className="border-b border-dotted border-stone-300">
                        <td className="py-1.5 font-bold text-black">{item.name}</td>
                        <td className="py-1.5 text-center font-bold text-black font-mono">{item.qty}</td>
                        <td className="py-1.5 text-end font-bold text-black font-mono tabular-nums">
                          <bdi>{formatPrice(item.price * item.qty)}</bdi>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>

            <div className="border-t border-dashed border-stone-400" />

            {/* Totals */}
            {(() => {
              const deliveryFeeItem = (invoice.items ?? []).find(it => it.isDeliveryFee)
              const deliveryFee = deliveryFeeItem ? deliveryFeeItem.price : 0
              return (
                <div className="px-5 py-3 space-y-1">
                  <div className="flex justify-between font-bold text-black">
                    <span>{L.subtotal}</span>
                    <bdi className="font-mono tabular-nums">{formatPrice(Number(invoice.subtotal))}</bdi>
                  </div>
                  {deliveryFee > 0 && (
                    <div className="flex justify-between font-bold text-black">
                      <span>{L.deliveryFee}</span>
                      <bdi className="font-mono tabular-nums">+{formatPrice(deliveryFee)}</bdi>
                    </div>
                  )}
                  {Number(invoice.discount) > 0 && (
                    <div className="flex justify-between font-bold text-black">
                      <span>{L.discount}</span>
                      <bdi className="font-mono tabular-nums">-{formatPrice(Number(invoice.discount))}</bdi>
                    </div>
                  )}
                  <div className="flex justify-between font-extrabold text-black text-[13px] pt-1 border-t border-dashed border-stone-400">
                    <span>{L.total}</span>
                    <bdi className="font-mono tabular-nums">{formatPrice(Number(invoice.total))}</bdi>
                  </div>
                  {Number(invoice.amount_paid) > 0 && Number(invoice.amount_paid) > Number(invoice.total) && (
                    <>
                      <div className="flex justify-between font-bold text-black">
                        <span>{L.paid}</span>
                        <bdi className="font-mono tabular-nums">{formatPrice(Number(invoice.amount_paid))}</bdi>
                      </div>
                      <div className="flex justify-between font-bold text-black">
                        <span>{L.change}</span>
                        <bdi className="font-mono tabular-nums">{formatPrice(Number(invoice.change_amount))}</bdi>
                      </div>
                    </>
                  )}
                </div>
              )
            })()}

            {/* Big total box */}
            <div className="mx-5 mb-3 border-y-[3px] border-double border-black py-3 text-center">
              <p
                className={cn(
                  'text-[10px] font-bold text-black mb-0.5',
                  rs.language === 'en' && 'uppercase tracking-[0.2em]',
                )}
              >
                {L.totalAmount}
              </p>
              <p className="text-[20px] font-extrabold text-black font-mono tabular-nums">
                <bdi>{formatPrice(Number(invoice.total))}</bdi>
              </p>
            </div>

            {/* QR */}
            {rs.show_qr && rs.qr_url && (
              <>
                <div className="border-t border-dashed border-stone-400" />
                <div className="flex justify-center py-4">
                  <img src={rs.qr_url} alt="QR" className="paper-ink w-20 h-20 object-contain" />
                </div>
              </>
            )}

            {/* Thank you + footer */}
            <div className="border-t border-dashed border-stone-400" />
            <div className="px-5 py-4 text-center space-y-1">
              {rs.thank_you_msg && <p className="font-extrabold text-black text-[13px]">{rs.thank_you_msg}</p>}
              <p className="text-[9px] font-bold text-black">
                <bdi>Powered by ClickGroup · 07701466787</bdi>
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

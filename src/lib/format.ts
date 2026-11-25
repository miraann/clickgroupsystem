// Date / time display formats used across the app and on printed receipts.
// Each takes a Date, an ISO string or a timestamp.

type DateInput = Date | string | number

/** e.g. 25 Nov 2026 */
export function fmtDate(d: DateInput): string {
  return new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
}

/** e.g. 25 Nov */
export function fmtDayMonth(d: DateInput): string {
  return new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })
}

/** e.g. 25/11/2026 — the date printed on receipts and kitchen tickets. */
export function fmtDateNumeric(d: DateInput): string {
  return new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' })
}

/** e.g. 02:05 PM */
export function fmtTime(d: DateInput): string {
  return new Date(d).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true })
}

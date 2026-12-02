const PLAIN_NUMBER = /^-?\d+(\.\d+)?$/
const FORMULA_START = /^[=+\-@\t\r]/

/**
 * One CSV cell: always quoted, inner quotes doubled. Text that a spreadsheet
 * would read as a formula (starts with = + - @ tab or CR) gets a leading '
 * so it opens as plain text; plain numbers are left as they are.
 */
export function csvCell(value: unknown): string {
  let s = String(value ?? '')
  if (FORMULA_START.test(s) && !PLAIN_NUMBER.test(s)) s = `'${s}`
  return `"${s.replace(/"/g, '""')}"`
}

/** Rows of cells → CSV text (one line per row). */
export function toCsv(rows: unknown[][]): string {
  return rows.map(row => row.map(csvCell).join(',')).join('\n')
}

import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'

// The file saved when a business day is closed: that day's sales (orders with
// their items, invoices, expenses, deliveries) plus everything needed to run
// the restaurant again (menu, staff, tables, customers, settings). One file per
// restaurant per day, so a folder of them holds the whole history.

export const DAY_CLOSE_FORMAT = 'clickgroup-day-close'

// Rows a restaurant owns that aren't tied to one day: copied whole every time.
// Sign-in secrets, sessions, logs and licence rows are left out on purpose.
const MASTER_TABLES = [
  'menu_categories',
  'menu_items',
  'menu_item_ingredients',
  'combo_discounts',
  'staff',
  'restaurant_roles',
  'tables',
  'table_groups',
  'floor_elements',
  'customers',
  'members',
  'reservations',
  'pay_later',
  'discounts',
  'discount_codes',
  'payment_methods',
  'surcharges',
  'currencies',
  'void_reasons',
  'kitchen_notes',
  'customer_feedback',
  'delivery_zones',
  'events_offers',
  'inventory_categories',
  'inventory_items',
  'inventory_units',
  'printers',
  'kds_stations',
  'receipt_settings',
  'invoice_number_settings',
  'order_number_settings',
  'menu_template_settings',
  'whatsapp_templates',
] as const

// Day tables: only rows created inside the business day.
const DAY_TABLES = ['invoices', 'expenses', 'delivery_orders'] as const

// Columns never written to a file on disk.
const STRIP: Record<string, string[]> = { staff: ['pin'], tables: ['qr_token'] }

const PAGE = 1000 // PostgREST's row cap per request

type Row = Record<string, unknown>
type Query = ReturnType<ReturnType<SupabaseClient['from']>['select']>

/** Every row a query returns, page by page (a plain select stops at 1000). */
async function fetchAll(
  sb: SupabaseClient,
  table: string,
  select: string,
  filter: (q: Query) => Query,
): Promise<Row[]> {
  const out: Row[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await filter(sb.from(table).select(select))
      .order('id', { ascending: true })
      .range(from, from + PAGE - 1)
    if (error) throw new Error(`${table}: ${error.message}`)
    const rows = (data ?? []) as unknown as Row[]
    out.push(...rows)
    if (rows.length < PAGE) return out
  }
}

export interface DayCloseInput {
  restaurantId: string
  /** "YYYY-MM-DD" — the business day being closed, as the report shows it. */
  businessDate: string
  /** ISO start / end of that business day (computed on the device, in its time zone). */
  from: string
  to: string
}

export interface DayCloseSummary {
  orders: number
  /** Orders still open (any day) — they are in the file too. */
  open_orders: number
  /** Distinct table numbers with an open order. */
  open_tables: number
  invoices: number
  revenue: number
  expenses: number
}

export interface DayCloseBackup {
  format: typeof DAY_CLOSE_FORMAT
  version: 1
  exported_at: string
  restaurant_id: string
  restaurant_name: string | null
  business_date: string
  range: { from: string; to: string }
  summary: DayCloseSummary
  /** Flat: one list per table, the same names restore_day_backup() accepts. */
  tables: Record<string, Row[]>
}

// Child rows fetched inside their parent, then stored as their own table.
const EMBEDDED: Record<string, { select: string; child: string }> = {
  orders: { select: '*, order_items(*)', child: 'order_items' },
  menu_items: { select: '*, menu_item_modifiers(*)', child: 'menu_item_modifiers' },
  menu_modifiers: { select: '*, modifier_options(*)', child: 'modifier_options' },
  pay_later: { select: '*, pay_later_payments(*)', child: 'pay_later_payments' },
}

function strip(table: string, rows: Row[]): Row[] {
  const cols = STRIP[table]
  return cols ? rows.map(r => Object.fromEntries(Object.entries(r).filter(([k]) => !cols.includes(k)))) : rows
}

/** Moves each parent's embedded children into `tables[child]`. */
function flatten(tables: Record<string, Row[]>, parent: string, rows: Row[]) {
  const { child } = EMBEDDED[parent]
  const kids: Row[] = []
  tables[parent] = strip(
    parent,
    rows.map(({ [child]: nested, ...rest }) => {
      if (Array.isArray(nested)) kids.push(...(nested as Row[]))
      return rest
    }),
  )
  tables[child] = [...(tables[child] ?? []), ...strip(child, kids)]
}

export async function buildDayCloseBackup(sb: SupabaseClient, input: DayCloseInput): Promise<DayCloseBackup> {
  const { restaurantId: rid, from, to } = input
  const tables: Record<string, Row[]> = {}

  const { data: restaurant, error: rErr } = await sb
    .from('restaurants')
    .select('id,name,phone,address,logo_url,settings,created_at,updated_at')
    .eq('id', rid)
    .maybeSingle()
  if (rErr) throw new Error(`restaurants: ${rErr.message}`)
  tables.restaurants = restaurant ? [restaurant as Row] : []

  // The day's orders, plus every order still open from before (it belongs to
  // whichever day finally closes it, but must not be lost if this is the last backup).
  const [dayOrders, olderOpen] = await Promise.all([
    fetchAll(sb, 'orders', EMBEDDED.orders.select, q =>
      q.eq('restaurant_id', rid).gte('created_at', from).lt('created_at', to),
    ),
    fetchAll(sb, 'orders', EMBEDDED.orders.select, q =>
      q.eq('restaurant_id', rid).eq('status', 'active').lt('created_at', from),
    ),
  ])
  flatten(tables, 'orders', [...dayOrders, ...olderOpen])

  await Promise.all([
    ...DAY_TABLES.map(async t => {
      tables[t] = strip(
        t,
        await fetchAll(sb, t, '*', q => q.eq('restaurant_id', rid).gte('created_at', from).lt('created_at', to)),
      )
    }),
    ...MASTER_TABLES.map(async t => {
      const embed = EMBEDDED[t]
      const rows = await fetchAll(sb, t, embed?.select ?? '*', q => q.eq('restaurant_id', rid))
      if (embed) flatten(tables, t, rows)
      else tables[t] = strip(t, rows)
    }),
    (async () => {
      flatten(
        tables,
        'menu_modifiers',
        await fetchAll(sb, 'menu_modifiers', EMBEDDED.menu_modifiers.select, q => q.eq('restaurant_id', rid)),
      )
    })(),
  ])

  const open = tables.orders.filter(o => o.status === 'active')
  const invoices = tables.invoices
  const expenses = tables.expenses.filter(e => e.status === 'paid')
  return {
    format: DAY_CLOSE_FORMAT,
    version: 1,
    exported_at: new Date().toISOString(),
    restaurant_id: rid,
    restaurant_name: (restaurant?.name as string | undefined) ?? null,
    business_date: input.businessDate,
    range: { from, to },
    summary: {
      orders: dayOrders.length,
      open_orders: open.length,
      open_tables: new Set(open.map(o => Number(o.table_number)).filter(n => n > 0)).size,
      invoices: invoices.length,
      revenue: invoices.reduce((s, i) => s + (Number(i.total) || 0), 0),
      expenses: expenses.reduce((s, e) => s + (Number(e.amount) || 0), 0),
    },
    tables,
  }
}

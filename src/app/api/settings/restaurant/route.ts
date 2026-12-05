import { NextRequest, NextResponse } from 'next/server'
import { serverError } from '@/lib/api-auth'
import { logAuditServer } from '@/lib/logAudit.server'
import { requirePermission, OWNER_ONLY } from '@/lib/permissions/server'
import { serviceClient } from '@/lib/supabase/service'

// Single write path for the `restaurants.settings` JSON blob (backs
// useRestaurantSettings). The caller names the permission its page requires; the
// guard enforces the caller actually holds it. '@owner' for ownerOnly pages.
// Each permission may only write its own page's keys; anything else is dropped.
const PAGE_KEYS: Record<string, readonly string[]> = {
  'settings.appearance': [
    'primary_color',
    'sidebar_style',
    'sidebar_custom_color',
    'sidebar_custom_type',
    'table_design',
    'nav_button_style',
    'text_color',
    'text_muted_color',
    'settings_icon_style',
  ],
  'settings.bar': [
    'bar_enabled',
    'age_verification',
    'happy_hour_enabled',
    'happy_hour_start',
    'happy_hour_end',
    'happy_hour_discount',
    'tab_auto_close_enabled',
    'tab_auto_close_minutes',
    'bar_note',
  ],
  'settings.preference': [
    'language',
    'date_format',
    'sounds_enabled',
    'alert_repeat_seconds',
    'alert_sound',
    'online_sounds_enabled',
    'online_alert_sound',
    'online_alert_repeat_seconds',
    'waiter_sounds_enabled',
    'waiter_alert_sound',
    'waiter_alert_repeat_seconds',
    'push_notif_delivery',
    'push_notif_waiter',
    'push_notif_guest',
    'toast_dismiss_mode',
    'toast_dismiss_seconds',
  ],
  'settings.takeout': ['takeout_enabled', 'show_takeout_button', 'estimated_prep_time'],
}
const OWNER_KEYS: ReadonlySet<string> = new Set([
  'offline_mode_enabled',
  'retention_enabled',
  'retention_days',
  ...Object.values(PAGE_KEYS).flat(),
])
const MAX_PATCH_BYTES = 100_000

export async function PATCH(req: NextRequest) {
  try {
    const { patch, permKey } = (await req.json()) as {
      patch?: Record<string, unknown>
      permKey?: string
    }

    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
      return NextResponse.json({ error: 'patch must be an object.' }, { status: 400 })
    }
    if (JSON.stringify(patch).length > MAX_PATCH_BYTES) {
      return NextResponse.json({ error: 'Settings payload too large.' }, { status: 413 })
    }
    const allowed: ReadonlySet<string> | null =
      permKey === OWNER_ONLY
        ? OWNER_KEYS
        : permKey && Object.hasOwn(PAGE_KEYS, permKey)
          ? new Set(PAGE_KEYS[permKey])
          : null
    if (!permKey || !allowed) return NextResponse.json({ error: 'Invalid permKey.' }, { status: 400 })

    const { session, error } = await requirePermission(permKey)
    if (error) return error

    const accepted = Object.fromEntries(Object.entries(patch).filter(([k]) => allowed.has(k)))
    if (Object.keys(accepted).length === 0) {
      return NextResponse.json({ error: 'Nothing to save.' }, { status: 400 })
    }

    const sb = serviceClient()
    const { data: row, error: readErr } = await sb
      .from('restaurants')
      .select('settings')
      .eq('id', session.rid)
      .maybeSingle()
    if (readErr) return serverError(readErr)

    const existing = (row?.settings ?? {}) as Record<string, unknown>
    const merged = { ...existing, ...accepted }

    const { error: writeErr } = await sb.from('restaurants').update({ settings: merged }).eq('id', session.rid)
    if (writeErr) return serverError(writeErr)

    await logAuditServer(session, 'update_settings', { keys: Object.keys(accepted), permKey })
    return NextResponse.json({ settings: merged })
  } catch (e) {
    return serverError(e)
  }
}

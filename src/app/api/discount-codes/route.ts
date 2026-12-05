import { NextRequest, NextResponse } from 'next/server'
import { serverError } from '@/lib/api-auth'
import { logAuditServer } from '@/lib/logAudit.server'
import { requirePermission } from '@/lib/permissions/server'
import { rateLimit } from '@/lib/rate-limit'
import { serviceClient } from '@/lib/supabase/service'

export const runtime = 'nodejs'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const PERM = 'menu.online_menu'

// Discount codes for the online menu. Needs the Online Menu permission.
export async function POST(req: NextRequest) {
  if (!(await rateLimit(req, 'discount-codes', 30))) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
  }
  try {
    const body = (await req.json()) as Record<string, unknown> & { action?: string; restaurantId?: string }
    const { session, error: authErr } = await requirePermission(PERM, body.restaurantId)
    if (authErr) return authErr
    const sb = serviceClient()
    const id = typeof body.id === 'string' && UUID_RE.test(body.id) ? body.id : null

    switch (body.action) {
      case 'save': {
        const code = typeof body.code === 'string' ? body.code.trim().toUpperCase().slice(0, 40) : ''
        const type = body.discount_type
        const value = Number(body.discount_value)
        const minOrder = Number(body.min_order_amount ?? 0)
        const maxUses =
          body.max_uses === null || body.max_uses === '' || body.max_uses === undefined ? null : Number(body.max_uses)
        const expires =
          typeof body.expires_at === 'string' && !Number.isNaN(Date.parse(body.expires_at))
            ? new Date(body.expires_at).toISOString()
            : null
        if (
          !code ||
          (type !== 'percentage' && type !== 'fixed') ||
          !Number.isFinite(value) ||
          value <= 0 ||
          (type === 'percentage' && value > 100) ||
          !Number.isFinite(minOrder) ||
          minOrder < 0 ||
          (maxUses !== null && (!Number.isInteger(maxUses) || maxUses < 1))
        ) {
          return NextResponse.json({ error: 'Check the code, type and amounts.' }, { status: 400 })
        }
        const row = {
          code,
          discount_type: type,
          discount_value: value,
          min_order_amount: minOrder,
          max_uses: maxUses,
          expires_at: expires,
          active: body.active !== false,
        }
        if (id) {
          const { data, error } = await sb
            .from('discount_codes')
            .update(row)
            .eq('id', id)
            .eq('restaurant_id', session.rid)
            .select()
            .maybeSingle()
          if (error) {
            if (error.code === '23505')
              return NextResponse.json({ error: 'That code already exists.' }, { status: 400 })
            return serverError(error)
          }
          if (!data) return NextResponse.json({ error: 'Not found' }, { status: 404 })
          await logAuditServer(session, 'edit', { entity: 'discount_code', ...row }, id)
          return NextResponse.json({ code: data })
        }
        const { data, error } = await sb
          .from('discount_codes')
          .insert({ ...row, restaurant_id: session.rid, used_count: 0 })
          .select()
          .single()
        if (error) {
          if (error.code === '23505') return NextResponse.json({ error: 'That code already exists.' }, { status: 400 })
          return serverError(error)
        }
        await logAuditServer(session, 'add', { entity: 'discount_code', ...row }, data.id as string)
        return NextResponse.json({ code: data })
      }

      case 'toggle': {
        if (!id) return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
        const active = body.active === true
        const { data, error } = await sb
          .from('discount_codes')
          .update({ active })
          .eq('id', id)
          .eq('restaurant_id', session.rid)
          .select('code')
          .maybeSingle()
        if (error) return serverError(error)
        if (!data) return NextResponse.json({ error: 'Not found' }, { status: 404 })
        await logAuditServer(session, 'toggle', { entity: 'discount_code', code: data.code, active }, id)
        return NextResponse.json({ ok: true })
      }

      case 'delete': {
        if (!id) return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
        const { data, error } = await sb
          .from('discount_codes')
          .delete()
          .eq('id', id)
          .eq('restaurant_id', session.rid)
          .select('code')
          .maybeSingle()
        if (error) return serverError(error)
        if (!data) return NextResponse.json({ error: 'Not found' }, { status: 404 })
        await logAuditServer(session, 'delete', { entity: 'discount_code', code: data.code }, id)
        return NextResponse.json({ ok: true })
      }

      default:
        return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
    }
  } catch (e) {
    return serverError(e)
  }
}

import { NextRequest, NextResponse } from 'next/server'
import { serverError } from '@/lib/api-auth'
import { logAuditServer } from '@/lib/logAudit.server'
import { requirePermission, OWNER_ONLY } from '@/lib/permissions/server'
import { revokePosSessions } from '@/lib/posSession.server'
import { rateLimit } from '@/lib/rate-limit'
import { serviceClient } from '@/lib/supabase/service'

export const runtime = 'nodejs'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// Signed-in devices of the restaurant. Owner only.
export async function GET() {
  try {
    const { session, error } = await requirePermission(OWNER_ONLY)
    if (error) return error

    const { data, error: dbErr } = await serviceClient()
      .from('pos_sessions')
      .select('id, kind, user_agent, created_at, last_seen_at, expires_at, staff(name, restaurant_roles(name))')
      .eq('restaurant_id', session.rid)
      .is('revoked_at', null)
      .gt('expires_at', new Date().toISOString())
      .order('last_seen_at', { ascending: false })
      .limit(200)
    if (dbErr) return serverError(dbErr)

    const one = <T>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? (v[0] ?? null) : (v ?? null))
    type Named = { name: string }
    type StaffRow = Named & { restaurant_roles: Named | Named[] | null }
    const sessions = (data ?? []).map(r => {
      const staff = one(r.staff as StaffRow | StaffRow[] | null)
      return {
        id: r.id as string,
        kind: r.kind as string,
        staffName: staff?.name ?? null,
        roleName: one(staff?.restaurant_roles)?.name ?? null,
        userAgent: (r.user_agent as string | null) ?? null,
        createdAt: r.created_at as string,
        lastSeenAt: r.last_seen_at as string,
        current: r.id === session.asid,
      }
    })
    return NextResponse.json({ sessions })
  } catch (e) {
    return serverError(e)
  }
}

// { action: 'sign_out', id } — one device; { action: 'sign_out_all' } — every
// device except this one (also sessions made before devices were listed).
export async function POST(req: NextRequest) {
  if (!(await rateLimit(req, 'settings/sessions', 20))) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
  }
  try {
    const { session, error } = await requirePermission(OWNER_ONLY)
    if (error) return error
    const body = (await req.json()) as { action?: string; id?: string }

    if (body.action === 'sign_out') {
      if (typeof body.id !== 'string' || !UUID_RE.test(body.id)) {
        return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
      }
      const n = await revokePosSessions(session.rid, { sessionId: body.id })
      if (n > 0) await logAuditServer(session, 'delete', { entity: 'device_session' }, body.id)
      return NextResponse.json({ ok: true, ended: n })
    }

    if (body.action === 'sign_out_all') {
      const n = await revokePosSessions(session.rid, { everything: true, keep: session.asid })
      await logAuditServer(session, 'delete', { entity: 'device_session', all: true, count: n })
      return NextResponse.json({ ok: true, ended: n })
    }

    return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
  } catch (e) {
    return serverError(e)
  }
}

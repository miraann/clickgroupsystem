import 'server-only'
import type { AuditAction } from '@/lib/logAudit'
import type { RestaurantSession } from '@/lib/session'
import { serviceClient } from '@/lib/supabase/service'

// Who did it, from the signed session (never from the browser). Short cache so
// a burst of entries doesn't look the same person up every time.
const ACTOR_TTL_MS = 60_000
const actorCache = new Map<string, { actor: AuditActor; ts: number }>()

interface AuditActor {
  staff_id: string | null
  staff_name: string | null
  staff_role: string | null
}

async function actorFor(session: RestaurantSession): Promise<AuditActor> {
  if (session.role === 'owner' && !session.sid) return { staff_id: null, staff_name: 'Owner', staff_role: 'owner' }
  const key = `${session.rid}:${session.sid ?? ''}:${session.rlid ?? ''}`
  const hit = actorCache.get(key)
  if (hit && Date.now() - hit.ts < ACTOR_TTL_MS) return hit.actor

  const sb = serviceClient()
  const [{ data: staff }, { data: role }] = await Promise.all([
    session.sid
      ? sb.from('staff').select('name').eq('id', session.sid).eq('restaurant_id', session.rid).maybeSingle()
      : Promise.resolve({ data: null }),
    session.rlid
      ? sb.from('restaurant_roles').select('name').eq('id', session.rlid).maybeSingle()
      : Promise.resolve({ data: null }),
  ])
  const actor: AuditActor = {
    staff_id: session.sid ?? null,
    staff_name: (staff?.name as string | undefined) ?? (session.role === 'owner' ? 'Owner' : null),
    staff_role: (role?.name as string | undefined) ?? session.role,
  }
  actorCache.set(key, { actor, ts: Date.now() })
  return actor
}

/**
 * Server-side audit write. Every entry is made here, with the person taken
 * from the verified session. Fire-and-forget.
 */
export async function logAuditServer(
  session: RestaurantSession,
  action: AuditAction,
  metadata: Record<string, unknown> = {},
  entityId?: string,
): Promise<void> {
  try {
    await serviceClient()
      .from('audit_logs')
      .insert({
        restaurant_id: session.rid,
        ...(await actorFor(session)),
        action,
        entity_id: entityId ?? null,
        metadata,
      })
  } catch (e) {
    console.error('[logAuditServer]', e)
  }
}

import { NextRequest, NextResponse } from 'next/server'
import { serverError } from '@/lib/api-auth'
import { changeBackupPassword, createBackupKey, MIN_BACKUP_PASSWORD } from '@/lib/backup/cgbak.server'
import { checkOwner, countFailure, isLocked, loadBackupKey, OWNER_CHECK_STATUS } from '@/lib/backup/ownerCheck.server'
import { IS_OFFLINE_EDITION } from '@/lib/edition'
import { logAuditServer } from '@/lib/logAudit.server'
import { requirePermission, OWNER_ONLY } from '@/lib/permissions/server'
import { serviceClient } from '@/lib/supabase/service'

// The backup password (Settings → Database). Owner only, owner PIN each time.
//   GET                                   → { set, key_id, updated_at }
//   POST { action: 'set',    pin, password }                  first time
//   POST { action: 'change', pin, currentPassword, password } same key, new password
//   POST { action: 'new',    pin, password }                  lost password: new key;
//        files made before still open only with the password they were made with.

export const runtime = 'nodejs'

const bad = (code: string, status = 400) => NextResponse.json({ error: code, code }, { status })

export async function GET() {
  if (IS_OFFLINE_EDITION) return bad('not_available', 404)
  try {
    const { session, error } = await requirePermission(OWNER_ONLY)
    if (error) return error
    const key = await loadBackupKey(session.rid)
    return NextResponse.json({ set: !!key, key_id: key?.key_id ?? null, updated_at: key?.updated_at ?? null })
  } catch (e) {
    return serverError(e)
  }
}

export async function POST(req: NextRequest) {
  if (IS_OFFLINE_EDITION) return bad('not_available', 404)
  try {
    const { session, error } = await requirePermission(OWNER_ONLY)
    if (error) return error
    const rid = session.rid

    const body = (await req.json().catch(() => ({}))) as {
      action?: unknown
      pin?: unknown
      password?: unknown
      currentPassword?: unknown
    }
    const action = body.action
    if (action !== 'set' && action !== 'change' && action !== 'new') return bad('bad_action')
    const password = typeof body.password === 'string' ? body.password : ''
    if (password.length < MIN_BACKUP_PASSWORD || password.length > 200) return bad('weak_password')

    const owner = await checkOwner(rid, body.pin)
    if (owner !== 'ok') return bad(owner, OWNER_CHECK_STATUS[owner])

    const sb = serviceClient()
    const existing = await loadBackupKey(rid)
    const now = new Date().toISOString()

    if (action === 'set' || action === 'new') {
      if (action === 'set' && existing) return bad('already_set', 409)
      const key = await createBackupKey(password)
      const { error: upErr } = await sb
        .from('restaurant_backup_keys')
        .upsert({ restaurant_id: rid, ...key, created_at: now, updated_at: now }, { onConflict: 'restaurant_id' })
      if (upErr) return serverError(upErr)
    } else {
      if (!existing) return bad('not_set', 409)
      if (await isLocked(rid)) return bad('locked', 429)
      const current = typeof body.currentPassword === 'string' ? body.currentPassword : ''
      const sealed = await changeBackupPassword(existing, current, password)
      if (!sealed) {
        await countFailure(rid)
        return bad('wrong_backup_password', 403)
      }
      const { error: upErr } = await sb
        .from('restaurant_backup_keys')
        .update({ private_key_enc: sealed, updated_at: now })
        .eq('restaurant_id', rid)
      if (upErr) return serverError(upErr)
    }

    await logAuditServer(session, 'update_settings', { entity: 'backup_password', field: action })
    const key = await loadBackupKey(rid)
    return NextResponse.json({ set: true, key_id: key?.key_id ?? null, updated_at: key?.updated_at ?? null })
  } catch (e) {
    return serverError(e)
  }
}

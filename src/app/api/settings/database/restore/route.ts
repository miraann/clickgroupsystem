import { NextRequest, NextResponse } from 'next/server'
import { serverError } from '@/lib/api-auth'
import { openBackup, readBackupHeader } from '@/lib/backup/cgbak.server'
import { DAY_CLOSE_FORMAT } from '@/lib/backup/dayClose.server'
import { checkOwner, countFailure, isLocked, loadBackupKey, OWNER_CHECK_STATUS } from '@/lib/backup/ownerCheck.server'
import { IS_OFFLINE_EDITION } from '@/lib/edition'
import { logAuditServer } from '@/lib/logAudit.server'
import { requirePermission, OWNER_ONLY } from '@/lib/permissions/server'
import { limitByKey } from '@/lib/rate-limit'
import { serviceClient } from '@/lib/supabase/service'

// Restore a day-close backup (.cgbak) into the signed-in owner's restaurant.
// multipart/form-data: file, backupPassword, step = 'preview' | 'apply',
// and for 'apply' also pin (owner PIN) + password (the restaurant's sign-in password).
// The rows are written by restore_day_backup(), which checks every id and
// reference against this restaurant and runs in one transaction; 'preview'
// runs it and rolls back, to show what would change.

export const runtime = 'nodejs'
export const maxDuration = 60

const MAX_FILE = 4 * 1024 * 1024 // Vercel's request limit is 4.5 MB
const bad = (code: string, status = 400, extra: Record<string, unknown> = {}) =>
  NextResponse.json({ error: code, code, ...extra }, { status })

type Counts = Record<string, { insert: number; update: number; skip: number }>

export async function POST(req: NextRequest) {
  if (IS_OFFLINE_EDITION) return bad('not_available', 404)
  try {
    const { session, error } = await requirePermission(OWNER_ONLY)
    if (error) return error
    const rid = session.rid
    if (await isLocked(rid)) return bad('locked', 429)
    if (!(await limitByKey(`restore:${rid}`, 20, 15 * 60_000))) return bad('too_many', 429)

    const form = await req.formData().catch(() => null)
    const file = form?.get('file')
    const step = form?.get('step')
    const backupPassword = form?.get('backupPassword')
    if (!(file instanceof Blob) || (step !== 'preview' && step !== 'apply') || typeof backupPassword !== 'string') {
      return bad('bad_request')
    }
    if (file.size > MAX_FILE) return bad('too_large', 413)

    if (step === 'apply') {
      const owner = await checkOwner(rid, form?.get('pin'), form?.get('password') ?? '')
      if (owner !== 'ok') return bad(owner, OWNER_CHECK_STATUS[owner])
    }

    const bytes = Buffer.from(await file.arrayBuffer())
    // Another restaurant's file: say so before asking its password (the
    // readable header is only a hint; the sealed copy is checked below).
    const claimed = readBackupHeader(bytes)
    if (claimed && claimed.header.rid !== rid) return bad('other_restaurant', 403)

    const opened = await openBackup(bytes, backupPassword, await loadBackupKey(rid))
    if (!opened.ok) {
      if (opened.code === 'wrong_password') await countFailure(rid)
      return bad(opened.code, opened.code === 'wrong_password' ? 403 : 400)
    }
    const payload = opened.payload as {
      format?: string
      version?: number
      restaurant_id?: string
      restaurant_name?: string | null
      business_date?: string
      exported_at?: string
      tables?: Record<string, unknown>
    }
    if (payload?.format !== DAY_CLOSE_FORMAT || payload.version !== 1 || typeof payload.tables !== 'object' || !payload.tables) {
      return bad('not_a_backup')
    }
    if (opened.header.rid !== rid || payload.restaurant_id !== rid) return bad('other_restaurant', 403)

    const { data, error: rpcErr } = await serviceClient().rpc('restore_day_backup', {
      p_rid: rid,
      p_tables: payload.tables,
      p_apply: step === 'apply',
    })
    if (rpcErr) {
      // CG4xx = the backup was refused by the checks; the message says why.
      if (/^CG4\d\d$/.test(rpcErr.code ?? '')) return bad('refused', 400, { detail: rpcErr.message })
      return serverError(rpcErr)
    }
    const result = data as { applied: boolean; counts: Counts; skipped: { table: string; reason: string }[] }

    if (step === 'apply') {
      const sum = (k: 'insert' | 'update' | 'skip') => Object.values(result.counts).reduce((s, c) => s + c[k], 0)
      await logAuditServer(session, 'restore_backup', {
        business_date: payload.business_date,
        inserted: sum('insert'),
        updated: sum('update'),
        skipped: sum('skip'),
      })
    }

    return NextResponse.json({
      applied: result.applied,
      business_date: payload.business_date ?? null,
      exported_at: payload.exported_at ?? null,
      restaurant_name: payload.restaurant_name ?? null,
      counts: result.counts,
      skipped: result.skipped.slice(0, 20),
    })
  } catch (e) {
    return serverError(e)
  }
}

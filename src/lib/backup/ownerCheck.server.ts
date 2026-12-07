import 'server-only'
import type { BackupKeyRecord } from '@/lib/backup/cgbak.server'
import { verifySecret } from '@/lib/crypto'
import { recordFailure, tooManyFailures } from '@/lib/rate-limit'
import { serviceClient } from '@/lib/supabase/service'

// Re-checks for the owner before backup-password changes and restores.
// Wrong answers count against the restaurant (not the device): 5 in 15 minutes
// locks these actions for the rest of the window.

const WINDOW_MS = 15 * 60_000
const LIMIT = 5

export type OwnerCheck = 'ok' | 'locked' | 'bad_pin' | 'bad_password' | 'no_pin'

export async function isLocked(rid: string): Promise<boolean> {
  return tooManyFailures(`owner-check:${rid}`, LIMIT, WINDOW_MS)
}

export async function countFailure(rid: string): Promise<void> {
  await recordFailure(`owner-check:${rid}`, WINDOW_MS)
}

/** Owner PIN, and the restaurant's sign-in password when `password` is given. */
export async function checkOwner(rid: string, pin: unknown, password?: unknown): Promise<OwnerCheck> {
  if (await isLocked(rid)) return 'locked'
  const { data } = await serviceClient()
    .from('restaurant_secrets')
    .select('owner_pin_hash, password_hash')
    .eq('restaurant_id', rid)
    .maybeSingle()
  const pinHash = data?.owner_pin_hash as string | undefined
  if (!pinHash) return 'no_pin'
  if (typeof pin !== 'string' || !/^\d{4,8}$/.test(pin) || !(await verifySecret(pin, pinHash))) {
    await countFailure(rid)
    return 'bad_pin'
  }
  if (password !== undefined) {
    const pwHash = data?.password_hash as string | undefined
    if (typeof password !== 'string' || !password || !pwHash || !(await verifySecret(password, pwHash))) {
      await countFailure(rid)
      return 'bad_password'
    }
  }
  return 'ok'
}

export async function loadBackupKey(
  rid: string,
): Promise<(BackupKeyRecord & { created_at: string; updated_at: string }) | null> {
  const { data, error } = await serviceClient()
    .from('restaurant_backup_keys')
    .select('key_id, public_key, private_key_enc, created_at, updated_at')
    .eq('restaurant_id', rid)
    .maybeSingle()
  if (error) throw new Error(`restaurant_backup_keys: ${error.message}`)
  return (data as (BackupKeyRecord & { created_at: string; updated_at: string }) | null) ?? null
}

export const OWNER_CHECK_STATUS: Record<Exclude<OwnerCheck, 'ok'>, number> = {
  locked: 429,
  bad_pin: 403,
  bad_password: 403,
  no_pin: 409,
}

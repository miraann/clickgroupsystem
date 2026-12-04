import { NextResponse } from 'next/server'
import { serverError } from '@/lib/api-auth'
import { logAuditServer } from '@/lib/logAudit.server'
import { requirePermission } from '@/lib/permissions/server'
import { createDeviceSetupToken } from '@/lib/session'

// A short-lived setup code (shown as a QR in Settings → Users). Opening the
// POS login link with it makes that tablet / phone one of the restaurant's
// devices, without typing the restaurant password there.
export async function POST() {
  try {
    const { session, error } = await requirePermission('settings.users')
    if (error) return error

    const { token, exp } = await createDeviceSetupToken(session.rid)
    await logAuditServer(session, 'add', { entity: 'device_setup_code' })
    return NextResponse.json({ token, expiresAt: exp * 1000 })
  } catch (e) {
    return serverError(e)
  }
}

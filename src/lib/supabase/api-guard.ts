import { createClient as createServerClient } from '@/lib/supabase/server'
import { NextResponse } from 'next/server'

/**
 * Verifies the request has a valid session.
 * For routes that don't access restaurant data (device scan, printer test, etc.)
 */
export async function requireAuth() {
  const supabase = await createServerClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    return { user: null, error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  }

  return { user, error: null }
}

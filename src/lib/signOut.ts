import { createClient } from '@/lib/supabase/client'

/**
 * End this browser's sign-in: the server ends the session and clears the
 * login cookies, then the local Supabase client forgets its session.
 */
export async function signOutSession(): Promise<void> {
  await fetch('/api/restaurant/logout', { method: 'POST' }).catch(() => {})
  await createClient()
    .auth.signOut({ scope: 'local' })
    .catch(() => {})
}

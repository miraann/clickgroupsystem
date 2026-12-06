'use client'
import { useRouter } from 'next/navigation'
import { useEffect, useState, useCallback } from 'react'
import { signOutSession } from '@/lib/signOut'

const STAFF_KEYS = [
  'pos_staff_id',
  'pos_staff_name',
  'pos_staff_role',
  'pos_staff_color',
  'pos_role_permissions',
  'pos_role_name',
  'owner_session',
  '_app_bg_cache',
  'pos_session_ts',
]

function clearStaffSession() {
  STAFF_KEYS.forEach(k => localStorage.removeItem(k))
  sessionStorage.removeItem('pos_session_active')
}

// Session is valid if timestamp was set within the last 8 hours (matching cookie TTL)
const SESSION_TTL_MS = 8 * 60 * 60 * 1000
function isSessionFresh(): boolean {
  const ts = localStorage.getItem('pos_session_ts')
  if (!ts) return false
  return Date.now() - parseInt(ts, 10) < SESSION_TTL_MS
}

export default function AuthGuard({ children }: { children: React.ReactNode }) {
  const router = useRouter()
  const [ready, setReady] = useState(false)

  useEffect(() => {
    const restaurantId = localStorage.getItem('restaurant_id')
    const slug = localStorage.getItem('restaurant_slug')

    // No restaurant bound to this device yet → first-time email login
    if (!restaurantId || !slug) {
      router.replace('/restaurant-login')
      return
    }

    // Restaurant is bound. Check if this app session is already authenticated.
    // Use localStorage timestamp so the session survives app restarts (unlike sessionStorage).
    const sessionActive = sessionStorage.getItem('pos_session_active') === '1' || isSessionFresh()

    if (sessionActive && (localStorage.getItem('pos_staff_id') || localStorage.getItem('owner_session') === 'true')) {
      // src/proxy.ts is the hard server-side gate on every /dashboard/* route,
      // so render immediately from the trusted-enough localStorage session and
      // confirm the signed cookie in the background. Only an explicit failure
      // (or a cleared/expired cookie) bounces to login.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setReady(true)
      // Checked again every minute and when the screen comes back, so a device
      // signed out elsewhere (staff removed, PIN changed, "sign out all
      // devices") leaves the dashboard promptly.
      let stopped = false
      const check = () => {
        fetch('/api/restaurant/verify')
          .then(async r => {
            try {
              return await r.json()
            } catch {
              return null
            }
          })
          .then(async data => {
            if (stopped || !data || data.ok !== false) return
            stopped = true
            clearStaffSession()
            await signOutSession()
            router.replace(`/pos/${slug}/login`)
          })
          .catch(() => {
            /* offline / transient — proxy.ts still gates the route */
          })
      }
      check()
      const timer = setInterval(check, 60_000)
      const onVisible = () => {
        if (document.visibilityState === 'visible') check()
      }
      document.addEventListener('visibilitychange', onVisible)
      return () => {
        stopped = true
        clearInterval(timer)
        document.removeEventListener('visibilitychange', onVisible)
      }
    }

    // No active session (fresh app open or session expired) → PIN screen
    clearStaffSession()
    router.replace(`/pos/${slug}/login`)
  }, [router])

  const logout = useCallback(async () => {
    const slug = localStorage.getItem('restaurant_slug')
    clearStaffSession()
    await signOutSession()
    router.replace(slug ? `/pos/${slug}/login` : '/restaurant-login')
  }, [router])

  // expose logout so children can call it (kept for compatibility)
  void logout

  if (!ready) return null
  return <>{children}</>
}

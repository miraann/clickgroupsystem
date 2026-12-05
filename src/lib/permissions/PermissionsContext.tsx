'use client'
import { createContext, useContext, useEffect, useState, useCallback } from 'react'
import { hasPermission } from '@/lib/permissions/check'
import { offlineDisablesPermission } from '@/lib/edition'

type Permissions = Record<string, boolean>

interface PermissionsContextValue {
  permissions: Permissions
  roleName: string | null
  staffName: string | null
  isOwner: boolean
  isPinStaff: boolean
  can: (key: string) => boolean
  canAny: (prefix: string) => boolean
  loading: boolean
  reload: () => void
}

const PermissionsContext = createContext<PermissionsContextValue>({
  permissions: {},
  roleName: null,
  staffName: null,
  isOwner: false,
  isPinStaff: false,
  can: () => false,
  canAny: () => false,
  loading: true,
  reload: () => {},
})

export function PermissionsProvider({ children }: { children: React.ReactNode }) {
  const [permissions, setPermissions] = useState<Permissions>({})
  const [roleName, setRoleName]       = useState<string | null>(null)
  const [staffName, setStaffName]     = useState<string | null>(null)
  const [isOwner, setIsOwner]         = useState(false)
  const [isPinStaff, setIsPinStaff]   = useState(false)
  const [loading, setLoading]         = useState(true)

  // Who is signed in comes from the server (the sign-in cookie), with the
  // role's live permissions — never from values kept in the browser.
  const load = useCallback(async () => {
    setLoading(true)
    const clear = () => {
      setIsOwner(false); setIsPinStaff(false); setRoleName(null); setStaffName(null); setPermissions({})
    }
    try {
      if (!localStorage.getItem('restaurant_id')) { clear(); return }
      const res = await fetch('/api/restaurant/verify', { cache: 'no-store' })
      if (!res.ok) { clear(); return }
      const data = await res.json() as {
        role?: string
        restaurant?: { name?: string }
        staff?: { name: string; roleName: string | null; permissions: Permissions } | null
      }
      if (data.role === 'owner') {
        setIsOwner(true)
        setIsPinStaff(false)
        setRoleName('Owner')
        setStaffName(data.restaurant?.name ?? null)
        setPermissions({})
      } else if (data.role === 'staff' && data.staff) {
        setIsOwner(false)
        setIsPinStaff(true)
        setRoleName(data.staff.roleName)
        setStaffName(data.staff.name)
        setPermissions(data.staff.permissions ?? {})
        try { localStorage.setItem('pos_role_permissions', JSON.stringify(data.staff.permissions ?? {})) } catch {}
      } else {
        clear()
      }
    } catch {
      clear()
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  // Owner always passes. PIN staff must have the permission explicitly set to true.
  // Online-only features are off for everyone in the offline edition.
  const can = useCallback(
    (key: string) => {
      if (offlineDisablesPermission(key)) return false
      if (isOwner) return true
      return permissions[key] === true
    },
    [isOwner, permissions],
  )

  // Some permission tree entries are parent/group keys (e.g. "menu") that are
  // never themselves stored true — only their leaf children are (e.g.
  // "menu.item"). canAny gates on "has at least one permission under this
  // prefix" (or the key itself), working for both a real leaf and a group key.
  // Shares hasPermission() with the server-side requirePermission guard.
  const canAny = useCallback(
    (prefix: string) => !offlineDisablesPermission(prefix) && (isOwner || hasPermission(permissions, prefix)),
    [isOwner, permissions],
  )

  return (
    <PermissionsContext.Provider value={{ permissions, roleName, staffName, isOwner, isPinStaff, can, canAny, loading, reload: load }}>
      {children}
    </PermissionsContext.Provider>
  )
}

export function usePermissions() {
  return useContext(PermissionsContext)
}

export function useCan(key: string) {
  const { can } = useContext(PermissionsContext)
  return can(key)
}

'use client'
import { Loader2, LogOut, MonitorSmartphone, RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { useLanguage } from '@/lib/i18n/LanguageContext'

interface DeviceSession {
  id: string
  kind: 'owner' | 'staff' | 'display'
  staffName: string | null
  roleName: string | null
  userAgent: string | null
  createdAt: string
  lastSeenAt: string
  current: boolean
}

function deviceLabel(ua: string | null): string {
  if (!ua) return '—'
  const os = /Android/i.test(ua)
    ? 'Android'
    : /iPhone|iPad|iPod/i.test(ua)
      ? 'iOS'
      : /Windows/i.test(ua)
        ? 'Windows'
        : /Mac OS X|Macintosh/i.test(ua)
          ? 'Mac'
          : /Linux/i.test(ua)
            ? 'Linux'
            : ''
  const app = /Electron/i.test(ua)
    ? 'App'
    : /Edg\//i.test(ua)
      ? 'Edge'
      : /Chrome\//i.test(ua)
        ? 'Chrome'
        : /Firefox\//i.test(ua)
          ? 'Firefox'
          : /Safari\//i.test(ua)
            ? 'Safari'
            : ''
  return [os, app].filter(Boolean).join(' · ') || '—'
}

// Owner only: every device signed in to the restaurant, with "sign out" per
// device and for all other devices at once.
export function SignedInDevicesCard() {
  const { t } = useLanguage()
  const [sessions, setSessions] = useState<DeviceSession[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setError(null)
    try {
      const res = await fetch('/api/settings/sessions')
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(data.error ?? t.dev_sessions_error)
        return
      }
      setSessions(data.sessions ?? [])
    } catch {
      setError(t.dev_sessions_error)
    }
  }, [t])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load()
  }, [load])

  const act = async (key: string, body: Record<string, string>) => {
    setBusy(key)
    setError(null)
    try {
      const res = await fetch('/api/settings/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) setError(data.error ?? t.dev_sessions_error)
      await load()
    } finally {
      setBusy(null)
    }
  }

  const signOutAll = () => {
    if (!window.confirm(t.dev_sessions_confirm_all)) return
    void act('all', { action: 'sign_out_all' })
  }

  const who = (s: DeviceSession) =>
    s.kind === 'owner'
      ? t.dev_sessions_owner
      : s.kind === 'display'
        ? t.dev_sessions_display
        : [s.staffName, s.roleName].filter(Boolean).join(' · ') || '—'

  const others = (sessions ?? []).filter(s => !s.current).length

  return (
    <div className="rounded-2xl border border-white/10 bg-white/3 backdrop-blur-xl overflow-hidden">
      <div className="px-5 py-4 border-b border-white/8 flex items-center gap-3">
        <MonitorSmartphone className="w-4 h-4 text-sky-400" />
        <p className="text-sm font-semibold text-white flex-1">{t.dev_sessions_title}</p>
        <button
          onClick={() => void load()}
          className="p-1.5 rounded-lg text-white/40 hover:text-white hover:bg-white/8 transition-all"
          aria-label={t.dev_sessions_refresh}
        >
          <RefreshCw className="w-4 h-4" />
        </button>
      </div>

      <div className="px-5 py-4 space-y-3">
        <p className="text-xs text-white/40">{t.dev_sessions_desc}</p>

        {error && <p className="text-xs text-rose-400">{error}</p>}

        {sessions === null && !error && (
          <div className="flex justify-center py-4">
            <Loader2 className="w-5 h-5 text-white/40 animate-spin" />
          </div>
        )}

        {sessions && sessions.length === 0 && <p className="text-xs text-white/35">{t.dev_sessions_none}</p>}

        {sessions && sessions.length > 0 && (
          <ul className="divide-y divide-white/6 rounded-xl border border-white/8 overflow-hidden">
            {sessions.map(s => (
              <li key={s.id} className="flex items-center gap-3 px-3 py-2.5 bg-white/2">
                <div className="flex-1 min-w-0">
                  <p className="text-sm text-white/80 truncate">
                    {who(s)}
                    {s.current && <span className="ms-2 text-[11px] text-emerald-400">{t.dev_sessions_this}</span>}
                  </p>
                  <p className="text-[11px] text-white/35 truncate">
                    {deviceLabel(s.userAgent)} · {t.dev_sessions_last_active} {new Date(s.lastSeenAt).toLocaleString()}
                  </p>
                </div>
                {!s.current && (
                  <button
                    onClick={() => void act(s.id, { action: 'sign_out', id: s.id })}
                    disabled={busy !== null}
                    className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-500/25 bg-rose-500/10 text-xs text-rose-300 hover:bg-rose-500/20 disabled:opacity-50 transition-all"
                  >
                    {busy === s.id ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <LogOut className="w-3.5 h-3.5" />
                    )}
                    {t.dev_sessions_sign_out}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}

        <button
          onClick={signOutAll}
          disabled={busy !== null}
          className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-rose-500/25 bg-rose-500/10 text-sm font-medium text-rose-300 hover:bg-rose-500/20 disabled:opacity-50 transition-all"
        >
          {busy === 'all' ? <Loader2 className="w-4 h-4 animate-spin" /> : <LogOut className="w-4 h-4" />}
          {t.dev_sessions_sign_out_all}
          {others > 0 ? ` (${others})` : ''}
        </button>
      </div>
    </div>
  )
}

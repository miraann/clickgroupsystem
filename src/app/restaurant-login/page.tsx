'use client'
import { Eye, EyeOff, Loader2, ArrowLeft } from 'lucide-react'
import Image from 'next/image'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { useLanguage } from '@/lib/i18n/LanguageContext'
import { loginErrorText } from '@/lib/loginErrors'

export default function RestaurantLoginPage() {
  const router = useRouter()
  const { t } = useLanguage()

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPwd, setShowPwd] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Carried through to the PIN screen (?next=/dashboard/…). The Delivery APK
  // boots here with ?next=/dashboard/delivery-orders on first launch; only
  // internal /dashboard paths are honoured.
  const [nextDest] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null
    const n = new URLSearchParams(window.location.search).get('next')
    return n && /^\/dashboard(\/|$)/.test(n) ? n : null
  })
  const pinQuery = () => (nextDest ? `?next=${encodeURIComponent(nextDest)}` : '')

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!email.trim() || !password.trim()) return
    setLoading(true)
    setError(null)

    let res: Response
    try {
      res = await fetch('/api/restaurant/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), password: password.trim() }),
      })
    } catch {
      setError(loginErrorText(t, null, 0))
      setLoading(false)
      return
    }

    if (res.ok) {
      const data = await res.json()

      if (data.requirePin) {
        router.push(`/pos/${data.restaurant?.menu_slug}/login${pinQuery()}`)
        return
      }

      const { restaurant } = data
      // Permanently bind this restaurant to the device (survives app restarts)
      localStorage.setItem('restaurant_id', restaurant.id)
      localStorage.setItem('restaurant_name', restaurant.name)
      localStorage.setItem('restaurant_slug', restaurant.menu_slug ?? '')
      // Clear any stale staff session — owner must enter PIN each session
      const posKeys = [
        'pos_staff_id',
        'pos_staff_name',
        'pos_staff_role',
        'pos_staff_color',
        'pos_role_permissions',
        'pos_role_name',
        'owner_session',
      ]
      posKeys.forEach(k => localStorage.removeItem(k))
      sessionStorage.removeItem('pos_session_active')
      router.push(`/pos/${restaurant.menu_slug}/login${pinQuery()}`)
    } else {
      const body = await res.json().catch(() => null)
      setError(loginErrorText(t, body, res.status))
      setLoading(false)
    }
  }

  return (
    <div className="min-h-screen bg-[#022658] flex items-center justify-center px-4 relative overflow-hidden">
      {/* Ambient background — matches the POS PIN login page */}
      <div className="fixed inset-0 pointer-events-none">
        <div
          className="absolute top-[-10%] left-[-5%] w-[500px] h-[500px] bg-amber-600/8 rounded-full blur-3xl animate-pulse"
          style={{ animationDuration: '5s' }}
        />
        <div
          className="absolute bottom-[-10%] right-[-5%] w-[600px] h-[600px] bg-indigo-600/8 rounded-full blur-3xl animate-pulse"
          style={{ animationDuration: '7s' }}
        />
        <div
          className="absolute inset-0 opacity-[0.025]"
          style={{
            backgroundImage:
              'linear-gradient(rgba(255,255,255,0.5) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.5) 1px, transparent 1px)',
            backgroundSize: '60px 60px',
          }}
        />
      </div>

      <div className="relative w-full max-w-sm">
        {/* Back link */}
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 text-white/35 hover:text-white/70 text-sm mb-8 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          {t.rl_back}
        </Link>

        {/* Logo */}
        <div className="text-center mb-8">
          <div className="w-20 h-20 rounded-2xl bg-white p-2.5 flex items-center justify-center mx-auto mb-4 shadow-2xl shadow-[#f5c518]/20 ring-1 ring-white/15">
            <Image
              src="/logo/logo.png"
              alt="ClickGroup"
              width={64}
              height={64}
              className="w-full h-full object-contain"
              priority
            />
          </div>
          <h1 className="text-2xl font-black text-white">{t.rl_title}</h1>
          <p className="text-white/45 text-sm mt-1">{t.rl_subtitle}</p>
        </div>

        {/* Card */}
        <form
          onSubmit={handleLogin}
          className="bg-white/[0.04] border border-white/10 rounded-3xl p-6 space-y-4 shadow-2xl shadow-black/40"
        >
          {/* Email */}
          <div>
            <label className="block text-xs font-medium text-white/55 mb-1.5">{t.rl_email}</label>
            <input
              type="email"
              value={email}
              onChange={e => setEmail(e.target.value)}
              placeholder={t.rl_email_ph}
              autoComplete="email"
              required
              dir="ltr"
              className="w-full px-4 py-3 rounded-xl bg-white/5 border border-white/10 text-sm text-white placeholder-white/25 focus:outline-none focus:border-[#f5c518]/60 focus:ring-2 focus:ring-[#f5c518]/15 transition-colors"
            />
          </div>

          {/* Password */}
          <div>
            <label className="block text-xs font-medium text-white/55 mb-1.5">{t.rl_password}</label>
            <div className="relative">
              <input
                type={showPwd ? 'text' : 'password'}
                value={password}
                onChange={e => setPassword(e.target.value)}
                placeholder={t.rl_password_ph}
                autoComplete="current-password"
                required
                dir="ltr"
                className="w-full px-4 py-3 pr-11 rounded-xl bg-white/5 border border-white/10 text-sm text-white placeholder-white/25 focus:outline-none focus:border-[#f5c518]/60 focus:ring-2 focus:ring-[#f5c518]/15 transition-colors"
              />
              <button
                type="button"
                onClick={() => setShowPwd(v => !v)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-white/35 hover:text-white/70 transition-colors"
              >
                {showPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {/* Error */}
          {error && (
            <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-xl px-4 py-2.5">
              {error}
            </p>
          )}

          {/* Submit */}
          <button
            type="submit"
            disabled={loading || !email.trim() || !password.trim()}
            className="w-full py-3 rounded-2xl bg-[#f5c518] hover:bg-[#ffd43b] disabled:opacity-30 disabled:cursor-not-allowed text-[#0a1533] font-black text-sm transition-all active:scale-[0.98] shadow-lg shadow-[#f5c518]/25 flex items-center justify-center gap-2 mt-2"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
            {loading ? t.rl_signing_in : t.rl_sign_in}
          </button>
        </form>

        <p className="text-center text-white/20 text-xs mt-6">{t.rl_footer}</p>
      </div>
    </div>
  )
}

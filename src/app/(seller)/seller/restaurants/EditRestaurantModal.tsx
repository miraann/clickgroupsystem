'use client'
import { X, Edit, Layers, Loader2, Eye, EyeOff } from 'lucide-react'
import { useState } from 'react'
import { ToggleSwitch } from '@/components/ui/ToggleSwitch'
import { MODULES, MODULE_CATEGORIES } from '@/lib/modules'
import { cn } from '@/lib/utils'
import type { Restaurant } from './types'
import type { Plan } from '../plans/PlanModal'

interface Props {
  plans: Plan[]
  restaurant: Restaurant
  onClose: () => void
  onSaved: () => void
}

function modulesFromPlan(plan: Plan): Record<string, boolean> {
  const out: Record<string, boolean> = {}
  for (const m of MODULES) out[m.key] = plan.modules[m.key] !== false
  return out
}

const FIELDS = [
  { label: 'Restaurant Name *', key: 'name', placeholder: 'e.g. Spice Garden', type: 'text' },
  { label: 'Owner Full Name', key: 'ownerName', placeholder: 'e.g. Ahmad Karimi', type: 'text' },
  { label: 'Owner Email', key: 'email', placeholder: 'owner@restaurant.com', type: 'email' },
  { label: 'Phone Number', key: 'phone', placeholder: '+964 XXX XXX XXXX', type: 'tel' },
] as const

export function EditRestaurantModal({ plans, restaurant, onClose, onSaved }: Props) {
  const s = restaurant.settings as Record<string, unknown>
  const [form, setForm] = useState({
    name: restaurant.name,
    ownerName: (s?.owner_name as string) ?? '',
    email: restaurant.email ?? '',
    phone: restaurant.phone ?? '',
    plan: restaurant.plan,
    password: '',
    ownerPin: '',
  })
  const [modules, setModules] = useState<Record<string, boolean>>((s?.modules as Record<string, boolean>) ?? {})
  const [tab, setTab] = useState<'details' | 'modules'>('details')
  const [showPassword, setShowPassword] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  const set = (k: string, v: string) => setForm(p => ({ ...p, [k]: v }))
  const isOn = (key: string) => modules[key] !== false
  const toggleModule = (key: string) => setModules(prev => ({ ...prev, [key]: !isOn(key) }))

  const handlePlanChange = (slug: string) => {
    set('plan', slug)
    const plan = plans.find(p => p.slug === slug)
    if (plan) setModules(modulesFromPlan(plan))
  }

  const handleSave = async () => {
    if (!form.name.trim()) return
    if (form.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) {
      setSaveError('Invalid email address.')
      return
    }
    if (form.phone.trim() && form.phone.replace(/[\s\-+()]/g, '').length < 7) {
      setSaveError('Phone number is too short.')
      return
    }
    if (form.password.length > 0 && form.password.length < 8) {
      setSaveError('Password must be at least 8 characters.')
      return
    }
    if (form.ownerPin.length > 0 && !/^\d{6}$/.test(form.ownerPin)) {
      setSaveError('Owner PIN must be exactly 6 digits.')
      return
    }
    setSaving(true)
    setSaveError(null)

    const res = await fetch('/api/seller/restaurants', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: restaurant.id,
        name: form.name.trim(),
        email: form.email.trim() || undefined,
        phone: form.phone.trim(),
        plan: form.plan,
        ownerName: form.ownerName.trim() || undefined,
        password: form.password.trim() || undefined,
        ownerPin: form.ownerPin.trim() || undefined,
        modules,
      }),
    })
    const data = await res.json().catch(() => ({}))
    setSaving(false)
    if (!res.ok || !data.ok) {
      setSaveError(data.error ?? 'Failed to save changes.')
      return
    }
    onSaved()
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" />
      <div
        className="relative w-full max-w-lg rounded-2xl border border-white/15 bg-[#0d1526]/95 backdrop-blur-2xl shadow-2xl flex flex-col max-h-[90vh]"
        onClick={e => e.stopPropagation()}
      >
        <div className="p-6 border-b border-white/10 flex items-center justify-between shrink-0">
          <div>
            <h2 className="text-lg font-bold text-white">Edit Restaurant</h2>
            <p className="text-sm text-white/40 mt-0.5">{restaurant.name}</p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-white/10 text-white/40 hover:text-white transition-all"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="px-6 pt-4 shrink-0 flex gap-1">
          {(
            [
              ['details', 'Details', Edit],
              ['modules', 'Module Access', Layers],
            ] as const
          ).map(([t, label, Icon]) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={cn(
                'flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-all',
                tab === t
                  ? 'bg-indigo-500/20 text-indigo-300 border border-indigo-500/30'
                  : 'text-white/40 hover:text-white/60 hover:bg-white/5',
              )}
            >
              <Icon className="w-3.5 h-3.5" />
              {label}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-4">
          {tab === 'details' ? (
            <>
              {FIELDS.map(f => (
                <div key={f.key}>
                  <label className="block text-xs font-medium text-white/50 mb-1.5">{f.label}</label>
                  <input
                    type={f.type}
                    placeholder={f.placeholder}
                    value={form[f.key]}
                    onChange={e => set(f.key, e.target.value)}
                    className="w-full px-4 py-2.5 rounded-xl bg-white/5 border border-white/10 text-sm text-white placeholder-white/25 focus:outline-none focus:border-indigo-500/50 focus:bg-white/8 transition-all"
                  />
                </div>
              ))}

              <div>
                <label className="block text-xs font-medium text-white/50 mb-1.5">
                  New Password <span className="text-white/25">(leave blank to keep current)</span>
                </label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    placeholder="Min. 8 characters"
                    value={form.password}
                    onChange={e => set('password', e.target.value)}
                    className="w-full px-4 py-2.5 pr-11 rounded-xl bg-white/5 border border-white/10 text-sm text-white placeholder-white/25 focus:outline-none focus:border-indigo-500/50 focus:bg-white/8 transition-all"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(v => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-white/30 hover:text-white/60 transition-colors"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-white/50 mb-1.5">
                  Owner PIN <span className="text-white/25 font-normal">(6 digits — leave blank to keep current)</span>
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  pattern="\d*"
                  maxLength={6}
                  placeholder="e.g. 123456"
                  value={form.ownerPin}
                  onChange={e => set('ownerPin', e.target.value.replace(/\D/g, '').slice(0, 6))}
                  className="w-full px-4 py-2.5 rounded-xl bg-white/5 border border-white/10 text-sm text-white placeholder-white/25 focus:outline-none focus:border-indigo-500/50 focus:bg-white/8 transition-all tracking-[0.25em]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-white/50 mb-1.5">
                  Subscription Plan
                  <span className="ml-1.5 text-white/25 font-normal">(changing plan updates module access)</span>
                </label>
                {plans.length === 0 ? (
                  <p className="text-xs text-amber-400/80 bg-amber-500/10 border border-amber-500/20 rounded-xl px-4 py-2.5">
                    No plans available — create plans first at /seller/plans
                  </p>
                ) : (
                  <select
                    value={form.plan}
                    onChange={e => handlePlanChange(e.target.value)}
                    className="w-full px-4 py-2.5 rounded-xl bg-white/5 border border-white/10 text-sm text-white focus:outline-none focus:border-indigo-500/50 transition-all appearance-none"
                  >
                    {/* Keep current value even if plan was deleted */}
                    {!plans.find(p => p.slug === form.plan) && (
                      <option value={form.plan} className="bg-[#0d1526]">
                        {form.plan} (custom)
                      </option>
                    )}
                    {plans.map(p => (
                      <option key={p.slug} value={p.slug} className="bg-[#0d1526]">
                        {p.name} — ${p.price}/{p.billing_period === 'monthly' ? 'mo' : 'yr'}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            </>
          ) : (
            <div className="space-y-5">
              <p className="text-xs text-white/40 leading-relaxed">
                Toggle which modules this restaurant can access. Disabled modules show an upgrade wall to the restaurant
                owner.
              </p>
              {MODULE_CATEGORIES.map(cat => {
                const catModules = MODULES.filter(m => m.category === cat)
                return (
                  <div key={cat}>
                    <p className="text-[10px] font-bold text-white/25 uppercase tracking-widest mb-2">{cat}</p>
                    <div className="space-y-1">
                      {catModules.map(mod => (
                        <div
                          key={mod.key}
                          className={cn(
                            'flex items-center justify-between px-4 py-3 rounded-xl border transition-all',
                            isOn(mod.key) ? 'bg-white/4 border-white/8' : 'bg-white/2 border-white/5 opacity-60',
                          )}
                        >
                          <div className="min-w-0 mr-3">
                            <p className="text-sm font-medium text-white">{mod.label}</p>
                            <p className="text-xs text-white/35 mt-0.5">{mod.description}</p>
                          </div>
                          <ToggleSwitch
                            on={isOn(mod.key)}
                            onChange={() => toggleModule(mod.key)}
                            activeColor="bg-indigo-500"
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                )
              })}
            </div>
          )}

          {saveError && (
            <p className="text-xs text-rose-400 bg-rose-500/10 border border-rose-500/20 rounded-xl px-4 py-2.5">
              {saveError}
            </p>
          )}
        </div>

        <div className="p-6 border-t border-white/10 flex gap-3 shrink-0">
          <button
            onClick={onClose}
            className="flex-1 px-4 py-2.5 rounded-xl border border-white/10 text-sm text-white/60 hover:bg-white/5 transition-all"
          >
            Cancel
          </button>
          <button
            onClick={handleSave}
            disabled={!form.name.trim() || saving}
            className="flex-1 px-4 py-2.5 rounded-xl bg-indigo-500 hover:bg-indigo-600 disabled:opacity-40 disabled:cursor-not-allowed text-sm font-medium text-white transition-all shadow-lg shadow-indigo-500/25 flex items-center justify-center gap-2"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Edit className="w-4 h-4" />}
            {saving ? 'Saving…' : 'Save Changes'}
          </button>
        </div>
      </div>
    </div>
  )
}

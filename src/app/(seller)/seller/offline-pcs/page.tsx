'use client'
// Every offline desktop PC: which restaurant, version, licence end, when it
// was last online, last sale and backup. Renewing a licence happens in
// Restaurants → Offline licence (the PC picks the code up at its next
// check-in); moving a licence to a new PC happens here.
import { Check, Copy, HardDrive, Loader2, MonitorSmartphone, Search, ShieldAlert, Clock, X } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { GlassCard, GlassCardHeader } from '@/components/ui/glass-card'
import { SkeletonList } from '@/components/ui/SkeletonList'
import { StatCard } from '@/components/ui/stat-card'
import { cn } from '@/lib/utils'

interface Pc {
  install_id: string
  restaurant_id: string
  restaurant_name: string | null
  app_version: string | null
  license_until: string | null
  last_seen_at: string | null
  last_sale_at: string | null
  last_backup_at: string | null
  invoice_count: number | null
  order_count: number | null
  revoked_at: string | null
  moved_to: string | null
}

type Filter = 'all' | 'renewal' | 'unseen'

const DAY = 86400000
const today = () => new Date().toISOString().slice(0, 10)
const inDays = (n: number) => new Date(Date.now() + n * DAY).toISOString().slice(0, 10)
const needsRenewal = (p: Pc) => !p.revoked_at && (!p.license_until || p.license_until <= inDays(30))
const unseen = (p: Pc) => !p.revoked_at && (!p.last_seen_at || Date.now() - Date.parse(p.last_seen_at) > 30 * DAY)

async function fetchPcs(): Promise<{ pcs: Pc[]; ready: boolean }> {
  try {
    const res = await fetch('/api/seller/offline-pcs', { cache: 'no-store' })
    const d = res.ok ? await res.json() : {}
    return { pcs: d.pcs ?? [], ready: d.ready !== false }
  } catch {
    return { pcs: [], ready: true }
  }
}

function ago(iso: string | null): string {
  if (!iso) return 'never'
  const d = Math.floor((Date.now() - Date.parse(iso)) / DAY)
  return d <= 0 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago`
}

export default function SellerOfflinePcsPage() {
  const [pcs, setPcs] = useState<Pc[]>([])
  const [loading, setLoading] = useState(true)
  const [ready, setReady] = useState(true)
  const [filter, setFilter] = useState<Filter>('all')
  const [search, setSearch] = useState('')
  const [copied, setCopied] = useState<string | null>(null)
  const [moving, setMoving] = useState<Pc | null>(null)

  const load = useCallback(
    () =>
      fetchPcs().then(d => {
        setPcs(d.pcs)
        setReady(d.ready)
        setLoading(false)
      }),
    [],
  )
  useEffect(() => {
    fetchPcs().then(d => {
      setPcs(d.pcs)
      setReady(d.ready)
      setLoading(false)
    })
  }, [])

  const copy = async (text: string) => {
    await navigator.clipboard.writeText(text).catch(() => {})
    setCopied(text)
    setTimeout(() => setCopied(null), 2000)
  }

  const q = search.trim().toLowerCase()
  const shown = pcs.filter(
    p =>
      (filter === 'all' || (filter === 'renewal' ? needsRenewal(p) : unseen(p))) &&
      (!q || (p.restaurant_name ?? '').toLowerCase().includes(q) || p.install_id.toLowerCase().includes(q)),
  )
  const active = pcs.filter(p => !p.revoked_at)

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold text-white">Offline PCs</h1>
        <p className="text-white/40 mt-1">
          Every PC running the offline edition. A PC checks in whenever it has internet; renewals you make reach it
          then.
        </p>
      </div>

      <div className="grid grid-cols-3 gap-4">
        <StatCard title="PCs" value={loading ? '—' : String(active.length)} icon={MonitorSmartphone} color="indigo" />
        <StatCard
          title="Need renewal (30 days)"
          value={loading ? '—' : String(active.filter(needsRenewal).length)}
          icon={ShieldAlert}
          color="amber"
        />
        <StatCard
          title="Not seen for 30+ days"
          value={loading ? '—' : String(active.filter(unseen).length)}
          icon={Clock}
          color="rose"
        />
      </div>

      {!ready && (
        <p className="text-sm text-amber-300 bg-amber-500/10 border border-amber-500/25 rounded-xl px-4 py-3">
          The PC list is not set up in the database yet (migration 20261206_03_offline_pcs).
        </p>
      )}

      <GlassCard>
        <GlassCardHeader>
          <div className="flex items-center justify-between gap-4">
            <div className="flex gap-2">
              {(
                [
                  ['all', 'All'],
                  ['renewal', 'Needs renewal'],
                  ['unseen', 'Not seen 30+ days'],
                ] as [Filter, string][]
              ).map(([f, label]) => (
                <button
                  key={f}
                  onClick={() => setFilter(f)}
                  className={cn(
                    'px-3 py-1.5 rounded-lg text-xs border transition-all',
                    filter === f
                      ? 'bg-indigo-500/20 text-indigo-300 border-indigo-500/30'
                      : 'text-white/50 border-white/10 hover:bg-white/5',
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="relative w-64">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-white/30" />
              <input
                type="text"
                placeholder="Restaurant or Install ID…"
                value={search}
                onChange={e => setSearch(e.target.value)}
                className="w-full pl-9 pr-4 py-2 rounded-xl bg-white/5 border border-white/10 text-sm text-white placeholder-white/30 focus:outline-none focus:border-indigo-500/50 transition-all"
              />
            </div>
          </div>
        </GlassCardHeader>
        <div className="overflow-x-auto">
          {loading ? (
            <div className="p-6">
              <SkeletonList rows={5} rowHeight="h-[52px]" />
            </div>
          ) : shown.length === 0 ? (
            <div className="text-center py-16">
              <HardDrive className="w-10 h-10 text-white/10 mx-auto mb-3" />
              <p className="text-white/30 text-sm">No PCs here</p>
            </div>
          ) : (
            <table className="w-full">
              <thead>
                <tr className="border-b border-white/5">
                  {[
                    'Restaurant',
                    'Install ID',
                    'Version',
                    'Licence until',
                    'Last seen',
                    'Last sale',
                    'Last backup',
                    '',
                  ].map(h => (
                    <th
                      key={h}
                      className="text-left text-xs font-medium text-white/30 uppercase tracking-wider px-4 py-4"
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shown.map(p => {
                  const ending = needsRenewal(p)
                  const expired = !!p.license_until && p.license_until < today()
                  return (
                    <tr
                      key={p.install_id}
                      className={cn('border-b border-white/5 hover:bg-white/[0.03]', p.revoked_at && 'opacity-50')}
                    >
                      <td className="px-4 py-3 text-sm text-white">{p.restaurant_name ?? p.restaurant_id}</td>
                      <td className="px-4 py-3">
                        <button
                          onClick={() => copy(p.install_id)}
                          title="Copy Install ID"
                          className="flex items-center gap-1.5 font-mono text-xs text-white/70 hover:text-white"
                        >
                          {p.install_id}
                          {copied === p.install_id ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                        </button>
                      </td>
                      <td className="px-4 py-3 text-xs text-white/50">{p.app_version ?? '—'}</td>
                      <td className="px-4 py-3">
                        {p.revoked_at ? (
                          <span className="text-xs text-white/40">moved to {p.moved_to}</span>
                        ) : (
                          <span
                            className={cn(
                              'text-xs font-medium px-2 py-0.5 rounded-full',
                              expired
                                ? 'bg-rose-500/15 text-rose-300'
                                : ending
                                  ? 'bg-amber-500/15 text-amber-300'
                                  : 'bg-emerald-500/10 text-emerald-300',
                            )}
                          >
                            {p.license_until ?? 'no licence'}
                          </span>
                        )}
                      </td>
                      <td className={cn('px-4 py-3 text-xs', unseen(p) ? 'text-rose-300' : 'text-white/50')}>
                        {ago(p.last_seen_at)}
                      </td>
                      <td className="px-4 py-3 text-xs text-white/50">{ago(p.last_sale_at)}</td>
                      <td className="px-4 py-3 text-xs text-white/50">{ago(p.last_backup_at)}</td>
                      <td className="px-4 py-3 text-right">
                        {!p.revoked_at && p.license_until && !expired && (
                          <button
                            onClick={() => setMoving(p)}
                            className="text-xs px-2.5 py-1 rounded-lg border border-white/10 text-white/60 hover:bg-white/5 hover:text-white"
                          >
                            Move to new PC
                          </button>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
        </div>
      </GlassCard>

      {moving && (
        <MoveModal
          pc={moving}
          onClose={() => setMoving(null)}
          onMoved={() => {
            load()
          }}
        />
      )}
    </div>
  )
}

function MoveModal({ pc, onClose, onMoved }: { pc: Pc; onClose: () => void; onMoved: () => void }) {
  const [to, setTo] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [code, setCode] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  const move = async () => {
    setBusy(true)
    setError(null)
    const res = await fetch('/api/seller/offline-pcs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'move', from: pc.install_id, to, note }),
    })
    const d = await res.json().catch(() => ({}))
    setBusy(false)
    if (!res.ok || !d.ok) {
      setError(d.error ?? 'Could not move the licence.')
      return
    }
    setCode(d.code)
    onMoved()
  }

  const input =
    'w-full px-4 py-2.5 rounded-xl bg-white/5 border border-white/10 text-sm text-white placeholder-white/25 focus:outline-none focus:border-indigo-500/50 transition-all'

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" />
      <div
        className="relative w-full max-w-lg rounded-2xl border border-white/15 bg-[#0d1526]/95 backdrop-blur-2xl shadow-2xl p-6 space-y-4"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-lg font-bold text-white">Move licence to a new PC</h2>
            <p className="text-sm text-white/40 mt-0.5">
              {pc.restaurant_name} · until {pc.license_until}
            </p>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-white/10 text-white/40 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>
        <p className="text-sm text-white/50">
          The new PC gets a code with the same end date. The old PC ({pc.install_id}) stops working as soon as it is
          online again, and it is never renewed.
        </p>
        {!code ? (
          <>
            <div>
              <label className="block text-xs font-medium text-white/50 mb-1.5">
                New PC&apos;s Install ID <span className="text-white/25">(its licence screen)</span>
              </label>
              <input
                value={to}
                onChange={e => setTo(e.target.value)}
                dir="ltr"
                spellCheck={false}
                placeholder="XXXX-XXXX-XXXX-XXXX"
                className={`${input} font-mono`}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-white/50 mb-1.5">
                Reason <span className="text-white/25">(optional, e.g. new computer)</span>
              </label>
              <input value={note} onChange={e => setNote(e.target.value)} className={input} />
            </div>
            {error && (
              <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-xl px-4 py-2.5">
                {error}
              </p>
            )}
            <button
              onClick={move}
              disabled={busy || to.replace(/[^0-9a-z]/gi, '').length < 16}
              className="w-full py-2.5 rounded-xl bg-indigo-500 hover:bg-indigo-600 disabled:opacity-40 text-white text-sm font-semibold flex items-center justify-center gap-2"
            >
              {busy && <Loader2 className="w-4 h-4 animate-spin" />}Move licence
            </button>
          </>
        ) : (
          <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/10 p-4 space-y-2">
            <p className="text-xs text-emerald-300">
              Moved. The new PC gets this code at its next check-in, or the restaurant enters it:
            </p>
            <p className="font-mono text-sm text-white break-all select-all" dir="ltr">
              {code}
            </p>
            <button
              onClick={async () => {
                await navigator.clipboard.writeText(code).catch(() => {})
                setCopied(true)
              }}
              className="flex items-center gap-1.5 text-xs text-emerald-300 hover:text-emerald-200"
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

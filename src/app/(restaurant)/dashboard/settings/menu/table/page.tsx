'use client'
import { motion, type Variants } from 'framer-motion'
import {
  Plus,
  Pencil,
  Trash2,
  LayoutGrid,
  X,
  Users,
  Loader2,
  AlertCircle,
  QrCode,
  Download,
  Copy,
  Check,
  Printer,
  RefreshCw,
} from 'lucide-react'
import QRCode from 'qrcode'
import { useEffect, useState } from 'react'
import { useTableGroups } from '@/hooks/useTableGroups'
import { useTables, type CachedTable } from '@/hooks/useTables'
import { IS_OFFLINE_EDITION } from '@/lib/edition'
import { useLanguage } from '@/lib/i18n/LanguageContext'
import { logAudit } from '@/lib/logAudit'
import { openInAppBrowser } from '@/lib/openInAppBrowser'
import { printTableQr } from '@/lib/printTableQr'
import { createClient } from '@/lib/supabase/client'
import { cn } from '@/lib/utils'

type Table = CachedTable

const SHAPE_ICONS: Record<string, string> = { Square: '⬜', Round: '⭕', Rectangle: '▬' }

// Guest menu link for a table's QR code.
const qrUrlFor = (tb: CachedTable) =>
  typeof window !== 'undefined' ? `${window.location.origin}/guest/${tb.qr_token}` : `/guest/${tb.qr_token}`

const EMPTY_FORM = {
  table_number: '',
  name: '',
  capacity: 4,
  group_id: '',
  shape: 'Square' as 'Square' | 'Round' | 'Rectangle',
}

const PAGE: Variants = {
  hidden: { opacity: 0, y: 20 },
  show: { opacity: 1, y: 0, transition: { duration: 0.55, ease: 'circOut' as const } },
  exit: { opacity: 0, y: -10, transition: { duration: 0.3 } },
}

export default function TablePage() {
  const { t } = useLanguage()
  const supabase = createClient()

  const [restaurantId] = useState<string | null>(() =>
    typeof window !== 'undefined' ? localStorage.getItem('restaurant_id') : null,
  )

  const { data: swrGroups, error: groupsError } = useTableGroups(restaurantId)
  const { data: swrTables, error: tablesError, mutate: mutateTables } = useTables(restaurantId)

  const groups = swrGroups ?? []
  const tables = swrTables ?? []
  const error = groupsError ? (groupsError as Error).message : tablesError ? (tablesError as Error).message : null

  const [modalOpen, setModalOpen] = useState(false)
  const [editId, setEditId] = useState<string | null>(null)
  const [form, setForm] = useState(EMPTY_FORM)
  const [saving, setSaving] = useState(false)
  const [deleteId, setDeleteId] = useState<string | null>(null)
  const [qrTable, setQrTable] = useState<Table | null>(null)
  const [copied, setCopied] = useState(false)
  const [qrPrinting, setQrPrinting] = useState(false)
  const [qrPrintMsg, setQrPrintMsg] = useState<string | null>(null)
  const [qrImage, setQrImage] = useState<string | null>(null)
  const [qrRenewAsk, setQrRenewAsk] = useState(false)
  const [qrRenewing, setQrRenewing] = useState(false)

  // QR image drawn in the browser.
  useEffect(() => {
    if (!qrTable) return
    let live = true
    QRCode.toDataURL(qrUrlFor(qrTable), { width: 280, margin: 2 }).then(
      url => {
        if (live) setQrImage(url)
      },
      () => {
        if (live) setQrImage(null)
      },
    )
    return () => {
      live = false
    }
  }, [qrTable])

  const closeQr = () => {
    setQrTable(null)
    setQrPrintMsg(null)
    setQrImage(null)
    setQrRenewAsk(false)
  }

  // New code for this table; the old printed QR stops working.
  const renewQr = async () => {
    if (!qrTable) return
    if (!qrRenewAsk) {
      setQrRenewAsk(true)
      return
    }
    setQrRenewing(true)
    const { data, error: rpcErr } = await supabase.rpc('rotate_table_qr_token', { p_table_id: qrTable.id })
    setQrRenewing(false)
    setQrRenewAsk(false)
    if (rpcErr || !data) {
      setQrPrintMsg(t.tbl_new_qr_failed)
      return
    }
    setQrTable({ ...qrTable, qr_token: data as string })
    mutateTables()
  }

  // ── Open add/edit ──────────────────────────────────────────
  const openAdd = () => {
    setEditId(null)
    setForm({ ...EMPTY_FORM, group_id: groups[0]?.id ?? '' })
    setModalOpen(true)
  }

  const openEdit = (t: Table) => {
    setEditId(t.id)
    setForm({
      table_number: t.table_number,
      name: t.name ?? '',
      capacity: t.capacity,
      group_id: t.group_id ?? '',
      shape: t.shape,
    })
    setModalOpen(true)
  }

  // ── Save ───────────────────────────────────────────────────
  const handleSave = async () => {
    if (!form.table_number.trim() || !restaurantId) return
    setSaving(true)

    if (editId) {
      const { error } = await supabase
        .from('tables')
        .update({
          table_number: form.table_number,
          name: form.name,
          capacity: form.capacity,
          group_id: form.group_id || null,
          shape: form.shape,
          updated_at: new Date().toISOString(),
        })
        .eq('id', editId)
      if (!error)
        mutateTables(
          tables.map(t => (t.id === editId ? { ...t, ...form, group_id: form.group_id || null } : t)),
          false,
        )
    } else {
      const nextSeq = (tables.length > 0 ? Math.max(...tables.map(t => t.seq)) : 0) + 1
      const { data, error } = await supabase
        .from('tables')
        .insert({
          restaurant_id: restaurantId,
          seq: nextSeq,
          table_number: form.table_number,
          name: form.name,
          capacity: form.capacity,
          group_id: form.group_id || null,
          shape: form.shape,
          sort_order: nextSeq,
        })
        .select()
        .single()
      if (!error && data) mutateTables([...tables, data as Table], false)
    }
    logAudit(
      restaurantId!,
      editId ? 'edit' : 'add',
      { entity: 'table', table_number: form.table_number, capacity: form.capacity },
      editId ?? undefined,
    )
    setSaving(false)
    setModalOpen(false)
  }

  // ── Delete ─────────────────────────────────────────────────
  const handleDelete = async (id: string) => {
    if (deleteId !== id) {
      setDeleteId(id)
      setTimeout(() => setDeleteId(d => (d === id ? null : d)), 3000)
      return
    }
    const label = tables.find(t => t.id === id)?.table_number
    const { error } = await supabase.from('tables').delete().eq('id', id)
    if (!error) {
      logAudit(restaurantId!, 'delete', { entity: 'table', table_number: label }, id)
      mutateTables(
        tables.filter(t => t.id !== id),
        false,
      )
    }
    setDeleteId(null)
  }

  // ── Grouped view ───────────────────────────────────────────
  const ungrouped = tables.filter(t => !t.group_id || !groups.find(g => g.id === t.group_id))
  const grouped = [
    ...groups.map(g => ({ id: g.id, name: g.name, color: g.color, tables: tables.filter(t => t.group_id === g.id) })),
    ...(ungrouped.length > 0 ? [{ id: 'none', name: 'Ungrouped', color: '#6b7280', tables: ungrouped }] : []),
  ].filter(g => g.tables.length > 0)

  // flat ordered list of all card IDs → used to compute per-card delay across ALL groups
  const cardIds = grouped.flatMap(g => g.tables.map(t => t.id))

  // ── Render ─────────────────────────────────────────────────
  if (error)
    return (
      <div className="flex items-start gap-3 p-4 rounded-2xl bg-rose-500/10 border border-rose-500/20 max-w-md">
        <AlertCircle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
        <div>
          <p className="text-sm text-rose-400 font-semibold">Failed to load</p>
          <p className="text-xs text-white/40 mt-1 font-mono">{error}</p>
          <p className="text-xs text-white/30 mt-1">
            Run <code className="text-amber-400">supabase-tables-schema.sql</code> first.
          </p>
          <button
            onClick={() => mutateTables()}
            className="mt-2 px-3 py-1.5 rounded-lg bg-white/8 text-xs text-white/50 hover:bg-white/12 active:scale-95 transition-all"
          >
            Retry
          </button>
        </div>
      </div>
    )

  return (
    <motion.div key="menu-table-page" variants={PAGE} initial="hidden" animate="show" exit="exit">
      {/* Header */}
      <div className="flex items-center gap-3 mb-6">
        <div className="w-9 h-9 rounded-xl bg-amber-500/15 flex items-center justify-center">
          <LayoutGrid className="w-5 h-5 text-amber-400" />
        </div>
        <div>
          <h1 className="text-lg font-semibold text-white">{t.tbl_title}</h1>
          <p className="text-xs text-white/40">{t.tbl_subtitle}</p>
        </div>
        <span className="ml-1 px-2 py-0.5 rounded-full bg-white/8 text-xs text-white/50 font-medium">
          {tables.length}
        </span>
      </div>

      <div className="space-y-6">
        {grouped.map((group, gi) => (
          <div key={group.id}>
            <div className="flex items-center gap-2 mb-3">
              <div className="w-2 h-2 rounded-full" style={{ backgroundColor: group.color }} />
              <span className="text-xs font-semibold text-white/50 uppercase tracking-wider">{group.name}</span>
              <span className="text-xs text-white/30">({group.tables.length})</span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-2.5">
              {gi === 0 && (
                <button
                  onClick={openAdd}
                  className="min-h-[150px] rounded-xl border-2 border-dashed border-white/15 hover:border-amber-500/40 hover:bg-amber-500/[0.04] flex flex-col items-center justify-center gap-2 text-white/40 hover:text-amber-400 transition-all active:scale-95"
                >
                  <span className="w-9 h-9 rounded-full bg-white/5 flex items-center justify-center">
                    <Plus className="w-4 h-4" />
                  </span>
                  <span className="text-[11px] font-semibold">{t.tbl_add}</span>
                </button>
              )}
              {group.tables.map(tbl => (
                <motion.div
                  key={tbl.id}
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.4, ease: 'circOut', delay: 0.08 + cardIds.indexOf(tbl.id) * 0.05 }}
                  className="flex flex-col items-center rounded-xl border bg-white/5 border-white/10 px-2.5 py-2.5 text-center hover:border-white/20 transition-colors"
                >
                  <div
                    className={cn(
                      'flex items-center justify-center border-2 font-bold text-white tabular-nums',
                      tbl.shape === 'Round' ? 'rounded-full text-lg' : 'rounded-xl text-xl',
                    )}
                    style={{
                      width: tbl.shape === 'Rectangle' ? 108 : 68,
                      height: 68,
                      background: `${group.color}40`,
                      borderColor: group.color,
                    }}
                  >
                    {tbl.table_number}
                  </div>
                  {tbl.name && <span className="mt-1 text-[11px] text-white/40 line-clamp-1">{tbl.name}</span>}
                  <p
                    className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-medium tabular-nums"
                    style={{ color: group.color }}
                  >
                    <Users className="w-3 h-3" /> {tbl.capacity}
                    <span className="font-normal text-white/30">· {tbl.shape}</span>
                  </p>
                  <span className="mt-0.5 inline-flex items-center gap-1 text-[10px] text-white/40">
                    <span className="w-1 h-1 rounded-full" style={{ backgroundColor: group.color }} />
                    {group.name}
                  </span>

                  <span className="my-2 h-px w-full bg-white/8" />

                  <div className="flex items-start justify-center gap-2 card-actions">
                    <div className="flex flex-col items-center gap-1">
                      <button
                        onClick={() => openEdit(tbl)}
                        className="w-8 h-8 rounded-lg bg-sky-500/15 text-sky-400 hover:bg-sky-500/25 flex items-center justify-center transition-all active:scale-95"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <span className="text-[9px] font-medium text-white/40">{t.edit}</span>
                    </div>
                    {/* Guest QR ordering needs guests to reach the restaurant over the internet. */}
                    {!IS_OFFLINE_EDITION && (
                      <div className="flex flex-col items-center gap-1">
                        <button
                          onClick={() => setQrTable(tbl)}
                          className="w-8 h-8 rounded-lg bg-amber-500/15 text-amber-400 hover:bg-amber-500/25 flex items-center justify-center transition-all active:scale-95"
                        >
                          <QrCode className="w-3.5 h-3.5" />
                        </button>
                        <span className="text-[9px] font-medium text-white/40">{t.tbl_qr}</span>
                      </div>
                    )}
                    <div className="flex flex-col items-center gap-1">
                      <button
                        onClick={() => handleDelete(tbl.id)}
                        className={cn(
                          'w-8 h-8 rounded-lg flex items-center justify-center transition-all active:scale-95',
                          deleteId === tbl.id
                            ? 'bg-rose-500/90 text-white'
                            : 'bg-rose-500/15 text-rose-400 hover:bg-rose-500/25',
                        )}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                      <span
                        className={cn(
                          'text-[9px] font-medium',
                          deleteId === tbl.id ? 'text-rose-400' : 'text-white/40',
                        )}
                      >
                        {deleteId === tbl.id ? t.confirm_delete : t.delete}
                      </span>
                    </div>
                  </div>
                </motion.div>
              ))}
            </div>
          </div>
        ))}
        {tables.length === 0 && (
          <div className="flex flex-col items-center gap-4 py-10">
            <p className="text-white/25 text-sm">{t.tbl_no_data}</p>
            <button
              onClick={openAdd}
              className="flex items-center gap-2 px-4 py-2 bg-amber-500 hover:bg-amber-600 text-white text-sm font-medium rounded-xl active:scale-95 transition-all"
            >
              <Plus className="w-4 h-4" /> {t.tbl_add}
            </button>
          </div>
        )}
      </div>

      {/* Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="w-full max-w-md bg-[#0d1220]/95 backdrop-blur-2xl border border-white/15 rounded-3xl p-6 shadow-2xl">
            <div className="flex items-center justify-between mb-5">
              <h2 className="text-base font-semibold text-white">{editId ? t.edit : t.tbl_add}</h2>
              <button
                onClick={() => setModalOpen(false)}
                className="w-8 h-8 rounded-xl bg-white/5 hover:bg-white/10 flex items-center justify-center text-white/50 hover:text-white transition-all active:scale-95"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-white/50 mb-1.5 font-medium">{t.tbl_label} *</label>
                  <input
                    type="text"
                    value={form.table_number}
                    onChange={e => setForm(f => ({ ...f, table_number: e.target.value }))}
                    placeholder="e.g. T01"
                    className="w-full bg-white/5 border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-white/25 focus:outline-none focus:border-amber-500/50 transition-colors"
                  />
                </div>
                <div>
                  <label className="block text-xs text-white/50 mb-1.5 font-medium">{t.tbl_label}</label>
                  <input
                    type="text"
                    value={form.name}
                    onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
                    placeholder="Optional"
                    className="w-full bg-white/5 border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-white/25 focus:outline-none focus:border-amber-500/50 transition-colors"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-white/50 mb-1.5 font-medium">{t.tbl_capacity}</label>
                  <input
                    type="number"
                    min={1}
                    value={form.capacity}
                    onChange={e => setForm(f => ({ ...f, capacity: parseInt(e.target.value) || 1 }))}
                    className="w-full bg-white/5 border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-amber-500/50 transition-colors"
                  />
                </div>
                <div>
                  <label className="block text-xs text-white/50 mb-1.5 font-medium">{t.tbl_group}</label>
                  <select
                    value={form.group_id}
                    onChange={e => setForm(f => ({ ...f, group_id: e.target.value }))}
                    className="w-full bg-[#0d1220] border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-amber-500/50 transition-colors"
                  >
                    <option value="">No Group</option>
                    {groups.map(g => (
                      <option key={g.id} value={g.id} className="bg-[#0d1220]">
                        {g.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs text-white/50 mb-2 font-medium">{t.tbl_shape}</label>
                <div className="flex gap-2">
                  {(['Square', 'Round', 'Rectangle'] as const).map(shape => (
                    <button
                      key={shape}
                      onClick={() => setForm(f => ({ ...f, shape }))}
                      className={cn(
                        'flex-1 py-2 rounded-xl text-xs font-medium transition-all active:scale-95',
                        form.shape === shape
                          ? 'bg-amber-500/20 border border-amber-500/40 text-amber-400'
                          : 'bg-white/5 border border-white/10 text-white/50 hover:text-white/80',
                      )}
                    >
                      {SHAPE_ICONS[shape]}{' '}
                      {shape === 'Square' ? t.tbl_square : shape === 'Round' ? t.tbl_round : t.tbl_rect}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex gap-3 mt-6">
              <button
                onClick={() => setModalOpen(false)}
                className="flex-1 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 text-white/60 text-sm font-medium transition-all active:scale-95"
              >
                {t.cancel}
              </button>
              <button
                onClick={handleSave}
                disabled={!form.table_number.trim() || saving}
                className="flex-1 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 disabled:opacity-40 disabled:cursor-not-allowed text-white text-sm font-medium transition-all active:scale-95 flex items-center justify-center gap-2"
              >
                {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                {editId ? t.save_changes : t.tbl_add}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── QR Code Modal ── */}
      {qrTable &&
        (() => {
          const guestUrl = qrUrlFor(qrTable)
          const qrSrc = qrImage
          const label = qrTable.name ? `${qrTable.table_number} · ${qrTable.name}` : qrTable.table_number

          const handleCopy = () => {
            navigator.clipboard.writeText(guestUrl)
            setCopied(true)
            setTimeout(() => setCopied(false), 2000)
          }

          const handlePrint = async () => {
            if (!restaurantId) return
            setQrPrinting(true)
            setQrPrintMsg(null)
            try {
              await printTableQr(restaurantId, qrTable!.table_number, guestUrl, qrTable!.name)
              setQrPrintMsg('ok')
              setTimeout(() => setQrPrintMsg(m => (m === 'ok' ? null : m)), 2500)
            } catch (e) {
              setQrPrintMsg(e instanceof Error ? e.message : t.tbl_print_failed)
            } finally {
              setQrPrinting(false)
            }
          }

          const handleDownload = async () => {
            if (!qrSrc) return
            const img = new Image()
            img.src = qrSrc
            await new Promise(r => {
              img.onload = r
            })

            const padding = 24
            const labelFontSize = 36
            const gap = 16
            const canvasW = img.width + padding * 2
            const canvasH = img.height + padding * 2 + gap + labelFontSize + padding

            const canvas = document.createElement('canvas')
            canvas.width = canvasW
            canvas.height = canvasH
            const ctx = canvas.getContext('2d')!

            // White background
            ctx.fillStyle = '#ffffff'
            ctx.fillRect(0, 0, canvasW, canvasH)

            // QR image
            ctx.drawImage(img, padding, padding, img.width, img.height)

            // Table label
            ctx.fillStyle = '#111111'
            ctx.font = `bold ${labelFontSize}px sans-serif`
            ctx.textAlign = 'center'
            ctx.fillText(label, canvasW / 2, img.height + padding + gap + labelFontSize)

            canvas.toBlob(blob => {
              if (!blob) return
              const url = URL.createObjectURL(blob)
              const a = document.createElement('a')
              a.href = url
              a.download = `table-${qrTable!.table_number}-qr.png`
              a.click()
              URL.revokeObjectURL(url)
            }, 'image/png')
          }

          return (
            <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
              <div className="w-full max-w-xs bg-[#0d1220]/98 backdrop-blur-2xl border border-white/15 rounded-3xl shadow-2xl overflow-hidden">
                {/* Header */}
                <div className="flex items-center justify-between px-5 pt-5 pb-4 border-b border-white/8">
                  <div className="flex items-center gap-2">
                    <QrCode className="w-4 h-4 text-amber-400" />
                    <span className="text-sm font-semibold text-white">{t.tbl_qr}</span>
                  </div>
                  <button
                    onClick={closeQr}
                    className="w-8 h-8 rounded-xl bg-white/5 hover:bg-white/10 flex items-center justify-center text-white/50 hover:text-white transition-all active:scale-95"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {/* QR */}
                <div className="flex flex-col items-center px-6 py-6 gap-4">
                  <div className="bg-white rounded-2xl p-3 shadow-xl shadow-black/40">
                    {qrSrc ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={qrSrc} alt={`QR for ${label}`} width={200} height={200} className="block" />
                    ) : (
                      <div className="w-[200px] h-[200px] flex items-center justify-center">
                        <Loader2 className="w-6 h-6 text-gray-300 animate-spin" />
                      </div>
                    )}
                  </div>
                  <div className="text-center">
                    <p className="text-base font-bold text-white">{label}</p>
                    <p className="text-xs text-white/35 mt-0.5">Scan to view the menu &amp; order</p>
                  </div>

                  {/* URL */}
                  <div className="w-full bg-white/5 border border-white/10 rounded-xl px-3 py-2 flex items-center gap-2">
                    <span className="text-[10px] text-white/30 flex-1 truncate font-mono">{guestUrl}</span>
                    <button
                      onClick={handleCopy}
                      className="shrink-0 text-white/40 hover:text-amber-400 transition-colors active:scale-95"
                    >
                      {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                    </button>
                  </div>

                  {/* Actions */}
                  <div className="flex gap-2 w-full">
                    <button
                      onClick={handleDownload}
                      className="flex-1 flex items-center justify-center gap-2 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-sm font-medium transition-all active:scale-95"
                    >
                      <Download className="w-4 h-4" /> {t.tbl_download_qr}
                    </button>
                    <button
                      onClick={() => openInAppBrowser(guestUrl)}
                      className="flex-1 flex items-center justify-center gap-2 py-2.5 rounded-xl bg-white/8 hover:bg-white/12 border border-white/10 text-white/60 text-sm font-medium transition-all active:scale-95"
                    >
                      Preview
                    </button>
                  </div>

                  <button
                    onClick={handlePrint}
                    disabled={qrPrinting}
                    className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl bg-white/8 hover:bg-white/12 border border-white/10 text-white/70 text-sm font-medium transition-all active:scale-95 disabled:opacity-50"
                  >
                    {qrPrinting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Printer className="w-4 h-4" />}
                    {t.tbl_print}
                  </button>
                  <button
                    onClick={renewQr}
                    disabled={qrRenewing}
                    className={cn(
                      'w-full flex items-center justify-center gap-2 py-2 rounded-xl text-xs font-medium transition-all active:scale-95 disabled:opacity-50',
                      qrRenewAsk
                        ? 'bg-rose-500/15 border border-rose-500/30 text-rose-300'
                        : 'text-white/40 hover:text-white/70',
                    )}
                  >
                    {qrRenewing ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="w-3.5 h-3.5" />
                    )}
                    {qrRenewAsk ? t.tbl_new_qr_confirm : t.tbl_new_qr}
                  </button>
                  {qrPrintMsg === 'ok' ? (
                    <p className="text-xs text-emerald-400 flex items-center gap-1.5">
                      <Check className="w-3.5 h-3.5" /> {t.tbl_print_ok}
                    </p>
                  ) : qrPrintMsg ? (
                    <p className="text-xs text-rose-400 flex items-start gap-1.5">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" /> {qrPrintMsg}
                    </p>
                  ) : null}
                </div>
              </div>
            </div>
          )
        })()}
    </motion.div>
  )
}

// A short "this PC is alive" note to the online system whenever there is
// internet, so the seller sees every offline PC (version, licence end, last
// sale, last backup) and a renewal made in the seller panel reaches the PC by
// itself. Nothing about single sales is sent: the sales upload (upload.cjs)
// is separate and the owner can switch that off.
//
// Signed with this install's own key (config.cjs), so no one can send notes
// in this PC's name. The Install ID is a hash of that key. Failing is normal
// (no internet): it just tries again later, without a word.
const backup = require('./backup.cjs')

const EVERY_MS = 3 * 60 * 60 * 1000
const FIRST_AFTER_MS = 2 * 60 * 1000
const RETRY_MS = 20 * 60 * 1000

function createHeartbeat({ cfg, pool, control }) {
  let timer = null
  let running = false

  async function note() {
    const s = await control.state()
    if (!s.restaurant) return null
    const {
      rows: [n],
    } = await pool.query(
      `select (select max(created_at) from public.invoices) as last_sale,
              (select count(*) from public.invoices) as invoices,
              (select count(*) from public.orders) as orders`,
    )
    const last = backup.listBackups(cfg)[0]
    // Always later than the one before, so an old note can't be sent again.
    const prev = Number((await control.getState('heartbeat'))?.ts) || 0
    const ts = Math.max(Date.now(), prev + 1)
    return {
      v: 1,
      installId: cfg.install.id,
      publicKey: cfg.install.publicKey,
      restaurantId: s.restaurant.id,
      restaurantName: s.restaurant.name,
      appVersion: process.env.CG_APP_VERSION || 'dev',
      licenseUntil: s.license?.validUntil ?? null,
      lastSaleAt: n.last_sale ? new Date(n.last_sale).toISOString() : null,
      lastBackupAt: last?.at ?? null,
      counts: { invoices: Number(n.invoices), orders: Number(n.orders) },
      ts,
    }
  }

  /** One check-in. true when the online system answered. */
  async function beat() {
    if (running) return false
    running = true
    try {
      const body = await note()
      if (!body) return false
      const raw = JSON.stringify(body)
      const res = await fetch(`${cfg.cloudUrl}/api/offline-cloud/heartbeat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CG-Signature': cfg.install.sign(raw) },
        body: raw,
        signal: AbortSignal.timeout(30000),
      })
      const reply = await res.json().catch(() => null)
      if (!res.ok || !reply) return false
      await control.setState('heartbeat', { ts: body.ts, at: new Date().toISOString() })
      if (Number.isFinite(reply.serverTime)) await control.trustCloudTime(reply.serverTime)
      // The seller moved the licence to another PC.
      if (reply.revoked) await control.withdrawLicense()
      // A renewal made in the seller panel.
      else if (reply.license) await control.offerLicense(reply.license)
      return true
    } catch {
      return false
    } finally {
      running = false
    }
  }

  function schedule(ms) {
    clearTimeout(timer)
    timer = setTimeout(async () => {
      const ok = await beat()
      if (timer) schedule(ok ? EVERY_MS : RETRY_MS)
    }, ms)
    timer.unref?.()
  }

  return {
    start() {
      if (!timer) schedule(FIRST_AFTER_MS)
    },
    stop() {
      clearTimeout(timer)
      timer = null
    },
    beat,
  }
}

module.exports = { createHeartbeat }

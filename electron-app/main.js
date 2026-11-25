const { app, BrowserWindow, ipcMain, Tray, Menu, nativeImage, shell } = require('electron')
const { autoUpdater } = require('electron-updater')
const net = require('net')
const os = require('os')
const path = require('path')
const fs = require('fs')
const { exec } = require('child_process')

const APP_BASE = 'https://clickgroupsystem.vercel.app'
const APP_URL = `${APP_BASE}/dashboard`
const ALLOWED_ORIGIN = new URL(APP_BASE).origin

// Give the on-disk HTTP cache real headroom so the Next.js JS/CSS chunks (there
// are a lot of them) survive across launches and never get evicted — first paint
// after the first run then costs no chunk downloads.
app.commandLine.appendSwitch('disk-cache-size', String(512 * 1024 * 1024))

// True only when an IPC message originates from a frame served by our own site.
// Blocks a redirected / compromised page from driving local printers or the LAN scan.
function fromTrustedFrame(event) {
  try {
    const url = event.senderFrame?.url || ''
    if (url.startsWith('blob:') || url.startsWith('about:')) return true
    return new URL(url).origin === ALLOWED_ORIGIN
  } catch {
    return false
  }
}
const PRINTER_PORTS = [9100, 631, 515]
const SCAN_TIMEOUT = 300 // ms per port probe
const BATCH_SIZE = 40 // concurrent host probes

let mainWindow = null
let tray = null

// ── Auto-update (electron-updater over GitHub Releases) ───────────────────────
// The desktop app is a thin shell around the live web app, so an update here only
// ships changes to *this* native layer (printing, tray, cache tuning, this file).
// The renderer drives it from Settings → Advanced; nothing downloads without a
// click. `latest.yml` + the NSIS installer are published as GitHub release assets
// (see docs/APP_UPDATES.md).
autoUpdater.autoDownload = false
autoUpdater.autoInstallOnAppQuit = true

function sendUpdate(payload) {
  try {
    mainWindow?.webContents.send('updates:event', payload)
  } catch {
    /* window gone */
  }
}

// Minimal x.y.z compare — enough to tell "is the release newer than us".
function semverGt(a, b) {
  const pa = String(a).split('-')[0].split('.').map(Number)
  const pb = String(b).split('-')[0].split('.').map(Number)
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0)
  }
  return false
}

autoUpdater.on('update-available', info => sendUpdate({ type: 'update-available', version: info?.version }))
autoUpdater.on('update-downloaded', info => sendUpdate({ type: 'update-downloaded', version: info?.version }))
autoUpdater.on('download-progress', p => sendUpdate({ type: 'progress', percent: p?.percent ?? 0 }))
autoUpdater.on('error', err => sendUpdate({ type: 'error', message: String(err?.message || err) }))

// ── Persisted login state ─────────────────────────────────────────────────────
// Remembers which restaurant this device is bound to so the app opens straight
// on the staff PIN screen after the first email login. Lives in userData, so it
// survives app restarts / updates and is only removed when the app is
// uninstalled (or the user picks "Change restaurant account").
const STATE_FILE = path.join(app.getPath('userData'), 'clickgroup-login.json')

function readSavedSlug() {
  try {
    const raw = fs.readFileSync(STATE_FILE, 'utf8')
    const slug = JSON.parse(raw).slug
    return typeof slug === 'string' && slug.trim() ? slug.trim() : null
  } catch {
    return null
  }
}

// Slug we've already written to disk this session. Seeded from disk so the first
// sync after launch is normally a no-op, and used to skip writes when nothing
// changed.
let lastPersistedSlug = readSavedSlug()

function persistSlug(slug) {
  const next = slug && slug.trim() ? slug.trim() : null
  if (next === lastPersistedSlug) return // unchanged — no disk I/O at all
  lastPersistedSlug = next
  if (next) {
    fs.promises.writeFile(STATE_FILE, JSON.stringify({ slug: next }), 'utf8').catch(() => {})
  } else {
    fs.promises.unlink(STATE_FILE).catch(() => {})
  }
}

// Pull the restaurant slug the web app stored in localStorage and persist it so
// the next launch can open straight on the staff PIN screen.
//
// The Next.js App Router navigates by calling history.pushState/replaceState,
// which fires `did-navigate-in-page` on every in-app screen change (and again
// when the payment panel opens). Doing a renderer round-trip plus a *synchronous*
// fs write on the browser process for each of those is what made screen-to-screen
// navigation feel sluggish in the desktop app but fine in a browser. So the sync
// is now:
//   - debounced — coalesced to one executeJavaScript ~700ms after nav settles
//   - a no-op when the URL hasn't changed (state-only pushState, e.g. the
//     payment overlay)
//   - never blocking — the disk write is async and only runs when the slug
//     actually changed
// The binding is only forgotten when the slug is genuinely gone from localStorage
// while sitting on the restaurant-login page — i.e. the user chose "Change
// restaurant account" — not merely because an expired session bounced them there.
let slugSyncTimer = null
let lastSyncedUrl = ''

function syncSlugFromPage({ force = false } = {}) {
  if (!mainWindow) return
  const url = mainWindow.webContents.getURL()
  if (!force && url === lastSyncedUrl) return
  lastSyncedUrl = url
  clearTimeout(slugSyncTimer)
  slugSyncTimer = setTimeout(async () => {
    if (!mainWindow) return
    try {
      const raw = await mainWindow.webContents.executeJavaScript('localStorage.getItem("restaurant_slug")', true)
      const slug = raw && String(raw).trim() ? String(raw).trim() : null
      if (slug) {
        persistSlug(slug)
      } else if (mainWindow.webContents.getURL().includes('/restaurant-login')) {
        persistSlug(null)
      }
    } catch {
      /* ignore */
    }
  }, 700)
}

// ── Window ────────────────────────────────────────────────────────────────────
function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    title: 'ClickGroup POS',
    // Match the app's base background so navigations don't flash white.
    backgroundColor: '#022658',
    // Paint the window only once the first frame is ready — no blank shell.
    show: false,
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      // POS often lives minimized in the tray. Don't throttle timers / rАF /
      // Supabase realtime while hidden so reopening is instant, not a catch-up.
      backgroundThrottling: false,
      // No text inputs in a POS need spell-check; skip the dictionary load and
      // the per-keystroke checking on every numpad / name field.
      spellcheck: false,
    },
  })

  // If this device already logged in once, open straight on the staff PIN
  // screen; otherwise show the first-time restaurant (email) login.
  const savedSlug = readSavedSlug()
  mainWindow.loadURL(savedSlug ? `${APP_BASE}/pos/${savedSlug}/login` : APP_URL)
  mainWindow.setMenuBarVisibility(false)

  // Reveal on first paint. Safety net: show anyway if that event is missed so
  // the app can never get stuck as a tray-only ghost.
  const showTimer = setTimeout(() => {
    if (mainWindow) mainWindow.show()
  }, 10000)
  mainWindow.once('ready-to-show', () => {
    clearTimeout(showTimer)
    mainWindow.show()
  })

  // Keep the saved slug in lock-step with the web app's localStorage across
  // full page loads and in-app SPA navigations alike (the app uses client-side
  // routing after login, so did-finish-load fires only once).
  mainWindow.webContents.on('did-finish-load', () => syncSlugFromPage({ force: true }))
  mainWindow.webContents.on('did-navigate', () => syncSlugFromPage({ force: true }))
  mainWindow.webContents.on('did-navigate-in-page', () => syncSlugFromPage())

  // Minimize to tray instead of closing
  mainWindow.on('close', e => {
    if (!app.isQuitting) {
      e.preventDefault()
      mainWindow.hide()
    }
  })

  // blob:/about: (print preview) stay inside Electron; our own origin stays;
  // everything else — including data: — opens in the default browser.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('blob:') || url.startsWith('about:')) return { action: 'allow' }
    try {
      if (new URL(url).origin === ALLOWED_ORIGIN) return { action: 'allow' }
    } catch {
      /* fall through */
    }
    shell.openExternal(url)
    return { action: 'deny' }
  })

  // Never let the main window navigate away from our origin.
  const blockOffOrigin = (e, url) => {
    try {
      if (new URL(url).origin !== ALLOWED_ORIGIN) {
        e.preventDefault()
        shell.openExternal(url)
      }
    } catch {
      e.preventDefault()
    }
  }
  mainWindow.webContents.on('will-navigate', blockOffOrigin)
  mainWindow.webContents.on('will-redirect', blockOffOrigin)
  mainWindow.webContents.on('will-attach-webview', e => e.preventDefault())
}

// ── System tray ───────────────────────────────────────────────────────────────
function createTray() {
  const icon = nativeImage.createFromPath(path.join(__dirname, 'build', 'icon.png'))
  tray = new Tray(icon)
  tray.setToolTip('ClickGroup POS')

  const menu = Menu.buildFromTemplate([
    {
      label: 'Open ClickGroup POS',
      click: () => {
        mainWindow.show()
        mainWindow.focus()
      },
    },
    { type: 'separator' },
    {
      label: 'Quit',
      click: () => {
        app.isQuitting = true
        app.quit()
      },
    },
  ])

  tray.setContextMenu(menu)
  tray.on('double-click', () => {
    mainWindow.show()
    mainWindow.focus()
  })
}

// ── Network scan ─────────────────────────────────────────────────────────────
function getLocalSubnets() {
  const subnets = new Set()
  for (const iface of Object.values(os.networkInterfaces())) {
    for (const addr of iface || []) {
      if (addr.family === 'IPv4' && !addr.internal) {
        const [a, b, c] = addr.address.split('.')
        subnets.add(`${a}.${b}.${c}`)
      }
    }
  }
  return Array.from(subnets)
}

function probePort(ip, port) {
  return new Promise(resolve => {
    const sock = new net.Socket()
    let done = false
    const finish = ok => {
      if (done) return
      done = true
      sock.destroy()
      resolve(ok)
    }
    sock.setTimeout(SCAN_TIMEOUT)
    sock.on('connect', () => finish(true))
    sock.on('error', () => finish(false))
    sock.on('timeout', () => finish(false))
    sock.connect(port, ip)
  })
}

async function scanNetwork() {
  const subnets = getLocalSubnets()
  if (!subnets.length) return []

  const found = []

  for (const subnet of subnets) {
    const hosts = Array.from({ length: 254 }, (_, i) => `${subnet}.${i + 1}`)

    for (let i = 0; i < hosts.length; i += BATCH_SIZE) {
      const batch = hosts.slice(i, i + BATCH_SIZE)
      const results = await Promise.all(
        batch.map(async ip => {
          const checks = await Promise.all(PRINTER_PORTS.map(p => probePort(ip, p)))
          const openPort = PRINTER_PORTS.find((_, j) => checks[j])
          return openPort ? { ip, port: openPort } : null
        }),
      )
      for (const r of results) {
        if (r) found.push(r)
      }
    }
  }

  return found.map(({ ip, port }) => ({
    id: `net-${ip.replace(/\./g, '-')}-${port}`,
    name: `Network Printer (${ip})`,
    ip,
    port,
    connection_type: 'network',
    status: 'online',
  }))
}

// ── USB / system printer scan (Windows WMI) ───────────────────────────────────
function scanSystemPrinters() {
  return new Promise(resolve => {
    const ps =
      `powershell -NoProfile -NonInteractive -Command "` +
      `Get-WmiObject Win32_Printer | ` +
      `Select-Object Name,PortName,PrinterStatus,Shared | ` +
      `ConvertTo-Json -Compress"`
    exec(ps, { timeout: 10000, windowsHide: true }, (err, stdout) => {
      if (err || !stdout.trim()) {
        resolve([])
        return
      }
      try {
        let list = JSON.parse(stdout.trim())
        if (!Array.isArray(list)) list = [list]
        const devices = list.map(p => {
          const port = (p.PortName || '').toUpperCase()
          const isUsb = port.startsWith('USB')
          const isNet = port.startsWith('IP_') || port.includes('.')
          const ready = p.PrinterStatus === 3 // 3 = Idle/Ready
          return {
            id: `sys-${(p.Name || '').replace(/[^a-z0-9]/gi, '-')}`,
            name: p.Name || 'Unknown Printer',
            connection_type: isUsb ? 'usb' : isNet ? 'network' : 'usb',
            port_name: p.PortName || '',
            status: ready ? 'online' : 'offline',
          }
        })
        resolve(devices)
      } catch {
        resolve([])
      }
    })
  })
}

// ── Windows raw USB/printer print ────────────────────────────────────────────
// Sends raw ESC/POS bytes to a Windows-installed printer using the Windows
// Spooler API (WritePrinter RAW). Writes temp files to avoid cmd-line limits.
function printWindowsPrinter(base64Bytes, printerName) {
  return new Promise((resolve, reject) => {
    const bytes = Buffer.from(base64Bytes, 'base64')
    const ts = Date.now()
    const binFile = path.join(os.tmpdir(), `pos-${ts}.bin`)
    const ps1File = path.join(os.tmpdir(), `pos-${ts}.ps1`)

    // Write raw bytes to a temp binary file
    fs.writeFile(binFile, bytes, err => {
      if (err) {
        reject(err)
        return
      }

      // PowerShell script using Windows Spooler API for true RAW printing
      const safeName = printerName.replace(/'/g, "''")
      const safeBin = binFile.replace(/\\/g, '\\\\').replace(/'/g, "''")

      const ps1 = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class WinPrint {
  [DllImport("winspool.drv", CharSet=CharSet.Auto, SetLastError=true)]
  public static extern bool OpenPrinter(string pPrinterName, out IntPtr phPrinter, IntPtr pDefault);
  [DllImport("winspool.drv", SetLastError=true, ExactSpelling=true)]
  public static extern bool ClosePrinter(IntPtr hPrinter);
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Auto)]
  public class DOCINFO { public string pDocName; public string pOutputFile; public string pDataType; }
  [DllImport("winspool.drv", CharSet=CharSet.Auto, SetLastError=true)]
  public static extern int StartDocPrinter(IntPtr hPrinter, int level, [In] DOCINFO pDocInfo);
  [DllImport("winspool.drv", SetLastError=true, ExactSpelling=true)]
  public static extern bool EndDocPrinter(IntPtr hPrinter);
  [DllImport("winspool.drv", SetLastError=true, ExactSpelling=true)]
  public static extern bool StartPagePrinter(IntPtr hPrinter);
  [DllImport("winspool.drv", SetLastError=true, ExactSpelling=true)]
  public static extern bool EndPagePrinter(IntPtr hPrinter);
  [DllImport("winspool.drv", SetLastError=true, ExactSpelling=true)]
  public static extern bool WritePrinter(IntPtr hPrinter, byte[] pBytes, int dwCount, out int dwWritten);
  public static bool RawPrint(string printer, byte[] data) {
    IntPtr h; int w;
    if (!OpenPrinter(printer, out h, IntPtr.Zero)) return false;
    var di = new DOCINFO { pDocName="RAW", pDataType="RAW" };
    if (StartDocPrinter(h, 1, di) == 0) { ClosePrinter(h); return false; }
    StartPagePrinter(h);
    WritePrinter(h, data, data.Length, out w);
    EndPagePrinter(h);
    EndDocPrinter(h);
    ClosePrinter(h);
    return w > 0;
  }
}
"@ -ErrorAction Stop

\$bytes = [System.IO.File]::ReadAllBytes('${safeBin}')
\$ok    = [WinPrint]::RawPrint('${safeName}', \$bytes)
Remove-Item '${safeBin}' -Force -ErrorAction SilentlyContinue
if (\$ok) { Write-Output "OK" } else { Write-Error "WritePrinter returned false"; exit 1 }
`

      fs.writeFile(ps1File, ps1, 'utf8', err2 => {
        if (err2) {
          fs.unlink(binFile, () => {})
          reject(err2)
          return
        }

        exec(
          `powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "${ps1File}"`,
          { timeout: 15000, windowsHide: true },
          (err3, stdout, stderr) => {
            fs.unlink(ps1File, () => {})
            fs.unlink(binFile, () => {}) // cleanup in case PS didn't
            if (err3) {
              reject(new Error(stderr?.trim() || err3.message))
            } else if (stdout?.includes('OK')) {
              resolve({ ok: true })
            } else {
              reject(new Error(stderr?.trim() || stdout?.trim() || 'Print failed — check printer name'))
            }
          },
        )
      })
    })
  })
}

// ── TCP print ─────────────────────────────────────────────────────────────────
// Cheap thermal printers' embedded network stacks often briefly refuse a new
// connection right after a previous one closed (e.g. a network scan probing
// the same port moments earlier) — a couple of short retries clears up most
// of these transient "Connection timed out" failures without the user having
// to click Test again themselves.
function printBytesOnce(base64Bytes, ip, port) {
  return new Promise((resolve, reject) => {
    const bytes = Buffer.from(base64Bytes, 'base64')
    const sock = new net.Socket()

    sock.setTimeout(5000)
    sock.connect(port, ip, () => {
      sock.write(bytes, () => {
        sock.end()
        resolve({ ok: true })
      })
    })
    sock.on('error', e => {
      sock.destroy()
      reject(new Error(`TCP error: ${e.message}`))
    })
    sock.on('timeout', () => {
      sock.destroy()
      reject(new Error('Connection timed out'))
    })
  })
}

async function printBytes(base64Bytes, ip, port, attempts = 3) {
  for (let i = 1; i <= attempts; i++) {
    try {
      return await printBytesOnce(base64Bytes, ip, port)
    } catch (e) {
      if (i === attempts) throw e
      await new Promise(r => setTimeout(r, 600))
    }
  }
}

// ── Single instance ──────────────────────────────────────────────────────────
// Relaunching from the desktop / Start-menu shortcut while the previous copy is
// still alive in the system tray must NOT start a second process. Two Electron
// instances share one userData directory and race for the on-disk cookie /
// localStorage store; whichever loses the lock silently falls back to empty
// in-memory storage. That is the reported bug — the app "forgets" the one-time
// email login and the dashboard spins forever because every Supabase query then
// runs unauthenticated.
const gotTheLock = app.requestSingleInstanceLock()

app.on('second-instance', () => {
  // A second launch was attempted — just surface the window we already have.
  if (!mainWindow) return
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
})

// ── App lifecycle ─────────────────────────────────────────────────────────────
app.whenReady().then(() => {
  // Second copy of the app — the running instance just got the focus ping above.
  if (!gotTheLock) {
    app.quit()
    return
  }

  // Wrap every IPC handler with an origin check on the calling frame.
  const handle = (channel, fn) => {
    ipcMain.handle(channel, async (event, args) => {
      if (!fromTrustedFrame(event)) return { ok: false, devices: [], error: 'blocked: untrusted frame' }
      return fn(event, args)
    })
  }

  handle('scan-network', async () => {
    try {
      return { devices: await scanNetwork() }
    } catch (e) {
      return { devices: [], error: e.message }
    }
  })

  handle('print-bytes', async (_, { base64Bytes, ip, port }) => {
    try {
      return await printBytes(base64Bytes, ip, port)
    } catch (e) {
      return { ok: false, error: e.message }
    }
  })

  handle('scan-usb', async () => {
    try {
      return { devices: await scanSystemPrinters() }
    } catch (e) {
      return { devices: [], error: e.message }
    }
  })

  handle('print-windows-printer', async (_, { base64Bytes, printerName }) => {
    try {
      return await printWindowsPrinter(base64Bytes, printerName)
    } catch (e) {
      return { ok: false, error: e.message }
    }
  })

  handle('test-connection', async (_, { ip, port }) => {
    return new Promise(resolve => {
      const sock = new net.Socket()
      let done = false
      const finish = (ok, err) => {
        if (done) return
        done = true
        sock.destroy()
        resolve(ok ? { ok: true } : { ok: false, error: err })
      }
      sock.setTimeout(5000)
      sock.on('connect', () => finish(true))
      sock.on('error', e => finish(false, e.message))
      sock.on('timeout', () => finish(false, `Connection timed out (${ip}:${port})`))
      sock.connect(port, ip)
    })
  })

  // ── Update IPC — driven by the Advanced settings page ──────────────────────
  handle('updates:getVersion', async () => app.getVersion())

  handle('updates:check', async () => {
    try {
      const r = await autoUpdater.checkForUpdates()
      const version = r?.updateInfo?.version ?? null
      const notes = typeof r?.updateInfo?.releaseNotes === 'string' ? r.updateInfo.releaseNotes : null
      return { available: version ? semverGt(version, app.getVersion()) : false, version, notes }
    } catch (e) {
      return { available: false, version: null, notes: null, error: String(e?.message || e) }
    }
  })

  handle('updates:download', async () => {
    try {
      await autoUpdater.downloadUpdate()
      return { ok: true }
    } catch (e) {
      return { ok: false, error: String(e?.message || e) }
    }
  })

  handle('updates:install', async () => {
    app.isQuitting = true
    // Let the IPC reply flush before the app tears down.
    setImmediate(() => autoUpdater.quitAndInstall())
    return { ok: true }
  })

  createWindow()
  createTray()

  // One quiet check shortly after launch; the result surfaces in the Advanced
  // card (nothing is downloaded — autoDownload is off).
  setTimeout(() => {
    autoUpdater.checkForUpdates().catch(() => {})
  }, 8000)
})

app.on('window-all-closed', e => {
  e.preventDefault() // Keep app running in tray
})

app.on('activate', () => {
  if (mainWindow) {
    mainWindow.show()
    mainWindow.focus()
  }
})

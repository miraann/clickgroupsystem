'use client'

import { APK_DOWNLOAD_BASE } from '@/lib/apkHosting'

/**
 * In-app updater bridge.
 *
 * The desktop (Electron) and Android (Capacitor) builds are thin WebView shells
 * that already load the live web app from Vercel — so web/UI changes need no
 * reinstall. This module only updates the *native shell* itself:
 *
 *   - electron → electron-updater over GitHub Releases (latest.yml + .exe)
 *   - android  → a native `Updater` Capacitor plugin: fetch `/android-latest.json`
 *                (served from Vercel), compare versionCode, download the APK from
 *                the android-apps GitHub release and launch the OS installer
 *   - web      → nothing to do; the browser always has the latest deploy
 *
 * All calls are feature-detected and safe to invoke in any runtime.
 */

export type AppRuntime = 'electron' | 'android' | 'web'

interface UpdateInfo {
  runtime: AppRuntime
  current: string
  latest: string | null
  available: boolean
  notes: string | null
  /** APK download URL (android only); null for electron/web */
  url: string | null
  /**
   * Android only: the installed APK predates the native `Updater` plugin, so it
   * can't self-install. The UI falls back to opening `url` in the browser.
   */
  pluginMissing?: boolean
}

interface UpdateEvent {
  type: 'progress' | 'update-available' | 'update-downloaded' | 'error'
  percent?: number
  version?: string
  message?: string
}

// The update manifest is served from Vercel (public/android-latest.json) and
// read with a same-origin fetch, so no CORS. The APK files themselves are on
// the android-apps GitHub release (src/lib/apkHosting.ts); they are only ever
// downloaded by navigation or by the native Updater, never fetch()ed, so CORS
// doesn't apply to them.
const ANDROID_MANIFEST_URL = '/android-latest.json'

/**
 * Version label shown on the Settings → Apps page (and the git tag that carries
 * the matching source). Bump on every release alongside android/app/build.gradle
 * + public/android-latest.json — see docs/APP_UPDATES.md.
 */
export const APK_RELEASE_TAG = 'v1.5.3'

/**
 * One entry per restaurant-facing Android flavor for the Settings → Apps
 * download page. The `seller` flavor is deliberately excluded — it's the
 * platform admin app, not something a restaurant tenant installs.
 */
interface AndroidApp {
  id: 'cashier' | 'driver' | 'delivery' | 'cfd' | 'kds'
  /** applicationId — also the key in android-latest.json's `flavors` map */
  pkg: string
  /** APK filename on the android-apps release */
  asset: string
  /** download URL (`<APK_DOWNLOAD_BASE>/<asset>`) */
  url: string
  /** /public path to the launcher icon */
  icon: string
  nameKey: 'apk_app_cashier' | 'apk_app_driver' | 'apk_app_delivery' | 'apk_app_cfd' | 'apk_app_kds'
  descKey?: 'apk_desc_cashier' | 'apk_desc_driver' | 'apk_desc_delivery' | 'apk_desc_cfd' | 'apk_desc_kds'
}

export const ANDROID_APPS: AndroidApp[] = (
  [
    {
      id: 'cashier',
      pkg: 'com.clickgroup.pos',
      asset: 'Cashier.apk',
      icon: '/app-icons/cashier.png',
      nameKey: 'apk_app_cashier',
      descKey: 'apk_desc_cashier',
    },
    {
      id: 'driver',
      pkg: 'com.clickgroup.pos.driver',
      asset: 'Driver.apk',
      icon: '/app-icons/driver.png',
      nameKey: 'apk_app_driver',
      descKey: 'apk_desc_driver',
    },
    {
      id: 'delivery',
      pkg: 'com.clickgroup.pos.delivery',
      asset: 'Delivery.apk',
      icon: '/app-icons/delivery.png',
      nameKey: 'apk_app_delivery',
      descKey: 'apk_desc_delivery',
    },
    {
      id: 'kds',
      pkg: 'com.clickgroup.pos.kds',
      asset: 'KDS.apk',
      icon: '/app-icons/kds.png',
      nameKey: 'apk_app_kds',
      descKey: 'apk_desc_kds',
    },
    {
      id: 'cfd',
      pkg: 'com.clickgroup.pos.cfd',
      asset: 'CFD.apk',
      icon: '/app-icons/cfd.png',
      nameKey: 'apk_app_cfd',
      descKey: 'apk_desc_cfd',
    },
  ] as const
).map(a => ({ ...a, url: `${APK_DOWNLOAD_BASE}/${a.asset}` }))

/**
 * Direct link to the current cashier APK — the no-frills fallback when the
 * in-app updater can't run (e.g. an APK built before the native Updater
 * plugin). See docs/APP_UPDATES.md.
 */
export const CASHIER_APK_URL = `${APK_DOWNLOAD_BASE}/Cashier.apk`

/** Shape of /android-latest.json. */
export interface AndroidManifest {
  flavors?: Record<string, { versionCode?: number; versionName?: string; url?: string; notes?: string }>
}

/**
 * Fetch the published android-latest.json so the download page can show each
 * app's current version / release notes. Best-effort — callers render fine
 * without it.
 */
export async function fetchAndroidManifest(): Promise<AndroidManifest | null> {
  try {
    const res = await fetch(ANDROID_MANIFEST_URL, { cache: 'no-store', signal: AbortSignal.timeout(10_000) })
    if (!res.ok) return null
    return (await res.json()) as AndroidManifest
  } catch {
    return null
  }
}

// ── Timeout guard ───────────────────────────────────────────────
// A missing/old native plugin can leave a bridge call pending forever, and a
// stalled fetch has no deadline of its own — never let either freeze the UI.
function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms)
    p.then(
      v => {
        clearTimeout(timer)
        resolve(v)
      },
      e => {
        clearTimeout(timer)
        reject(e)
      },
    )
  })
}

// ── Runtime detection ────────────────────────────────────────────
export function getRuntime(): AppRuntime {
  if (typeof window === 'undefined') return 'web'
  /* eslint-disable @typescript-eslint/no-explicit-any */
  const w = window as any
  if (w.electronAPI?.isElectron) return 'electron'
  const cap = w.Capacitor
  if (cap?.isNativePlatform?.() || cap?.isNative) return 'android'
  /* eslint-enable @typescript-eslint/no-explicit-any */
  return 'web'
}

// ── Android Capacitor plugin handle (lazy) ───────────────────────
// loadUpdater() only fills `_updater` — never resolve a promise with the plugin
// itself. A Capacitor plugin proxy answers every property, `then` included, so
// awaiting it (or returning it from an async function) calls a native
// Updater.then() that never settles: every Android version read, update check
// and download used to hang right here.
/* eslint-disable-next-line @typescript-eslint/no-explicit-any */
let _updater: any = null
async function loadUpdater(): Promise<void> {
  if (_updater) return
  // Prefer the already-loaded global — `@capacitor/core` is a lazy chunk, and a
  // stalled chunk fetch would hang the whole check with no way to recover.
  /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
  const glob = (window as any)?.Capacitor?.registerPlugin
  const registerPlugin: (name: string) => unknown =
    typeof glob === 'function'
      ? glob
      : (await withTimeout(import('@capacitor/core'), 5000, 'load @capacitor/core')).registerPlugin
  _updater = registerPlugin('Updater')
}

// ── Current installed version ────────────────────────────────────
export async function getCurrentVersion(): Promise<string> {
  const rt = getRuntime()
  try {
    if (rt === 'electron') {
      /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
      return String(await (window as any).electronAPI.updates.getVersion())
    }
    if (rt === 'android') {
      await loadUpdater()
      /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
      const r = await withTimeout<any>(_updater.getCurrentVersion(), 4000, 'Updater.getCurrentVersion')
      return String(r?.versionName ?? '—')
    }
  } catch {
    /* fall through to build stamp */
  }
  return process.env.NEXT_PUBLIC_APP_VERSION ?? '—'
}

// ── Check for an update ──────────────────────────────────────────
export async function checkForUpdate(): Promise<UpdateInfo> {
  const runtime = getRuntime()
  const current = await getCurrentVersion()

  if (runtime === 'electron') {
    /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
    const r = await (window as any).electronAPI.updates.check()
    return {
      runtime,
      current,
      latest: r?.version ?? null,
      available: !!r?.available,
      notes: r?.notes ?? null,
      url: null,
    }
  }

  if (runtime === 'android') {
    // Overall deadline — no single await below may leave the UI stuck on
    // "Checking…". Anything slower than this surfaces as a normal error.
    return withTimeout(checkAndroid(runtime, current), 20_000, 'checkForUpdate(android)')
  }

  // web — always current
  return { runtime, current, latest: current, available: false, notes: null, url: null }
}

// Android update check, split out so checkForUpdate() can put an overall
// deadline around it — see the withTimeout() call above.
async function checkAndroid(runtime: AppRuntime, current: string): Promise<UpdateInfo> {
  await loadUpdater()

  // An APK built before the native Updater plugin leaves this call pending
  // forever — time out and treat it as "plugin missing" rather than freeze.
  /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
  let info: any = null
  try {
    /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
    info = await withTimeout<any>(_updater.getCurrentVersion(), 4000, 'Updater.getCurrentVersion')
  } catch {
    /* legacy APK without the plugin, or a wedged bridge */
  }
  const pluginMissing = !info
  const pkg = String(info?.packageName ?? 'com.clickgroup.pos')
  const currentCode = Number(info?.versionCode ?? 0)

  const res = await fetch(ANDROID_MANIFEST_URL, {
    cache: 'no-store',
    signal: AbortSignal.timeout(12_000),
  })
  if (!res.ok) throw new Error(`Release manifest returned ${res.status}`)
  const manifest = await res.json()
  const entry = manifest?.flavors?.[pkg]
  if (!entry) {
    return { runtime, current, latest: null, available: false, notes: null, url: null, pluginMissing }
  }
  // With no readable install code (legacy APK) the compare can't be trusted —
  // surface the update anyway so the user can install it by hand.
  const available = pluginMissing ? true : Number(entry.versionCode ?? 0) > currentCode
  return {
    runtime,
    current,
    latest: entry.versionName ?? null,
    available,
    notes: entry.notes ?? null,
    url: available ? (entry.url ?? null) : null,
    pluginMissing,
  }
}

// ── Download (+ install on android) ──────────────────────────────
export async function downloadUpdate(url: string | null, onProgress?: (percent: number) => void): Promise<void> {
  const runtime = getRuntime()

  if (runtime === 'electron') {
    // progress + completion arrive via subscribeUpdateEvents()
    /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
    await (window as any).electronAPI.updates.download()
    return
  }

  if (runtime === 'android') {
    if (!url) throw new Error('No download URL for this build')
    await loadUpdater()
    const u = _updater
    /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
    let handle: any
    if (onProgress) {
      /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
      handle = await u.addListener('progress', (e: any) => onProgress(Number(e?.percent ?? 0)))
    }
    try {
      // resolves once the OS package-installer intent has been launched
      await u.downloadAndInstall({ url })
    } finally {
      handle?.remove?.()
    }
  }
}

// ── Restart to apply (electron only) ─────────────────────────────
export async function installUpdate(): Promise<void> {
  if (getRuntime() === 'electron') {
    /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
    await (window as any).electronAPI.updates.install()
  }
  // android: the installer intent is fired inside downloadAndInstall()
}

// ── Electron push events (progress / lifecycle) ──────────────────
export function subscribeUpdateEvents(cb: (e: UpdateEvent) => void): () => void {
  if (getRuntime() !== 'electron') return () => {}
  /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
  const dispose = (window as any).electronAPI.updates.onEvent(cb)
  return typeof dispose === 'function' ? dispose : () => {}
}

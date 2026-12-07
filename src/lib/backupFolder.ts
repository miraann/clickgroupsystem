'use client'

// Where this device saves the backup file made when the day is closed.
// The folder belongs to the device, not the restaurant, so it is kept on the
// device:
//   desktop  — ClickGroup desktop app: native folder dialog, full path, the app writes the file.
//   browser  — Chrome / Edge: the browser's folder picker; the folder handle is kept in IndexedDB.
//   download — anything else (tablets, Safari, Firefox, older desktop app): a normal download.

export type BackupMode = 'desktop' | 'browser' | 'download'

interface DesktopBackupApi {
  getFolder: () => Promise<{ dir: string | null }>
  chooseFolder: () => Promise<{ ok: boolean; dir?: string; canceled?: boolean; error?: string }>
  clearFolder: () => Promise<{ ok: boolean }>
  save: (name: string, data: Uint8Array) => Promise<{ ok: boolean; file?: string; code?: string; error?: string }>
}

type PermissionMode = { mode: 'readwrite' }
interface DirHandle extends FileSystemDirectoryHandle {
  queryPermission?: (d: PermissionMode) => Promise<PermissionState>
  requestPermission?: (d: PermissionMode) => Promise<PermissionState>
}
type PickerWindow = Window & {
  showDirectoryPicker?: (o?: { id?: string; mode?: 'readwrite'; startIn?: string }) => Promise<DirHandle>
  electronAPI?: { isElectron?: boolean; backup?: DesktopBackupApi }
}

const w = () => (typeof window === 'undefined' ? null : (window as PickerWindow))

function desktopApi(): DesktopBackupApi | null {
  return w()?.electronAPI?.backup ?? null
}

export function backupMode(): BackupMode {
  const win = w()
  if (!win) return 'download'
  if (desktopApi()) return 'desktop'
  // Desktop app 1.0.3 and older refuse the browser's file-system permission.
  if (win.electronAPI?.isElectron) return 'download'
  if (typeof win.showDirectoryPicker === 'function') return 'browser'
  return 'download'
}

// ── IndexedDB (browser mode) ──────────────────────────────────────
const DB = 'clickgroup-backup'
const STORE = 'kv'
const KEY = 'folder'

function idb<T>(fn: (s: IDBObjectStore) => IDBRequest, mode: IDBTransactionMode = 'readonly'): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB, 1)
    open.onupgradeneeded = () => open.result.createObjectStore(STORE)
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const req = fn(db.transaction(STORE, mode).objectStore(STORE))
      req.onsuccess = () => {
        resolve(req.result as T)
        db.close()
      }
      req.onerror = () => {
        reject(req.error)
        db.close()
      }
    }
  })
}

const storedHandle = () => idb<DirHandle | undefined>(s => s.get(KEY)).catch(() => undefined)

// ── Public API ────────────────────────────────────────────────────

/** The folder chosen on this device, as text to show (full path on desktop, folder name in a browser). */
export async function getBackupFolder(): Promise<string | null> {
  const mode = backupMode()
  if (mode === 'desktop')
    return (
      (
        await desktopApi()!
          .getFolder()
          .catch(() => ({ dir: null }))
      ).dir ?? null
    )
  if (mode === 'browser') return (await storedHandle())?.name ?? null
  return null
}

/** Ask the user for a folder. Returns its label, or null when they cancel. */
export async function chooseBackupFolder(): Promise<string | null> {
  const mode = backupMode()
  if (mode === 'desktop') {
    const r = await desktopApi()!.chooseFolder()
    if (r.canceled) return null
    if (!r.ok || !r.dir) throw new Error(r.error || 'Could not use that folder')
    return r.dir
  }
  if (mode === 'browser') {
    let handle: DirHandle
    try {
      handle = await w()!.showDirectoryPicker!({ id: 'clickgroup-backups', mode: 'readwrite', startIn: 'documents' })
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return null
      throw e
    }
    await idb(s => s.put(handle, KEY), 'readwrite')
    return handle.name
  }
  return null
}

export async function clearBackupFolder(): Promise<void> {
  const mode = backupMode()
  if (mode === 'desktop') await desktopApi()!.clearFolder()
  else if (mode === 'browser') await idb(s => s.delete(KEY), 'readwrite').catch(() => {})
}

/**
 * Browser mode only: make sure the page may write to the folder. Call this
 * straight from the click, before any slow work: the browser only shows its
 * permission prompt right after a click. False when the user refused.
 */
export async function ensureBackupFolderAccess(): Promise<boolean> {
  if (backupMode() !== 'browser') return true
  const handle = await storedHandle()
  if (!handle?.queryPermission || !handle.requestPermission) return true // nothing chosen → download
  const opts: PermissionMode = { mode: 'readwrite' }
  if ((await handle.queryPermission(opts)) === 'granted') return true
  return (await handle.requestPermission(opts)) === 'granted'
}

function download(name: string, data: Uint8Array) {
  const url = URL.createObjectURL(new Blob([data as BlobPart], { type: 'application/octet-stream' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

/** Save the file to the chosen folder (or download it). Returns where it went, for showing. */
export async function saveBackupFile(name: string, data: Uint8Array): Promise<string> {
  const mode = backupMode()
  if (mode === 'desktop') {
    const r = await desktopApi()!.save(name, data)
    if (r.ok && r.file) return r.file
    if (r.code !== 'no_folder') throw new Error(r.error || 'Could not save the backup')
  } else if (mode === 'browser') {
    const handle = await storedHandle()
    if (handle) {
      const file = await handle.getFileHandle(name, { create: true })
      const out = await file.createWritable()
      await out.write(data as BufferSource)
      await out.close()
      return `${handle.name}/${name}`
    }
  }
  download(name, data)
  return name
}

/** "clickgroup-<restaurant>-<YYYY-MM-DD>.cgbak" (encrypted), safe as a Windows / Android file name. */
export function backupFileName(restaurantName: string | undefined, restaurantId: string, businessDate: string) {
  const base =
    (restaurantName ?? '')
      .trim()
      .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '')
      .replace(/\s+/g, '-')
      .replace(/\.+$/, '')
      .slice(0, 40) || restaurantId.slice(0, 8)
  return `clickgroup-${base}-${businessDate}.cgbak`
}

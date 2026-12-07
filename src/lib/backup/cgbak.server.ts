import 'server-only'
import {
  constants,
  createCipheriv,
  createDecipheriv,
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPair,
  privateDecrypt,
  publicEncrypt,
  randomBytes,
  scrypt,
  type KeyObject,
} from 'node:crypto'
import { gunzipSync, gzipSync } from 'node:zlib'

// Encrypted backup files (.cgbak).
//
// Each restaurant has one RSA key pair (restaurant_backup_keys). Closing the
// day needs only the public key, so a cashier can make a backup without
// knowing the password. The private key is stored sealed with the owner's
// backup password (scrypt → AES-256-GCM), and a copy of that sealed key is
// put in every file, so a file can be opened years later with nothing but the
// file and its password. Without the password the file cannot be opened —
// there is no back door, here or anywhere else.
//
// File layout:  "CGBAK1" | header length (uint32 BE) | header JSON | ciphertext | GCM tag (16)
// The header (restaurant id, date, the sealed keys) is authenticated with the
// data, so it cannot be swapped or edited.

const MAGIC = Buffer.from('CGBAK1', 'ascii')
const TAG_LEN = 16
const MAX_HEADER = 64 * 1024
const KDF = { N: 2 ** 16, r: 8, p: 1 } // ~64 MB, a few hundred ms per try
const MAXMEM = 192 * 1024 * 1024

export const MIN_BACKUP_PASSWORD = 8

export interface SealedKey {
  kdf: 'scrypt'
  N: number
  r: number
  p: number
  salt: string
  iv: string
  tag: string
  ct: string
}

export interface BackupKeyRecord {
  key_id: string
  public_key: string
  private_key_enc: SealedKey
}

export interface BackupHeader {
  v: 1
  kid: string
  rid: string
  business_date: string
  created_at: string
  enc: 'A256GCM'
  wrap: 'RSA-OAEP-256'
  wrapped_key: string
  iv: string
  priv: SealedKey
}

const b64 = (b: Buffer) => b.toString('base64')
const unb64 = (s: string) => Buffer.from(s, 'base64')
const norm = (password: string) => password.normalize('NFC')

function deriveKey(password: string, salt: Buffer, k: Pick<SealedKey, 'N' | 'r' | 'p'>): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(norm(password), salt, 32, { N: k.N, r: k.r, p: k.p, maxmem: MAXMEM }, (err, key) =>
      err ? reject(err) : resolve(key),
    ),
  )
}

async function sealPrivateKey(der: Buffer, password: string): Promise<SealedKey> {
  const salt = randomBytes(16)
  const iv = randomBytes(12)
  const kek = await deriveKey(password, salt, KDF)
  const c = createCipheriv('aes-256-gcm', kek, iv)
  const ct = Buffer.concat([c.update(der), c.final()])
  return { kdf: 'scrypt', ...KDF, salt: b64(salt), iv: b64(iv), tag: b64(c.getAuthTag()), ct: b64(ct) }
}

/** The private key, or null when the password is wrong. */
async function openPrivateKey(sealed: SealedKey, password: string): Promise<KeyObject | null> {
  // Refuse absurd work factors from a file before spending memory on them.
  if (sealed?.kdf !== 'scrypt' || sealed.N > 2 ** 20 || sealed.r > 16 || sealed.p > 4) return null
  try {
    const kek = await deriveKey(password, unb64(sealed.salt), sealed)
    const d = createDecipheriv('aes-256-gcm', kek, unb64(sealed.iv))
    d.setAuthTag(unb64(sealed.tag))
    const der = Buffer.concat([d.update(unb64(sealed.ct)), d.final()])
    return createPrivateKey({ key: der, format: 'der', type: 'pkcs8' })
  } catch {
    return null
  }
}

function keyId(publicPem: string): string {
  const der = createPublicKey(publicPem).export({ type: 'spki', format: 'der' })
  return createHash('sha256').update(der).digest('hex').slice(0, 16)
}

/** A new key pair, its private half sealed with `password`. */
export async function createBackupKey(password: string): Promise<BackupKeyRecord> {
  const { publicKey, privateKey } = await new Promise<{ publicKey: string; privateKey: Buffer }>((resolve, reject) =>
    generateKeyPair(
      'rsa',
      {
        modulusLength: 3072,
        publicKeyEncoding: { type: 'spki', format: 'pem' },
        privateKeyEncoding: { type: 'pkcs8', format: 'der' },
      },
      (err, pub, priv) => (err ? reject(err) : resolve({ publicKey: pub, privateKey: priv })),
    ),
  )
  return {
    key_id: keyId(publicKey),
    public_key: publicKey,
    private_key_enc: await sealPrivateKey(privateKey, password),
  }
}

/** Same key pair, new password. Null when `oldPassword` is wrong. */
export async function changeBackupPassword(
  record: BackupKeyRecord,
  oldPassword: string,
  newPassword: string,
): Promise<SealedKey | null> {
  const key = await openPrivateKey(record.private_key_enc, oldPassword)
  if (!key) return null
  return sealPrivateKey(key.export({ type: 'pkcs8', format: 'der' }), newPassword)
}

export async function checkBackupPassword(record: BackupKeyRecord, password: string): Promise<boolean> {
  return !!(await openPrivateKey(record.private_key_enc, password))
}

/** Encrypt a backup for the restaurant whose key this is. */
export function sealBackup(
  payload: unknown,
  record: BackupKeyRecord,
  meta: { rid: string; business_date: string },
): Buffer {
  const plain = gzipSync(Buffer.from(JSON.stringify(payload), 'utf8'), { level: 6 })
  const fileKey = randomBytes(32)
  const iv = randomBytes(12)
  const wrapped = publicEncrypt(
    { key: record.public_key, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' },
    fileKey,
  )
  const header: BackupHeader = {
    v: 1,
    kid: record.key_id,
    rid: meta.rid,
    business_date: meta.business_date,
    created_at: new Date().toISOString(),
    enc: 'A256GCM',
    wrap: 'RSA-OAEP-256',
    wrapped_key: b64(wrapped),
    iv: b64(iv),
    priv: record.private_key_enc,
  }
  const hb = Buffer.from(JSON.stringify(header), 'utf8')
  const len = Buffer.alloc(4)
  len.writeUInt32BE(hb.length)
  const aad = Buffer.concat([MAGIC, len, hb])
  const c = createCipheriv('aes-256-gcm', fileKey, iv)
  c.setAAD(aad)
  const ct = Buffer.concat([c.update(plain), c.final()])
  return Buffer.concat([aad, ct, c.getAuthTag()])
}

/** The readable part of a .cgbak file, or null if it isn't one. */
export function readBackupHeader(file: Buffer): { header: BackupHeader; aad: Buffer; body: Buffer } | null {
  if (file.length < MAGIC.length + 4 + TAG_LEN || !file.subarray(0, MAGIC.length).equals(MAGIC)) return null
  const n = file.readUInt32BE(MAGIC.length)
  const start = MAGIC.length + 4
  if (n < 2 || n > MAX_HEADER || start + n + TAG_LEN > file.length) return null
  try {
    const header = JSON.parse(file.subarray(start, start + n).toString('utf8')) as BackupHeader
    if (header?.v !== 1 || typeof header.wrapped_key !== 'string' || typeof header.rid !== 'string') return null
    return { header, aad: file.subarray(0, start + n), body: file.subarray(start + n) }
  } catch {
    return null
  }
}

export type OpenResult =
  | { ok: true; header: BackupHeader; payload: unknown }
  | { ok: false; code: 'not_a_backup' | 'wrong_password' | 'damaged' }

/**
 * Decrypt a .cgbak file. The password opens the key copy inside the file (the
 * password at the time it was made); if `current` is the same key pair, the
 * owner's current password works too.
 */
export async function openBackup(
  file: Buffer,
  password: string,
  current?: BackupKeyRecord | null,
): Promise<OpenResult> {
  const parsed = readBackupHeader(file)
  if (!parsed) return { ok: false, code: 'not_a_backup' }
  const { header, aad, body } = parsed

  let key = await openPrivateKey(header.priv, password)
  if (!key && current && current.key_id === header.kid) key = await openPrivateKey(current.private_key_enc, password)
  if (!key) return { ok: false, code: 'wrong_password' }

  try {
    const fileKey = privateDecrypt(
      { key, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' },
      unb64(header.wrapped_key),
    )
    const d = createDecipheriv('aes-256-gcm', fileKey, unb64(header.iv))
    d.setAAD(aad)
    d.setAuthTag(body.subarray(body.length - TAG_LEN))
    const plain = Buffer.concat([d.update(body.subarray(0, body.length - TAG_LEN)), d.final()])
    return {
      ok: true,
      header,
      payload: JSON.parse(gunzipSync(plain, { maxOutputLength: 512 * 1024 * 1024 }).toString('utf8')),
    }
  } catch {
    return { ok: false, code: 'damaged' }
  }
}

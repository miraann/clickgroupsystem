// Offline-edition licence and renewal codes.
//
// A code says "restaurant X may use the offline edition on PC P until day D".
// It is signed with an Ed25519 private key that only the cloud (seller panel)
// has; the desktop app carries just the public key, so codes can't be made up
// or edited on the restaurant's PC, and can be checked with no internet.
// P is the PC's Install ID (installIdOf: from the key pair the PC makes at
// first run), so a code works on that one PC only.
//
// Layout: version (1 byte) | restaurant id (16) | valid-until day (uint16,
// days since 2024-01-01) | install id (10) | nonce (4) — then the 64-byte
// signature. Written in Crockford base32 (no I, L, O, U; case-insensitive) in
// groups of five, after "CG2-", so it survives being read out or pasted.
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

const VERSION = 2
const PAYLOAD_LEN = 33
const EPOCH = Date.UTC(2024, 0, 1)
const DAY = 86400000
const PREFIX = 'CG2-'
// Signed together with the payload, so the key can't be tricked into signing
// something that also reads as a licence elsewhere.
const CONTEXT = Buffer.from('clickgroup-offline-license:')
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

// The seller's public key. Built into the code on purpose: packaged builds
// trust nothing else (see trustedPublicKey).
const EMBEDDED_PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAyHo6v4CNzP9fY5xAsQwoxBTdWl3L+HxGJmulxwsez54=
-----END PUBLIC KEY-----
`
// Written into the staged runtime by electron-offline/scripts/assemble.mjs.
const PACKAGED = fs.existsSync(path.join(__dirname, 'build.json'))

function base32(buf) {
  let bits = 0,
    value = 0,
    out = ''
  for (const byte of buf) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31]
  return out
}

function unbase32(text) {
  const clean = text
    .toUpperCase()
    .replace(/[IL]/g, '1')
    .replace(/O/g, '0')
    .replace(/[^0-9A-Z]/g, '')
  let bits = 0,
    value = 0
  const out = []
  for (const ch of clean) {
    const v = ALPHABET.indexOf(ch)
    if (v < 0) throw new Error('bad character')
    value = (value << 5) | v
    bits += 5
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255)
      bits -= 8
    }
  }
  return Buffer.from(out)
}

const dayOf = isoDate => Math.round((Date.parse(`${isoDate}T00:00:00Z`) - EPOCH) / DAY)
const dateOf = day => new Date(EPOCH + day * DAY).toISOString().slice(0, 10)
const uuidBytes = id => Buffer.from(String(id).replace(/-/g, ''), 'hex')
const uuidText = b => b.toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')

/** A PC's Install ID ("XXXX-XXXX-XXXX-XXXX") from its public key (SPKI DER, Buffer or base64). */
function installIdOf(publicKeyDer) {
  const der = Buffer.isBuffer(publicKeyDer) ? publicKeyDer : Buffer.from(String(publicKeyDer), 'base64')
  return formatInstallId(crypto.createHash('sha256').update(der).digest().subarray(0, 10))
}
const formatInstallId = bytes => base32(bytes).match(/.{4}/g).join('-')

/** The 10 bytes of an Install ID as typed (dashes, spaces, lower case and I/L/O mix-ups allowed), or null. */
function installIdBytes(text) {
  try {
    const b = unbase32(String(text || ''))
    return b.length === 10 ? b : null
  } catch {
    return null
  }
}
/** Normalised Install ID, or null if it isn't one. */
const normalizeInstallId = text => {
  const b = installIdBytes(text)
  return b ? formatInstallId(b) : null
}

function payloadBytes({ restaurantId, validUntil, installId, nonce }) {
  const rid = uuidBytes(restaurantId)
  if (rid.length !== 16) throw new Error('restaurantId must be a UUID')
  const day = dayOf(validUntil)
  if (!Number.isInteger(day) || day < 0 || day > 0xffff)
    throw new Error('validUntil must be a YYYY-MM-DD date after 2024')
  const inst = installIdBytes(installId)
  if (!inst) throw new Error('installId must be an Install ID (XXXX-XXXX-XXXX-XXXX)')
  const b = Buffer.alloc(PAYLOAD_LEN)
  b[0] = VERSION
  rid.copy(b, 1)
  b.writeUInt16BE(day, 17)
  inst.copy(b, 19)
  nonce.copy(b, 29)
  return b
}

/** Make a code. privateKey: a KeyObject, PEM, or base64 of the PKCS#8 DER. */
function createLicense({ restaurantId, validUntil, installId }, privateKey) {
  const payload = payloadBytes({ restaurantId, validUntil, installId, nonce: crypto.randomBytes(4) })
  const sig = crypto.sign(null, Buffer.concat([CONTEXT, payload]), toPrivateKey(privateKey))
  return (
    PREFIX +
    base32(Buffer.concat([payload, sig]))
      .match(/.{1,5}/g)
      .join('-')
  )
}

/**
 * Check a code. Returns { ok: true, restaurantId, validUntil, installId, nonce } or
 * { ok: false, reason } — `reason` is safe to show the user.
 */
function verifyLicense(code, publicKey) {
  if (!publicKey) return { ok: false, reason: 'This copy of the app has no licence key — contact your seller.' }
  let raw
  try {
    raw = unbase32(
      String(code || '')
        .trim()
        .replace(/^CG[0-9]-?/i, ''),
    )
  } catch {
    raw = null
  }
  if (raw && raw[0] === 1)
    return { ok: false, reason: 'That is an old licence code. Ask your seller for a new one for this PC.' }
  if (!raw || raw.length !== PAYLOAD_LEN + 64 || raw[0] !== VERSION)
    return { ok: false, reason: 'That code is not complete or not a ClickGroup licence code.' }
  const payload = raw.subarray(0, PAYLOAD_LEN)
  const good = crypto.verify(null, Buffer.concat([CONTEXT, payload]), toPublicKey(publicKey), raw.subarray(PAYLOAD_LEN))
  if (!good) return { ok: false, reason: 'That code is not valid — check it was copied exactly.' }
  return {
    ok: true,
    restaurantId: uuidText(payload.subarray(1, 17)),
    validUntil: dateOf(payload.readUInt16BE(17)),
    installId: formatInstallId(payload.subarray(19, 29)),
    nonce: payload.subarray(29, 33).toString('hex'),
  }
}

function toPrivateKey(k) {
  if (k instanceof crypto.KeyObject) return k
  const s = String(k).trim()
  return s.startsWith('-----')
    ? crypto.createPrivateKey(s)
    : crypto.createPrivateKey({ key: Buffer.from(s, 'base64'), format: 'der', type: 'pkcs8' })
}

function toPublicKey(k) {
  if (k instanceof crypto.KeyObject) return k
  const s = String(k).trim()
  return s.startsWith('-----')
    ? crypto.createPublicKey(s)
    : crypto.createPublicKey({ key: Buffer.from(s, 'base64'), format: 'der', type: 'spki' })
}

/**
 * The public key this copy of the app trusts: always the built-in one in a
 * packaged app. Running from source (development, tests) CG_LICENSE_PUBLIC_KEY
 * may replace it, e.g. with offline/scripts/dev.mjs's local test key.
 */
function trustedPublicKey() {
  if (!PACKAGED && process.env.CG_LICENSE_PUBLIC_KEY) return process.env.CG_LICENSE_PUBLIC_KEY
  return EMBEDDED_PUBLIC_KEY
}

function generateKeyPair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519')
  return {
    publicPem: publicKey.export({ type: 'spki', format: 'pem' }),
    privateBase64: privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'),
  }
}

module.exports = {
  createLicense,
  verifyLicense,
  trustedPublicKey,
  generateKeyPair,
  installIdOf,
  normalizeInstallId,
  EMBEDDED_PUBLIC_KEY,
}

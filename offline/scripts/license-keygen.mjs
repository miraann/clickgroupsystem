// Make a new key pair for offline licence / renewal codes (a key rotation).
//
//   node offline/scripts/license-keygen.mjs --out E:\clickgroup-security\keys
//
// --out must be a folder OUTSIDE this repository: the private key never goes
// near the code. It writes there
//   offline-license-private-<date>.txt  the PRIVATE key — the value for Vercel's
//                                       OFFLINE_LICENSE_PRIVATE_KEY. Never printed.
//   offline-license-public-<date>.pem   the public key
// and prints only the public key and its fingerprint. Put the public key into
// EMBEDDED_PUBLIC_KEY in offline/runtime/license.cjs; every desktop build made
// after that accepts only codes signed by the new private key.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const i = process.argv.indexOf('--out')
const out = i > 0 && process.argv[i + 1] ? path.resolve(process.argv[i + 1]) : null
const inside = p => {
  const rel = path.relative(repo, p)
  return !rel.startsWith('..') && !path.isAbsolute(rel)
}
if (!out || inside(out)) {
  console.error('Give --out <folder> outside this repository, e.g. --out E:\\clickgroup-security\\keys')
  process.exit(1)
}

const day = new Date().toISOString().slice(0, 10)
const privFile = path.join(out, `offline-license-private-${day}.txt`)
const pubFile = path.join(out, `offline-license-public-${day}.pem`)
const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519')
const pubPem = publicKey.export({ type: 'spki', format: 'pem' })
const fp = crypto
  .createHash('sha256')
  .update(publicKey.export({ type: 'spki', format: 'der' }))
  .digest('hex')

fs.mkdirSync(out, { recursive: true })
// wx: never replace a key that may already be in use.
fs.writeFileSync(privFile, privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64') + '\n', {
  flag: 'wx',
  mode: 0o600,
})
fs.writeFileSync(pubFile, pubPem, { flag: 'wx' })

console.log(`Private key written to ${privFile} (not shown).`)
console.log(`Public key written to ${pubFile}:`)
console.log(pubPem.trim())
console.log(`Fingerprint: ${fp.slice(0, 16)}`)

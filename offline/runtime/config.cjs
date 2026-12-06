// Paths, ports and per-install secrets for the offline backend.
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { sign } = require('./jwt.cjs')
const { installIdOf } = require('./license.cjs')

const DEFAULT_PORTS = {
  gateway: 4100, // the only port other devices (waiter tablets) talk to
  next: 4101,
  postgrest: 4102,
  postgres: 4103,
}

const SCHEMA_DIR = path.resolve(__dirname, '..', 'schema')

// The online system: activation (first run) and sales upload talk to it.
const CLOUD_URL = 'https://clickgroupsystem.vercel.app'

const rnd = n => crypto.randomBytes(n).toString('hex')

/**
 * Fills in any secret this install doesn't have yet (older installs gain the
 * install key here). Returns whether something was added.
 */
function completeSecrets(secrets) {
  let changed = false
  const need = (key, make) => {
    if (!secrets[key]) {
      secrets[key] = make()
      changed = true
    }
  }
  need('jwtSecret', () => rnd(32)) // signs every API token (PostgREST + auth)
  need('pgPassword', () => rnd(16)) // `postgres` superuser
  need('authenticatorPassword', () => rnd(16)) // the role PostgREST logs in as
  need('sessionSecret', () => rnd(32)) // the app's own SESSION_SECRET cookies
  // This PC's identity: its licence codes name the Install ID made from it, and
  // it signs the PC's check-ins with the online system. Kept for good, so the
  // ID stays the same through updates and reinstalls (the data folder stays).
  need('installKey', () =>
    crypto.generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'),
  )
  return changed
}

/**
 * The install's secrets. The desktop app keeps them encrypted for the Windows
 * account (electron-offline/main.js) and hands them over in CG_SECRETS; run
 * from source they live in <dataDir>/secrets.json.
 */
function loadSecrets(dataDir) {
  if (process.env.CG_SECRETS) return JSON.parse(process.env.CG_SECRETS)
  const file = path.join(dataDir, 'secrets.json')
  let secrets = {}
  try {
    secrets = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    /* first run */
  }
  if (completeSecrets(secrets)) fs.writeFileSync(file, JSON.stringify(secrets, null, 2), { mode: 0o600 })
  return secrets
}

function installOf(secrets) {
  const privateKey = crypto.createPrivateKey({
    key: Buffer.from(secrets.installKey, 'base64'),
    format: 'der',
    type: 'pkcs8',
  })
  const publicDer = crypto.createPublicKey(privateKey).export({ type: 'spki', format: 'der' })
  return {
    id: installIdOf(publicDer),
    publicKey: publicDer.toString('base64'),
    sign: data => crypto.sign(null, Buffer.from(data), privateKey).toString('base64'),
  }
}

/**
 * @param {object} o
 * @param {string} o.dataDir    where the database, uploads, logs and secrets live
 * @param {string} o.vendorDir  holds pgsql/ (PostgreSQL binaries) and postgrest/
 * @param {Partial<typeof DEFAULT_PORTS>} [o.ports]
 */
function loadConfig({ dataDir, vendorDir, ports = {} }) {
  fs.mkdirSync(dataDir, { recursive: true })
  const logDir = path.join(dataDir, 'logs')
  fs.mkdirSync(logDir, { recursive: true })

  const secrets = loadSecrets(dataDir)
  const p = { ...DEFAULT_PORTS, ...ports }
  // No exp: these are the install's long-lived API keys, like Supabase's.
  const anonKey = sign({ iss: 'clickgroup-offline', role: 'anon' }, secrets.jwtSecret)
  const serviceKey = sign({ iss: 'clickgroup-offline', role: 'service_role' }, secrets.jwtSecret)

  return {
    dataDir,
    logDir,
    pgData: path.join(dataDir, 'pg'),
    storageDir: path.join(dataDir, 'storage'),
    schemaDir: SCHEMA_DIR,
    pgBin: path.join(vendorDir, 'pgsql', 'bin'),
    postgrestExe: path.join(vendorDir, 'postgrest', process.platform === 'win32' ? 'postgrest.exe' : 'postgrest'),
    ports: p,
    secrets,
    install: installOf(secrets),
    anonKey,
    serviceKey,
    cloudUrl: (process.env.CG_CLOUD_URL || CLOUD_URL).replace(/\/+$/, ''),
    /** node-postgres config for the superuser (gateway auth + realtime). */
    pg: {
      host: '127.0.0.1',
      port: p.postgres,
      user: 'postgres',
      database: 'postgres',
      password: secrets.pgPassword,
    },
  }
}

module.exports = { loadConfig, completeSecrets, DEFAULT_PORTS, CLOUD_URL }

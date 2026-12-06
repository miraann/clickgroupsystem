// PostgREST — the same REST engine Supabase runs behind /rest/v1, so every
// `supabase.from(...)` / `.rpc(...)` call in the app works unchanged.
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')
const { spawn, execFileSync } = require('node:child_process')

// Settings go in PostgREST's environment (PGRST_*), so the secrets in them are
// never written to disk. Older versions of the app wrote postgrest.conf.
function confEnv(cfg) {
  fs.rmSync(path.join(cfg.dataDir, 'postgrest.conf'), { force: true })
  return {
    PGRST_DB_URI: `postgres://authenticator:${cfg.secrets.authenticatorPassword}@127.0.0.1:${cfg.ports.postgres}/postgres`,
    PGRST_DB_SCHEMAS: 'public',
    PGRST_DB_ANON_ROLE: 'anon',
    PGRST_DB_EXTRA_SEARCH_PATH: 'public, extensions',
    PGRST_DB_POOL: '10',
    PGRST_JWT_SECRET: cfg.secrets.jwtSecret,
    PGRST_SERVER_HOST: '127.0.0.1',
    PGRST_SERVER_PORT: String(cfg.ports.postgrest),
    PGRST_LOG_LEVEL: 'error',
  }
}

function ping(port) {
  return new Promise(resolve => {
    const req = http.get({ host: '127.0.0.1', port, path: '/', timeout: 1000 }, res => {
      res.resume()
      resolve(res.statusCode < 500)
    })
    req.on('error', () => resolve(false))
    req.on('timeout', () => {
      req.destroy()
      resolve(false)
    })
  })
}

// A PostgREST left running by a crashed app would hold the port (and keep
// serving with old settings). Its PID is in a file; stop it only if that PID
// still belongs to postgrest, since Windows reuses PIDs.
function stopLeftover(cfg, log) {
  const pidFile = path.join(cfg.dataDir, 'postgrest.pid')
  let pid = 0
  try {
    pid = Number(fs.readFileSync(pidFile, 'utf8'))
  } catch {
    return
  }
  let name = ''
  try {
    name =
      process.platform === 'win32'
        ? execFileSync('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], {
            encoding: 'utf8',
            windowsHide: true,
          })
            .split(',')[0]
            .replace(/"/g, '')
        : fs.readFileSync(`/proc/${pid}/comm`, 'utf8').trim()
  } catch {
    /* gone */
  }
  fs.rmSync(pidFile, { force: true })
  if (pid && /^postgrest(\.exe)?$/i.test(name)) {
    log(`[postgrest] stopping a leftover instance (pid ${pid})`)
    try {
      process.kill(pid)
    } catch {
      /* already gone */
    }
    return true
  }
  return false
}

async function start(cfg, log = console.log) {
  // Give Windows a moment to release the port of a stopped leftover.
  if (stopLeftover(cfg, log)) await new Promise(r => setTimeout(r, 1000))
  const out = fs.openSync(path.join(cfg.logDir, 'postgrest.log'), 'a')
  log(`[postgrest] starting on 127.0.0.1:${cfg.ports.postgrest}`)
  const { CG_SECRETS: _secrets, ...parentEnv } = process.env // eslint-disable-line @typescript-eslint/no-unused-vars
  const child = spawn(cfg.postgrestExe, [], {
    // postgrest.exe links libpq.dll, which ships with the PostgreSQL binaries.
    env: { ...parentEnv, ...confEnv(cfg), PATH: `${cfg.pgBin}${path.delimiter}${process.env.PATH}` },
    stdio: ['ignore', out, out],
    windowsHide: true,
  })
  const pidFile = path.join(cfg.dataDir, 'postgrest.pid')
  fs.writeFileSync(pidFile, String(child.pid))
  let exited = null
  child.on('exit', code => {
    exited = code
    fs.rmSync(pidFile, { force: true })
  })

  for (let i = 0; i < 60; i++) {
    if (await ping(cfg.ports.postgrest)) return child
    if (exited !== null) break
    await new Promise(r => setTimeout(r, 250))
  }
  child.kill()
  throw new Error(`postgrest did not come up (see ${path.join(cfg.logDir, 'postgrest.log')})`)
}

module.exports = { start }

// Small helpers shared by the gateway's built-in services.

function readBody(req, limit = 25 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', c => {
      size += c.length
      if (size > limit) {
        reject(Object.assign(new Error('payload too large'), { status: 413 }))
        req.destroy()
        return
      }
      chunks.push(c)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

async function readJson(req, limit) {
  const buf = await readBody(req, limit)
  if (!buf.length) return {}
  try {
    return JSON.parse(buf.toString('utf8'))
  } catch {
    return {}
  }
}

function sendJson(res, status, body, headers = {}) {
  const data = body === undefined ? '' : JSON.stringify(body)
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...headers })
  res.end(data)
}

function bearer(req) {
  const h = req.headers.authorization || ''
  return h.toLowerCase().startsWith('bearer ') ? h.slice(7).trim() : ''
}

/** The request came from this PC itself (the app window), not from the network. */
function isLoopback(req) {
  const a = req.socket?.remoteAddress || ''
  return a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1'
}

const hostOf = value => {
  try {
    return new URL(value.includes('://') ? value : `http://${value}`).hostname.replace(/^\[|\]$/g, '').toLowerCase()
  } catch {
    return null
  }
}

/**
 * A request the app itself made: the Host is a name this PC answers to (not
 * some web site's name pointing here), and a browser's Origin, when sent,
 * is that same host.
 */
function sameSite(req, allowedHosts) {
  const host = hostOf(req.headers.host || '')
  if (!host || !allowedHosts().includes(host)) return false
  const origin = req.headers.origin
  if (origin == null) return true
  return origin !== 'null' && hostOf(origin) === host
}

const isJson = req => /^application\/json\b/i.test(req.headers['content-type'] || '')

module.exports = { readBody, readJson, sendJson, bearer, isLoopback, sameSite, isJson }

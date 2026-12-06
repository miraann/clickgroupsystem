// The slice of Supabase Storage the app uses, served at /storage/v1 and kept
// as plain files under <dataDir>/storage/<bucket>/<path>.
//
// Who may do what follows the online buckets (supabase/migrations/
// 20261205_15_role_rules.sql): files sit under the restaurant's id, staff
// reach only their own restaurant's, and each bucket needs a permission to
// change (and, for receipts, to see). Only picture types (and PDF for
// receipts) are taken, checked by their content, not their name.
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { sign, verify } = require('./jwt.cjs')
const { readBody, readJson, sendJson, bearer } = require('./http-util.cjs')

const MB = 1024 * 1024
const IMAGES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif']

/**
 * The buckets. public: anyone may load a file by its link (like the online
 * public buckets). read / write: permissions of which a staff member needs
 * one (null: any signed-in staff of the restaurant).
 */
const BUCKETS = {
  'menu-images': { public: true, read: null, write: ['menu.item', 'menu.event_offer'], types: IMAGES, max: 10 * MB },
  logos: { public: true, read: null, write: ['settings.restaurant_info'], types: IMAGES, max: 2 * MB },
  receipts: {
    public: false,
    read: ['finance', 'dashboard.btn_reports'],
    write: ['finance.expense'],
    types: [...IMAGES, 'image/heic', 'image/heif', 'application/pdf'],
    max: 10 * MB,
  },
}

const BUCKET_NAME = /^[a-z0-9][a-z0-9_-]{0,62}$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** What a file is, from its first bytes. null: not a type this server keeps. */
function sniff(buf) {
  const at = (i, s) => buf.length >= i + s.length && buf.toString('latin1', i, i + s.length) === s
  if (at(0, '\x89PNG\r\n\x1a\n')) return 'image/png'
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg'
  if (at(0, 'GIF87a') || at(0, 'GIF89a')) return 'image/gif'
  if (at(0, 'RIFF') && at(8, 'WEBP')) return 'image/webp'
  if (at(0, '%PDF-')) return 'application/pdf'
  if (at(4, 'ftyp')) {
    const brand = buf.toString('latin1', 8, 12)
    if (/^(heic|heix|heim|heis|hevc|hevx)$/.test(brand)) return 'image/heic'
    if (/^(mif1|msf1)$/.test(brand)) return 'image/heif'
  }
  return null
}

/** The restaurant a file belongs to, from its path (same rule as public.storage_path_restaurant). */
function pathRestaurant(key) {
  const f = key.split('/')
  if (f.length > 1 && UUID.test(f[0])) return f[0].toLowerCase()
  if (f.length > 2 && ['events', 'expenses', 'receipt'].includes(f[0]) && UUID.test(f[1])) return f[1].toLowerCase()
  return null
}

/** A key every part of the system reads the same way, or null. */
function cleanKey(key) {
  if (typeof key !== 'string' || !key || key.length > 512) return null
  const segs = key.split('/')
  for (const s of segs) {
    // Windows drops trailing dots and spaces and treats ':' as a stream name.
    if (!s || s === '.' || s === '..' || /[\\:\0<>|"?*]/.test(s) || /[. ]$/.test(s)) return null
  }
  return segs.join('/')
}

function createStorage({ cfg, pool }) {
  const root = cfg.storageDir
  const secret = cfg.secrets.jwtSecret
  fs.mkdirSync(root, { recursive: true })

  /** Absolute file path for bucket/key, or null if either is not plain. */
  function fileFor(bucket, key) {
    if (!BUCKET_NAME.test(bucket || '')) return null
    const k = cleanKey(key)
    if (!k) return null
    const p = path.resolve(root, bucket, ...k.split('/'))
    return p.startsWith(path.resolve(root, bucket) + path.sep) ? p : null
  }

  const notFound = res => sendJson(res, 400, { statusCode: '404', error: 'not_found', message: 'Object not found' })
  const denied = res => sendJson(res, 403, { statusCode: '403', error: 'Unauthorized', message: 'Unauthorized' })

  function serveFile(res, file, { cache = 'public, max-age=3600' } = {}) {
    if (!file) return notFound(res)
    fs.open(file, 'r', (err, fd) => {
      if (err) return notFound(res)
      fs.fstat(fd, (err2, st) => {
        if (err2 || !st.isFile()) {
          fs.close(fd, () => {})
          return notFound(res)
        }
        const head = Buffer.alloc(16)
        fs.read(fd, head, 0, 16, 0, (err3, n) => {
          const type = err3 ? null : sniff(head.subarray(0, n))
          const inline = type && type.startsWith('image/')
          res.writeHead(200, {
            'Content-Type': type || 'application/octet-stream',
            'Content-Length': st.size,
            'Cache-Control': cache,
            'X-Content-Type-Options': 'nosniff',
            'Content-Security-Policy': "default-src 'none'; sandbox",
            ...(inline ? {} : { 'Content-Disposition': 'attachment' }),
          })
          fs.createReadStream(null, { fd, start: 0 }).pipe(res)
        })
      })
    })
  }

  /**
   * May this token read / change this file? Service-role tokens (the app
   * server, never on a browser) may; staff need their restaurant's path and
   * the bucket's permission, checked by the database like the online rules.
   */
  async function allowed(req, bucket, key, write) {
    const claims = verify(bearer(req), secret)
    if (!claims) return false
    if (claims.role === 'service_role') return true
    if (claims.role !== 'authenticated') return false
    const rule = BUCKETS[bucket]
    const rid = rule && pathRestaurant(key)
    if (!rid) return false
    const perms = write ? rule.write : rule.read
    const db = await pool.connect()
    try {
      await db.query('begin')
      await db.query("select set_config('role', 'authenticated', true), set_config('request.jwt.claims', $1, true)", [
        JSON.stringify(claims),
      ])
      const { rows } = await db.query(
        `select public.pos_staff_rid() = $1::uuid
                and ($2::text[] is null or public.has_any_perm($2::text[])) as ok`,
        [rid, perms],
      )
      return rows[0]?.ok === true
    } catch {
      return false
    } finally {
      await db.query('rollback').catch(() => {})
      db.release()
    }
  }

  async function upload(req, res, bucket, key) {
    const file = fileFor(bucket, key)
    const rule = BUCKETS[bucket]
    if (!file || !rule) return sendJson(res, 400, { error: 'invalid_key', message: 'Invalid key' })
    if (req.method === 'POST' && req.headers['x-upsert'] !== 'true' && fs.existsSync(file)) {
      return sendJson(res, 400, { statusCode: '409', error: 'Duplicate', message: 'The resource already exists' })
    }
    let data = await readBody(req, rule.max + MB)
    // Browsers send a Blob as multipart/form-data; let undici parse it.
    if (String(req.headers['content-type'] || '').startsWith('multipart/form-data')) {
      const form = await new Response(data, { headers: { 'content-type': req.headers['content-type'] } }).formData()
      const part = [...form.values()].find(v => typeof v === 'object')
      data = part ? Buffer.from(await part.arrayBuffer()) : Buffer.alloc(0)
    }
    if (data.length > rule.max)
      return sendJson(res, 413, { statusCode: '413', error: 'Payload too large', message: 'The file is too large' })
    const type = sniff(data)
    if (!type || !rule.types.includes(type))
      return sendJson(res, 415, {
        statusCode: '415',
        error: 'invalid_mime_type',
        message: 'This kind of file is not allowed here',
      })
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, data)
    sendJson(res, 200, { Key: `${bucket}/${key}`, Id: crypto.randomUUID() })
  }

  return async function handle(req, res) {
    const url = new URL(req.url, 'http://local')
    let parts
    try {
      parts = url.pathname
        .replace(/^\/storage\/v1\/?/, '')
        .split('/')
        .map(decodeURIComponent)
    } catch {
      return sendJson(res, 400, { error: 'invalid_key', message: 'Invalid key' })
    }
    try {
      if (parts[0] !== 'object') return sendJson(res, 404, { error: 'not_found', message: 'Not available offline' })
      const [, a, b, ...rest] = parts

      // GET /object/public/<bucket>/<key>
      if (req.method === 'GET' && a === 'public') {
        if (!BUCKETS[b]?.public) return sendJson(res, 400, { error: 'not_found', message: 'Bucket not found' })
        return serveFile(res, fileFor(b, rest.join('/')))
      }
      // POST /object/sign/<bucket>/<key>  → { signedURL }
      if (req.method === 'POST' && a === 'sign') {
        const key = rest.join('/')
        if (!fileFor(b, key)) return sendJson(res, 400, { error: 'invalid_key', message: 'Invalid key' })
        if (!(await allowed(req, b, key, false))) return denied(res)
        const { expiresIn = 3600 } = await readJson(req)
        const now = Math.floor(Date.now() / 1000)
        const ttl = Math.min(Math.max(Number(expiresIn) || 3600, 1), 7 * 86400)
        const token = sign({ url: `${b}/${key}`, iat: now, exp: now + ttl }, secret)
        return sendJson(res, 200, {
          signedURL: `/object/sign/${encodeURIComponent(b)}/${key.split('/').map(encodeURIComponent).join('/')}?token=${token}`,
        })
      }
      // GET /object/sign/<bucket>/<key>?token=
      if (req.method === 'GET' && a === 'sign') {
        const claims = verify(url.searchParams.get('token'), secret)
        const key = rest.join('/')
        if (!claims || claims.url !== `${b}/${key}`)
          return sendJson(res, 400, { error: 'InvalidJWT', message: 'invalid signature' })
        return serveFile(res, fileFor(b, key), { cache: 'private, max-age=600' })
      }
      // POST /object/upload/sign/<bucket>/<key> → { url } (service role), then
      // PUT that url to upload the file once — how the online system lets an
      // offline PC send pictures without a key (Supabase has the same).
      if (a === 'upload' && b === 'sign') {
        const [bucket, ...k] = rest
        const key = k.join('/')
        const file = fileFor(bucket, key)
        if (!file || !BUCKETS[bucket]) return sendJson(res, 400, { error: 'invalid_key', message: 'Invalid key' })
        if (req.method === 'POST') {
          if (verify(bearer(req), secret)?.role !== 'service_role') return denied(res)
          if (fs.existsSync(file))
            return sendJson(res, 400, { statusCode: '409', error: 'Duplicate', message: 'The resource already exists' })
          const now = Math.floor(Date.now() / 1000)
          const token = sign({ upload: `${bucket}/${key}`, iat: now, exp: now + 7200 }, secret)
          return sendJson(res, 200, {
            url: `/object/upload/sign/${encodeURIComponent(bucket)}/${k.map(encodeURIComponent).join('/')}?token=${token}`,
            token,
          })
        }
        if (req.method === 'PUT') {
          if (verify(url.searchParams.get('token'), secret)?.upload !== `${bucket}/${key}`)
            return sendJson(res, 400, { error: 'InvalidJWT', message: 'invalid signature' })
          return await upload(req, res, bucket, key)
        }
      }
      // GET /object/(authenticated/)<bucket>/<key>
      if (req.method === 'GET') {
        const [bucket, ...k] = a === 'authenticated' ? [b, ...rest] : [a, b, ...rest]
        const key = k.join('/')
        if (!fileFor(bucket, key)) return notFound(res)
        if (!(await allowed(req, bucket, key, false))) return denied(res)
        return serveFile(res, fileFor(bucket, key), { cache: 'private, max-age=600' })
      }
      // POST|PUT /object/<bucket>/<key>
      if (req.method === 'POST' || req.method === 'PUT') {
        const key = [b, ...rest].join('/')
        if (!fileFor(a, key)) return sendJson(res, 400, { error: 'invalid_key', message: 'Invalid key' })
        if (!(await allowed(req, a, key, true))) return denied(res)
        return await upload(req, res, a, key)
      }
      // DELETE /object/<bucket>  { prefixes: [...] }
      if (req.method === 'DELETE') {
        const { prefixes = [] } = await readJson(req)
        const removed = []
        for (const key of Array.isArray(prefixes) ? prefixes : []) {
          const file = fileFor(a, String(key))
          if (!file || !(await allowed(req, a, String(key), true))) continue
          if (fs.existsSync(file) && fs.statSync(file).isFile()) {
            fs.rmSync(file)
            removed.push({ name: key, bucket_id: a })
          }
        }
        return sendJson(res, 200, removed)
      }
      sendJson(res, 404, { error: 'not_found', message: 'Not available offline' })
    } catch (e) {
      console.error('[storage]', e)
      sendJson(res, e.status || 500, { error: 'internal', message: e.status ? e.message : 'Storage error' })
    }
  }
}

module.exports = { createStorage, sniff, cleanKey, pathRestaurant }

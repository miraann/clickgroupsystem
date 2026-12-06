// The slice of Supabase Realtime the app uses, served at /realtime/v1:
//  - postgres_changes: table triggers (schema/20_offline.sql) NOTIFY on
//    `cg_realtime`; we LISTEN and fan each change out to matching bindings.
//  - broadcast: relayed between sockets joined to the same topic (POS → CFD).
// Speaks the Phoenix protocol realtime-js uses (vsn 2.0.0: JSON-array text
// frames, plus binary frames for user broadcast pushes).
const pg = require('pg')
const { WebSocketServer } = require('ws')
const { verify, PUBLIC_ANON_KEY } = require('./jwt.cjs')
const { readJson, sendJson, bearer } = require('./http-util.cjs')

const FILTER_OPS = {
  eq: (a, b) => a === b,
  neq: (a, b) => a !== b,
  lt: (a, b) => Number(a) < Number(b),
  lte: (a, b) => Number(a) <= Number(b),
  gt: (a, b) => Number(a) > Number(b),
  gte: (a, b) => Number(a) >= Number(b),
  in: (a, b) =>
    b
      .replace(/^\(|\)$/g, '')
      .split(',')
      .map(s => s.trim())
      .includes(a),
}

function parseFilter(filter) {
  const m = /^([^=]+)=(eq|neq|lt|lte|gt|gte|in)\.(.*)$/.exec(filter || '')
  return m ? { col: m[1], op: m[2], val: m[3] } : null
}

/** Decode realtime-js's binary "user broadcast push" frame (kind 3). */
function decodeBroadcastPush(buf) {
  if (buf[0] !== 3) return null
  const [joinLen, refLen, topicLen, eventLen, metaLen, encoding] = buf.subarray(1, 7)
  let o = 7
  const take = n => {
    const s = buf.subarray(o, o + n)
    o += n
    return s
  }
  const join_ref = take(joinLen).toString('utf8') || null
  const ref = take(refLen).toString('utf8') || null
  const topic = take(topicLen).toString('utf8')
  const event = take(eventLen).toString('utf8')
  take(metaLen)
  const body = buf.subarray(o)
  const payload = encoding === 1 ? JSON.parse(body.toString('utf8') || 'null') : body
  return { join_ref, ref, topic, event: 'broadcast', payload: { type: 'broadcast', event, payload } }
}

const CFD_TOPIC = /^(?:realtime:)?cfd-sync-([0-9a-f-]{36})$/i
const SESSION_RECHECK_MS = 30_000

function createRealtime({ cfg, pool, log = console.log }) {
  const secret = cfg.secrets.jwtSecret
  const wss = new WebSocketServer({ noServer: true })
  // { ws, token, claims, rid, srid, topics: Map<topic, { pg: Binding[], self, ack, private, canSend }> }
  const clients = new Set()
  let nextBindingId = 1
  let listener = null
  let closed = false

  /** 'anon' | 'authenticated' | 'service_role' for a usable token, else null. */
  function roleOf(token) {
    if (!token || token === PUBLIC_ANON_KEY) return 'anon'
    return verify(token, secret)?.role ?? null
  }

  /** Run fn(db) as the signed-in user of `claims`, the way PostgREST does (row rules apply). */
  async function asUser(claims, fn) {
    const db = await pool.connect()
    try {
      await db.query('begin')
      await db.query("select set_config('role', 'authenticated', true), set_config('request.jwt.claims', $1, true)", [
        JSON.stringify(claims),
      ])
      return await fn(db)
    } finally {
      await db.query('rollback').catch(() => {})
      db.release()
    }
  }

  /**
   * Restaurant of a live sign-in (rid: any device, srid: owner/staff only),
   * from the same helpers the table rules use (schema/65_role_rules.sql).
   * Service-role tokens are trusted. null = not signed in (any more).
   */
  async function sessionOf(token) {
    const claims = token ? verify(token, secret) : null
    if (!claims) return null
    if (claims.role === 'service_role') return { claims, service: true, rid: null, srid: null }
    if (claims.role !== 'authenticated') return null
    const { rows } = await asUser(claims, db => db.query('select public.pos_rid() rid, public.pos_staff_rid() srid'))
    const { rid, srid } = rows[0] ?? {}
    return rid ? { claims, service: false, rid, srid } : null
  }

  const pkCache = new Map()
  async function primaryKey(schema, table) {
    const key = `${schema}.${table}`
    if (!pkCache.has(key)) {
      const { rows } = await pool.query(
        `select a.attname from pg_index i
           join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any (i.indkey)
          where i.indrelid = (quote_ident($1) || '.' || quote_ident($2))::regclass and i.indisprimary`,
        [schema, table],
      )
      pkCache.set(
        key,
        rows.map(r => r.attname),
      )
    }
    return pkCache.get(key)
  }

  /** Can this signed-in user read the row (table rules applied)? */
  async function canSee(claims, schema, table, row, pk) {
    if (!pk.length || pk.some(c => row[c] == null)) return false
    const where = pk.map((c, i) => `t.${pg.escapeIdentifier(c)} = $${i + 1}`).join(' and ')
    const { rows } = await asUser(claims, db =>
      db.query(
        `select exists (select 1 from ${pg.escapeIdentifier(schema)}.${pg.escapeIdentifier(table)} t where ${where}) ok`,
        pk.map(c => row[c]),
      ),
    )
    return rows[0]?.ok === true
  }

  /** Apply a client's (new) token: who it is, and drop topics it may no longer hear. */
  async function authorize(c, token) {
    let s = null
    try {
      s = await sessionOf(token)
    } catch (e) {
      log(`[realtime] session check failed: ${e.message}`)
    }
    c.token = token
    c.session = s
    if (!s) {
      for (const topic of c.topics.keys()) send(c, null, null, topic, 'phx_close', {})
      c.topics.clear()
      return false
    }
    for (const [topic, sub] of c.topics) {
      if (!sub.private) continue
      const m = CFD_TOPIC.exec(topic)
      if (!s.service && (!m || m[1] !== s.rid)) {
        send(c, null, null, topic, 'phx_close', {})
        c.topics.delete(topic)
      } else sub.canSend = s.service || m[1] === s.srid
    }
    return true
  }

  const send = (c, joinRef, ref, topic, event, payload) => {
    if (c.ws.readyState === 1) c.ws.send(JSON.stringify([joinRef ?? null, ref ?? null, topic, event, payload]))
  }
  const reply = (c, m, status, response = {}) => send(c, m.join_ref, m.ref, m.topic, 'phx_reply', { status, response })

  function broadcast(topic, payload, from) {
    for (const c of clients) {
      const sub = c.topics.get(topic)
      if (!sub || (c === from && !sub.self)) continue
      send(c, null, null, topic, 'broadcast', payload)
    }
  }

  async function onMessage(c, data, isBinary) {
    let m
    try {
      if (isBinary) m = decodeBroadcastPush(Buffer.from(data))
      else {
        const [join_ref, ref, topic, event, payload] = JSON.parse(data.toString('utf8'))
        m = { join_ref, ref, topic, event, payload }
      }
    } catch {
      return
    }
    if (!m) return

    switch (m.event) {
      case 'heartbeat':
        return reply(c, m, 'ok')
      case 'phx_join': {
        const token = m.payload?.access_token || c.token
        const denied = () => reply(c, m, 'error', { reason: 'Unauthorized: sign in to receive live updates' })
        // Only live sign-ins (or the server) may join; guests use the API.
        if (!(await authorize(c, token))) return denied()
        const cfgIn = m.payload?.config ?? {}
        // Private channels: only the customer display channel of the device's own
        // restaurant; owner / staff sign-ins may also send on it.
        const isPrivate = !!cfgIn.private || CFD_TOPIC.test(m.topic)
        let canSend = true
        if (isPrivate) {
          const cfd = CFD_TOPIC.exec(m.topic)
          if (!c.session.service && (!cfd || cfd[1] !== c.session.rid)) return denied()
          canSend = c.session.service || cfd[1] === c.session.srid
        }
        const bindings = (cfgIn.postgres_changes ?? []).map(b => ({
          id: nextBindingId++,
          event: b.event,
          schema: b.schema,
          table: b.table,
          filter: b.filter,
          parsed: parseFilter(b.filter),
        }))
        c.topics.set(m.topic, {
          pg: bindings,
          self: !!cfgIn.broadcast?.self,
          ack: !!cfgIn.broadcast?.ack,
          private: isPrivate,
          canSend,
        })
        return reply(c, m, 'ok', {
          postgres_changes: bindings.map(({ id, event, schema, table, filter }) => ({
            id,
            event,
            schema,
            table,
            ...(filter ? { filter } : {}),
          })),
        })
      }
      case 'phx_leave':
        c.topics.delete(m.topic)
        return reply(c, m, 'ok')
      case 'access_token':
        if (m.payload?.access_token) await authorize(c, m.payload.access_token)
        return reply(c, m, 'ok')
      case 'broadcast': {
        const sub = c.topics.get(m.topic)
        if (!sub) return reply(c, m, 'error', { reason: 'not joined' })
        if (!sub.canSend) return reply(c, m, 'error', { reason: 'Unauthorized' })
        broadcast(m.topic, m.payload, c)
        if (sub.ack) reply(c, m, 'ok')
        return
      }
      default:
        return reply(c, m, 'ok') // presence etc. — accepted, not tracked
    }
  }

  async function onChange(ch) {
    if (ch.truncated && ch.record?.id) {
      // NOTIFY payloads cap at 8 kB; big rows arrive as keys only.
      const { rows } = await pool.query(
        `select to_jsonb(t) as r from ${pg.escapeIdentifier(ch.schema)}.${pg.escapeIdentifier(ch.table)} t where id = $1`,
        [ch.record.id],
      )
      if (rows[0]) ch.record = rows[0].r
    }
    const row = ch.type === 'DELETE' ? ch.old_record : ch.record
    const pk = await primaryKey(ch.schema, ch.table)
    // A deleted row can't be checked against the rules any more: like Supabase,
    // send only its key, and only to sign-ins of the row's restaurant.
    const oldRecord =
      ch.type === 'DELETE' ? Object.fromEntries(pk.map(k => [k, ch.old_record?.[k]])) : (ch.old_record ?? {})
    const data = {
      schema: ch.schema,
      table: ch.table,
      commit_timestamp: ch.commit_timestamp,
      type: ch.type,
      record: ch.record ?? {},
      old_record: oldRecord,
      columns: [],
      errors: null,
    }
    const visible = new Map() // session id → can see this row
    for (const c of clients) {
      const s = c.session
      if (!s) continue
      for (const [topic, sub] of c.topics) {
        const ids = sub.pg
          .filter(
            b =>
              (b.schema === '*' || b.schema === ch.schema) &&
              (!b.table || b.table === '*' || b.table === ch.table) &&
              (b.event === '*' || b.event === ch.type) &&
              (!b.parsed || (row && FILTER_OPS[b.parsed.op](String(row[b.parsed.col]), b.parsed.val))),
          )
          .map(b => b.id)
        if (!ids.length) continue
        let ok = s.service
        if (!ok && ch.type === 'DELETE') ok = !row || !('restaurant_id' in row) || row.restaurant_id === s.rid
        else if (!ok) {
          const key = s.claims.session_id ?? c.token
          if (!visible.has(key)) visible.set(key, await canSee(s.claims, ch.schema, ch.table, ch.record ?? {}, pk))
          ok = visible.get(key)
        }
        if (ok) send(c, null, null, topic, 'postgres_changes', { ids, data })
      }
    }
  }

  // Changes are handled one after another, so every socket gets them in order.
  let changeQueue = Promise.resolve()
  const queueChange = ch => {
    changeQueue = changeQueue.then(() => onChange(ch)).catch(e => log(`[realtime] ${e.message}`))
  }

  // Signed out, expired or switched restaurant: re-check open sockets now and then.
  const recheck = setInterval(() => {
    for (const c of clients) if (c.session && !c.session.service) authorize(c, c.token).catch(() => {})
  }, SESSION_RECHECK_MS)
  recheck.unref?.()

  async function listen() {
    if (closed) return
    const client = new pg.Client(cfg.pg)
    listener = client
    const retry = () => {
      if (listener !== client) return
      listener = null
      client.end().catch(() => {})
      if (!closed) setTimeout(listen, 1000)
    }
    client.on('error', retry)
    client.on('end', retry)
    client.on('notification', n => {
      let ch
      try {
        ch = JSON.parse(n.payload)
      } catch {
        return
      }
      queueChange(ch)
    })
    try {
      await client.connect()
      await client.query('listen cg_realtime')
    } catch (e) {
      log(`[realtime] listen failed: ${e.message}`)
      retry()
    }
  }
  listen()

  wss.on('connection', (ws, req) => {
    const url = new URL(req.url, 'http://local')
    const c = { ws, token: url.searchParams.get('apikey'), session: null, topics: new Map() }
    clients.add(c)
    ws.on('message', (data, isBinary) => {
      onMessage(c, data, isBinary).catch(e => log(`[realtime] ${e.message}`))
    })
    ws.on('close', () => clients.delete(c))
    ws.on('error', () => clients.delete(c))
  })

  return {
    handleUpgrade(req, socket, head) {
      wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req))
    },
    /** POST /realtime/v1/api/broadcast — channel.send() before/without joining. */
    async handleHttp(req, res) {
      const token = bearer(req) || req.headers.apikey
      const role = roleOf(token)
      if (role !== 'authenticated' && role !== 'service_role') return sendJson(res, 401, { message: 'Unauthorized' })
      if (req.method !== 'POST' || !req.url.startsWith('/realtime/v1/api/broadcast'))
        return sendJson(res, 404, { message: 'Not found' })
      const s = await sessionOf(token)
      if (!s) return sendJson(res, 401, { message: 'Unauthorized' })
      const { messages = [] } = await readJson(req)
      for (const msg of messages) {
        // Private channel: only an owner / staff sign-in of that restaurant may send.
        if (msg.private || CFD_TOPIC.test(String(msg.topic ?? ''))) {
          const cfd = CFD_TOPIC.exec(String(msg.topic ?? ''))
          if (!s.service && (!cfd || cfd[1] !== s.srid)) return sendJson(res, 403, { message: 'Unauthorized' })
        }
      }
      for (const msg of messages) {
        broadcast(`realtime:${msg.topic}`, { type: 'broadcast', event: msg.event, payload: msg.payload }, null)
      }
      res.writeHead(202).end()
    },
    async close() {
      closed = true
      clearInterval(recheck)
      for (const c of clients) c.ws.terminate()
      wss.close()
      const l = listener
      listener = null
      await l?.end().catch(() => {})
    },
  }
}

module.exports = { createRealtime }

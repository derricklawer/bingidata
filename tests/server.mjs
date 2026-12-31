// Pretend Supabase, DataMart and Paystack around the real server code and the real database file. Port 4100.
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import pg from 'pg'
import worker, { everyMinute } from '../worker/index.js'
pg.types.setTypeParser(20, Number)
const pool = new pg.Pool({ host: '/tmp', port: 5491, user: 'postgres', database: 'postgres' })
export const sql = async (q, a) => (await pool.query(q, a)).rows
export const dm = { calls: [], bought: new Map(), refs: new Set(), mode: 'ok', status: 'pending', balance: 500, cards: 0, cardOrders: new Map() }
export const ps = { paid: new Map(), refunds: [], refundOk: true, sent: new Map(), mode: 'ok', status: 'success', who: null }
const kinds = {}
async function rpc(fn, args) {
  if (!/^[a-z_]+$/.test(fn)) return [404, {}]
  if (!kinds[fn]) { const [k] = await sql(`select proretset s, t.typtype c, proargnames n, p.proargtypes::regtype[]::text[] t from pg_proc p join pg_type t on t.oid=prorettype where proname=$1`, [fn]); if (!k) return [404, { message: 'no function ' + fn }]; kinds[fn] = k }
  const k = kinds[fn], names = Object.keys(args), c = await pool.connect()
  for (const n of names) if (!k.n?.includes(n)) { c.release(); return [404, { message: `no argument ${n} in ${fn}` }] }
  try {
    await c.query('set role service_role')
    const list = names.map((n, i) => `${n} => $${i + 1}::${k.t[k.n.indexOf(n)]}`).join(','), vals = names.map((n) => { const t = k.t[k.n.indexOf(n)], v = args[n]; return t === 'jsonb' && v != null ? JSON.stringify(v) : v })
    const q = k.s ? `select coalesce(json_agg(x),'[]') j from ${fn}(${list}) x` : `select to_json(${fn}(${list})) j`
    const j = (await c.query(q, vals)).rows[0].j; return [200, j === '' ? null : j]
  } catch (e) { return [400, { message: e.message, code: e.code }] } finally { await c.query('reset role'); c.release() }
}
const J = (s, o) => new Response(JSON.stringify(o), { status: s })
const err = (s, message, x) => J(s, { status: 'error', message, ...x }), good = (data, s = 200) => J(s, { status: 'success', data })
function datamart(p, m, b, h) {
  dm.calls.push({ p, b, key: h['X-Idempotency-Key'] })
  if (h['X-API-Key'] !== 'dmkey') return err(401, 'Invalid key')
  if (dm.mode === 'down') return J(503, { status: 'error', message: 'busy' })
  if (dm.mode === 'badkey') return err(403, 'Request refused', { code: 'API_RULE_VIOLATION' })
  if (p === '/api/developer/balance') return good({ balance: dm.balance })
  if (p === '/api/developer/data-packages') return good({ YELLO: [1, 2, 5, 10, 20, 50].map(c => ({ capacity: c, mb: c * 1024, network: 'YELLO', price: +(c * 4.1).toFixed(2) })), TELECEL: [5, 10, 20].map(c => ({ capacity: c, price: c * 3.9 })), AT_PREMIUM: [1, 2, 5].map(c => ({ capacity: c, price: c * 3.8 })) })
  if (p === '/api/checkers/products') return good([{ id: 'a', name: 'WAEC', price: 15.7, inStock: true, stockCount: 9 }, { id: 'b', name: 'BECE', price: 15.7, inStock: false, stockCount: 0 }])
  if (p.endsWith('/verify-number/bulk')) return J(200, { status: 'success', results: b.numbers.map(n => ({ number: n, normalized: n, accepted: n !== '0559233850' })) })
  if (p === '/api/developer/purchase') {
    const k = h['X-Idempotency-Key']; if (dm.bought.has(k)) return good(dm.bought.get(k))
    if (dm.mode === 'poor') return err(400, 'Insufficient wallet balance', { currentBalance: 1, requiredAmount: 23 })
    if (dm.mode === 'refuse') return err(400, 'Invalid phone number')
    if (dm.refs.has(b.ref)) return err(400, 'Duplicate ref')
    dm.refs.add(b.ref); const d = { orderReference: 'GN-' + b.ref, price: b.capacity * 4.1, orderStatus: dm.status, balanceAfter: 400 }; dm.bought.set(k, d)
    if (dm.mode === 'lose') { dm.mode = 'ok'; throw new Error('connection lost') }
    return good(d)
  }
  if (p.startsWith('/api/developer/order-status/')) return good({ orderStatus: dm.status, reference: p.split('/').pop() })
  if (p === '/api/developer/cancel-order') return dm.status === 'waiting' ? good({ orderStatus: 'cancelled' }) : err(409, 'picked up', { code: 'ORDER_IN_PROGRESS' })
  if (p.startsWith('/api/checkers/purchase') || p === '/api/checkers/bulk-purchase') {
    const mk = () => ({ serialNumber: 'WEC' + (1000 + ++dm.cards), pin: String(1234567800 + dm.cards), reference: 'CHK' + dm.cards })
    if (dm.mode === 'refuse') return err(400, 'Out of stock')
    const many = b.quantity; const d = many ? { cards: Array.from({ length: many }, mk), totalCost: many * 15.7 } : { ...mk(), reference: b.ref, price: 15.7 }
    if (dm.mode === 'losebefore') { dm.mode = 'ok'; throw new Error('lost before') }
    dm.cardOrders.set(b.ref, d); if (dm.mode === 'lose') { dm.mode = 'ok'; throw new Error('lost') }
    return good(d, 201)
  }
  if (p.startsWith('/api/checkers/order-status/')) { const d = dm.cardOrders.get(p.split('/').pop()); return d ? good(d) : err(404, 'not found') }
  if (p === '/api/checkers/validate-reference') { const e = dm.cardOrders.has(b.reference); return good({ exists: e, available: !e }) }
  return err(404, 'unknown ' + p)
}
const real = globalThis.fetch
const people = new Map() // email -> {id,password}
globalThis.fetch = async (u, o = {}) => {
  const url = new URL(u), b = o.body ? JSON.parse(o.body) : null
  if (url.host === 'dm.test') return datamart(url.pathname, o.method, b, o.headers)
  if (url.host === 'ps.test') {
    if (url.pathname === '/transaction/initialize') { ps.paid.set(b.reference, { amount: b.amount, status: 'abandoned', currency: 'GHS', back: b.callback_url }); return J(200, { status: true, data: { authorization_url: '/pretend-paystack?ref=' + b.reference } }) }
    if (url.pathname.startsWith('/transaction/verify/')) { const r = url.pathname.split('/').pop(), d = ps.paid.get(r); return d ? J(200, { status: true, data: { ...d, reference: r, channel: 'mobile_money' } }) : J(404, { status: false }) }
    const yes = data => J(200, { status: true, data }), nope = (m, h = 400) => J(h, { status: false, message: m })
    if (url.pathname === '/balance') return yes([{ currency: 'GHS', balance: 100000 }])
    if (url.pathname === '/bank') return yes([{ name: 'AirtelTigo', code: 'ATL' }, { name: 'MTN', code: 'MTN' }, { name: 'Vodafone', code: 'VOD' }])
    if (url.pathname === '/transferrecipient') { ps.who = b; return ps.mode === 'badname' ? nope('Account number is invalid') : yes({ recipient_code: 'RCP_1' }) }
    if (url.pathname === '/transfer') { if (!/^[a-z0-9_-]{16,50}$/.test(b.reference)) return nope('Your reference contains illegal special characters')
      if (ps.sent.has(b.reference)) return nope('Please provide a unique reference. Reference already exists on a transfer'); if (ps.mode === 'poor') return nope('Your balance is not enough to fulfill this request')
      const m = ps.mode; if (m === 'losebefore') { ps.mode = 'ok'; throw new Error('lost before') }
      ps.sent.set(b.reference, { amount: b.amount, status: ps.status, transfer_code: 'TRF_1', bank: ps.who.bank_code }); if (m === 'lose') { ps.mode = 'ok'; throw new Error('lost') } return yes(ps.sent.get(b.reference)) }
    if (url.pathname.startsWith('/transfer/verify/')) { const t = ps.sent.get(url.pathname.split('/').pop()); return t ? yes(t) : nope('Transfer not found', 404) }
    if (url.pathname === '/transfer/finalize_transfer') { if (b.otp !== '123456') return nope('Invalid OTP'); const t = [...ps.sent.values()].at(-1); t.status = 'success'; return yes(t) }
    if (url.pathname === '/refund') { ps.refunds.push(b.transaction); return ps.refundOk ? J(200, { status: true, data: {} }) : J(400, { status: false }) }
  }
  if (url.host === 'sb.test') {
    if (url.pathname === '/auth/v1/user') { const id = o.headers.Authorization.split('.')[1]; const c = JSON.parse(Buffer.from(id, 'base64url')); return c.sub ? J(200, { id: c.sub }) : J(401, {}) }
    const [s, j] = await rpc(url.pathname.split('/').pop(), b); return J(s, j)
  }
  return real(u, o)
}
export const env = { SUPABASE_URL: 'https://sb.test', SUPABASE_KEY: 'pub', SUPABASE_SECRET_KEY: 'sb_secret_x', DATAMART_API_KEY: 'dmkey', DATAMART_HOST: 'https://dm.test', DATAMART_REF_PREFIX: 'zz9-', PAYSTACK_SECRET_KEY: 'x', PAYSTACK_HOST: 'https://ps.test',
  ASSETS: { fetch: async r => { let f = path.join('dist', new URL(r.url).pathname); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) f = 'dist/index.html'; return new Response(fs.readFileSync(f), { headers: { 'Content-Type': { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.woff2': 'font/woff2' }[path.extname(f)] || 'application/octet-stream' } }) } } }
const pending = []
export const ctx = { waitUntil: p => pending.push(p) }
export const settleAll = async () => { while (pending.length) await pending.shift() }
export const cron = m => everyMinute(env, m)
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url')
export const token = id => `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: id, exp: 4e9, role: 'authenticated' })}.x`
export async function person(email, name, role = 'customer', password = 'password1') {
  const [{ id }] = await sql(`insert into auth.users(email,raw_user_meta_data) values ($1,$2) returning id`, [email, { full_name: name, phone: '0244000111' }])
  await sql('update profiles set role=$2 where id=$1', [id, role]); people.set(email, { id, password }); return id
}
export async function api(method, p, body, id, headers = {}) {
  const r = await worker.fetch(new Request('https://app.test/api/' + p, { method, headers: { ...(id ? { Authorization: 'Bearer ' + token(id) } : {}), ...headers }, body: body && JSON.stringify(body) }), env, ctx)
  await settleAll(); return { http: r.status, ...(j => Array.isArray(j) ? { list: j } : j)(await r.json()) }
}
export async function serve() {
  const app = http.createServer(async (q, s) => {
    const chunks = []; for await (const c of q) chunks.push(c); const body = Buffer.concat(chunks), u = new URL(q.url, 'http://localhost:4100')
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' }
    if (u.pathname === '/pretend-paystack') { const r = u.searchParams.get('ref'); ps.paid.get(r).status = 'success'; s.writeHead(302, { Location: `${ps.paid.get(r).back}&reference=${r}` }); return s.end() }
    if (u.pathname.startsWith('/auth/v1/')) {
      if (q.method === 'OPTIONS') { s.writeHead(204, cors); return s.end() }
      const b = body.length ? JSON.parse(body) : {}; let p = people.get(b.email)
      if (u.pathname.endsWith('signup')) { await person(b.email, b.data.full_name); p = people.get(b.email) }
      const ok = p && (u.pathname.endsWith('signup') || p.password === b.password)
      s.writeHead(u.pathname.endsWith('logout') ? 204 : ok ? 200 : 400, { ...cors, 'Content-Type': 'application/json' })
      return s.end(u.pathname.endsWith('logout') ? '' : JSON.stringify(ok ? { access_token: token(p.id), refresh_token: 'r', token_type: 'bearer', expires_in: 36000, expires_at: 4e9, user: { id: p.id, email: b.email, aud: 'authenticated' } } : { code: 'invalid_credentials', error_code: 'invalid_credentials', msg: 'Invalid login credentials' }))
    }
    const r = await worker.fetch(new Request(u, { method: q.method, headers: q.headers, body: ['GET', 'HEAD'].includes(q.method) ? undefined : body }), env, ctx)
    s.writeHead(r.status, Object.fromEntries(r.headers)); s.end(Buffer.from(await r.arrayBuffer())); settleAll()
  }); await new Promise(r => app.listen(4100, r)); return app
}
export const end = () => pool.end()

// Every way an order can go, through the real server code.
import assert from 'node:assert/strict'
import { api, person, sql, dm, ps, cron, end } from './server.mjs'
const boss = await person('boss@x.com', 'Boss', 'admin'), ama = await person('ama@x.com', 'Ama'), kofi = await person('kofi@x.com', 'Kofi', 'agent')
const bal = async id => (await sql('select balance from profiles where id=$1', [id]))[0].balance
const st = async ref => (await sql('select * from orders where ref=$1', [ref]))[0]
const age = () => sql(`update orders set updated_at=now()-interval '10 minutes', checked_at=null, next_try=now()`)
let n = 0; const T = (name) => { n++; console.log('ok', name) }

assert.equal((await api('GET', 'admin/home?from=2020-01-01&to=2030-01-01', null, ama)).http, 403)
for (const [m, p, b] of [['GET', 'admin/orders'], ['GET', 'admin/products'], ['GET', 'admin/customers'], ['GET', 'admin/payments'], ['GET', 'admin/settings'], ['GET', 'admin/wallet?id=' + kofi], ['POST', 'admin/wallet', { id: ama, amount: 9999, note: 'x' }], ['POST', 'admin/customers', { id: ama, role: 'admin' }], ['POST', 'admin/orders/refund', { id: 1 }], ['POST', 'admin/orders/done', { id: 1 }], ['POST', 'admin/products', { id: 1 }], ['POST', 'admin/products/fetch', {}], ['POST', 'admin/products/price-all', { kind: 'data', percent: 1, agent_percent: 1 }], ['POST', 'admin/products/delete', { id: 1 }], ['POST', 'admin/payments/refund', { ref: 'x' }], ['POST', 'admin/settings', {}]]) {
  assert.equal((await api(m, p, b, ama)).http, 403, p); assert.equal((await api(m, p, b)).http, 401, p) }
T('customers cannot use any administrator action')

assert.equal((await api('POST', 'admin/products/fetch', {}, boss)).count, 14)
assert.equal((await api('GET', 'shop')).products.length, 0); T('new products start switched off')
await api('POST', 'admin/products/price-all', { kind: 'data', percent: 15, agent_percent: 8, on: true }, boss); await api('POST', 'admin/products/price-all', { kind: 'checker', percent: 20, agent_percent: 10, on: true }, boss)
let shop = await api('GET', 'shop', null, ama); const five = shop.products.find(p => p.name === 'MTN 5GB'), waec = shop.products.find(p => p.kind === 'checker')
assert.equal(five.price, 2360); assert.equal((await api('GET', 'shop', null, kofi)).products.find(p => p.id === five.id).price, 2220)
assert(!shop.products.some(p => p.name.startsWith('BECE'))); assert(!JSON.stringify(shop).includes('cost')); T('prices, agent prices, out of stock hidden, cost hidden')

let t = await api('POST', 'topup', { amount: 20000 }, ama); const ref = t.ref
assert.equal((await api('POST', 'payment', { ref }, ama)).status, 'waiting'); assert.equal(await bal(ama), 0)
ps.paid.get(ref).status = 'success'
await Promise.all([api('POST', 'payment', { ref }, ama), api('POST', 'hook/paystack', { event: 'charge.success', data: { reference: ref } }), api('POST', 'payment', { ref }, ama)])
assert.equal(await bal(ama), 20000); assert.equal((await api('POST', 'payment', { ref }, kofi)).http, 404); T('top-up counted once, even when told three times')
t = await api('POST', 'topup', { amount: 5000 }, kofi); await api('POST', 'hook/paystack', { event: 'charge.success', data: { reference: t.ref, amount: 5000, status: 'success' } }); assert.equal(await bal(kofi), 0); T('a fake payment message gives nothing')
ps.paid.get(t.ref).status = 'success'; await sql(`update payments set created_at=now()-interval '1 hour' where ref=$1`, [t.ref]); await cron(1); assert.equal(await bal(kofi), 5000); T('payment found later when nobody came back to the page')

const buy = (key, x = {}) => api('POST', 'buy', { key, items: [{ product_id: five.id, phone: '0244123456' }], ...x }, ama)
const [a, b] = await Promise.all([buy('press-0001'), buy('press-0001')]); assert.deepEqual(a.refs, b.refs); assert.equal(await bal(ama), 20000 - 2360); assert.equal(dm.calls.filter(c => c.p.endsWith('/purchase')).length, 1)
let o = await st(a.refs[0]); assert.equal(o.status, 'processing'); assert(o.supplier_ref.startsWith('GN-zz9-')); assert.equal(o.cost, 2050); T('two presses at once: one charge, one order at DataMart')
dm.status = 'completed'; await age(); await cron(1); assert.equal((await st(a.refs[0])).status, 'completed'); T('status followed until delivered')

dm.status = 'pending'; dm.mode = 'refuse'; let r = await buy('press-0002'); o = await st(r.refs[0]); assert.equal(o.status, 'refunded'); assert.equal(await bal(ama), 20000 - 2360); T('refused order: money back at once')
dm.mode = 'lose'; r = await buy('press-0003'); o = await st(r.refs[0]); assert.equal(o.status, 'check'); assert.equal(await bal(ama), 20000 - 4720)
let c0 = dm.bought.size; await age(); await cron(1); o = await st(r.refs[0]); assert.equal(o.status, 'processing'); assert.equal(dm.bought.size, c0); T('lost connection: not refunded, not bought twice, found again')
dm.status = 'failed'; await age(); await api('POST', 'hook/datamart', { data: { orderReference: o.supplier_ref, status: 'completed' } }); assert.equal((await st(o.ref)).status, 'refunded'); assert.equal(await bal(ama), 20000 - 2360)
await api('POST', 'hook/datamart', { data: { orderReference: o.supplier_ref } }); await age(); await cron(2); assert.equal(await bal(ama), 20000 - 2360); T('failed at DataMart: refunded once; a false "completed" message is ignored')
dm.status = 'pending'; dm.mode = 'poor'; r = await buy('press-0004'); o = await st(r.refs[0]); assert.equal(o.status, 'queued'); assert.equal(o.attempt, 2); assert.match((await api('GET', 'admin/home?from=2020-01-01&to=2030-01-01', null, boss)).supplier.note, /too low/)
dm.mode = 'ok'; await age(); await cron(1); assert.equal((await st(o.ref)).status, 'processing'); T('DataMart wallet empty: order waits, then goes out')
dm.mode = 'badkey'; r = await buy('press-0005'); assert.equal((await st(r.refs[0])).status, 'queued'); dm.mode = 'ok'; let before = await bal(ama)
assert.equal((await api('POST', 'orders/cancel', { ref: r.refs[0] }, kofi)).http, 400); assert.equal((await api('POST', 'orders/cancel', { ref: r.refs[0] }, ama)).status, 'refunded'); assert.equal(await bal(ama), before + 2360); T('waiting order cancelled by its owner only')
assert.equal((await api('POST', 'orders/cancel', { ref: o.ref }, ama)).code, 'TOO_LATE'); dm.status = 'waiting'; assert.equal((await api('POST', 'orders/cancel', { ref: o.ref }, ama)).status, 'refunded'); dm.status = 'pending'; T('cancel after sending works only when DataMart agrees')

r = await api('POST', 'buy', { key: 'press-0006', items: [{ product_id: five.id, phone: '0559233850' }] }, ama); assert.equal(r.code, 'NUMBER_WARNING'); assert.deepEqual(r.numbers, ['0559233850'])
r = await api('POST', 'buy', { key: 'press-0006', sure: true, items: [{ product_id: five.id, phone: '0559233850' }] }, ama); assert.equal(r.refs.length, 1); T('doubtful number: warned, then allowed')
r = await api('POST', 'buy', { key: 'press-0007', items: [{ product_id: waec.id, phone: '233244123456', qty: 3 }] }, ama); o = await st(r.refs[0]); assert.equal(o.codes.length, 3); assert.equal(o.status, 'completed'); assert.equal(o.cost, 4710); T('three result checkers')
dm.mode = 'lose'; r = await api('POST', 'buy', { key: 'press-0008', items: [{ product_id: waec.id, phone: '0244123456' }] }, ama); assert.equal((await st(r.refs[0])).status, 'check'); await age(); await cron(1); o = await st(r.refs[0]); assert.equal(o.status, 'completed'); assert.equal(o.codes.length, 1); T('lost checker answer: card read back')
dm.mode = 'losebefore'; r = await api('POST', 'buy', { key: 'press-0009', items: [{ product_id: waec.id, phone: '0244123456' }] }, ama); await age(); await cron(1); assert.equal((await st(r.refs[0])).status, 'queued'); await age(); await cron(1); assert.equal((await st(r.refs[0])).status, 'completed'); T('checker never bought: sent again')
await sql(`update products set price=100 where id=$1`, [five.id]); assert.equal((await buy('press-0010')).code, 'NOT_AVAILABLE'); assert(!(await api('GET', 'shop', null, ama)).products.some(p => p.id === five.id)); await sql(`update products set price=2360 where id=$1`, [five.id]); T('never sold below cost')

await api('POST', 'admin/products', { kind: 'mashup', network: 'MTN', name: 'MTN Mashup 1', detail: '2GB + 100 minutes', cost: 1000, price: 1300, agent_price: 1200 }, boss)
const mash = (await api('GET', 'shop')).products.find(p => p.kind === 'mashup'); c0 = dm.calls.length
r = await api('POST', 'buy', { key: 'press-0011', sure: true, items: [{ product_id: mash.id, phone: '0244123456' }] }, ama); await cron(1); o = await st(r.refs[0]); assert.equal(o.status, 'queued')
let att = (await api('GET', 'admin/orders?filter=attention', null, boss)).list; assert(att.some(x => x.id === o.id)); await api('POST', 'admin/orders/done', { id: o.id }, boss); assert.equal((await st(o.ref)).status, 'completed'); T('mashup waits for the administrator, who marks it done')

r = await api('POST', 'guest-buy', { product_id: five.id, phone: '0244123456', email: 'g@x.com', sure: true }); ps.paid.get(r.ref).status = 'success'; dm.mode = 'refuse'
let v = await api('POST', 'payment', { ref: r.ref }); assert.equal(v.status, 'paid'); v = await api('POST', 'payment', { ref: r.ref }); assert.equal(v.order.status, 'refund_due'); dm.mode = 'ok'
assert.equal((await api('GET', `track?ref=${v.order.ref}&phone=0244123457`)).http, 404); assert.equal((await api('GET', `track?ref=${v.order.ref}&phone=0244123456`)).ref, v.order.ref)
ps.refundOk = false; assert.equal((await api('POST', 'admin/payments/refund', { ref: r.ref }, boss)).code, 'REFUND_FAILED'); ps.refundOk = true
assert.equal((await api('POST', 'admin/payments/refund', { ref: r.ref }, boss)).ok, true); assert.equal((await api('POST', 'admin/payments/refund', { ref: r.ref }, boss)).code, 'NOT_POSSIBLE'); assert.equal(ps.refunds.length, 2); T('guest: pay, refused, tracked, refunded once through Paystack')
r = await api('POST', 'guest-buy', { product_id: five.id, phone: '0244123456', email: 'g@x.com', sure: true }); Object.assign(ps.paid.get(r.ref), { status: 'success', amount: 10 }); assert.equal((await api('POST', 'payment', { ref: r.ref })).status, 'mismatch'); assert.equal((await api('GET', 'admin/payments', null, boss)).list.length, 1); T('guest who paid too little gets nothing and shows for the administrator')

assert.equal((await api('POST', 'keys', { name: 'x' }, ama)).code, 'AGENTS_ONLY'); const { key } = await api('POST', 'keys', { name: 'Shop' }, kofi); const H = { 'X-API-Key': key }
assert.equal((await api('GET', 'v1/balance', null, null, H)).data.balance, 50); assert.equal((await api('GET', 'v1/balance', null, null, { 'X-API-Key': 'no' })).http, 401)
assert.equal((await api('POST', 'v1/purchase', { productId: five.id, phoneNumber: '0244123456' }, null, H)).code, 'NEED_KEY')
r = await api('POST', 'v1/purchase', { productId: five.id, phoneNumber: '0244123456' }, null, { ...H, 'X-Idempotency-Key': 'abc-12345' }); let r2 = await api('POST', 'v1/purchase', { productId: five.id, phoneNumber: '0244123456' }, null, { ...H, 'X-Idempotency-Key': 'abc-12345' })
assert.equal(r.data.reference, r2.data.reference); assert.equal(r.data.price, 22.2); assert.equal((await api('GET', 'v1/orders/' + r.data.reference, null, null, H)).data.status, 'processing'); assert.equal((await api('GET', 'v1/orders/' + a.refs[0], null, null, H)).http, 404)
const [k1] = (await api('GET', 'keys', null, kofi)).list; await api('POST', 'keys/stop', { id: k1.id }, kofi); assert.equal((await api('GET', 'v1/balance', null, null, H)).http, 401); T('agent API: buy once per key, own orders only, stopped key is dead')

await api('POST', 'admin/customers', { id: kofi, role: 'agent', blocked: true }, boss); assert.equal((await api('POST', 'buy', { key: 'press-0099', sure: true, items: [{ product_id: five.id, phone: '0244123456' }] }, kofi)).code, 'ACCOUNT_BLOCKED'); assert.equal((await api('POST', 'admin/customers', { id: boss, role: 'customer' }, boss)).code, 'NOT_YOURSELF'); T('blocked account cannot buy')
for (const p of ['orders', 'wallet']) assert(!/cost|supplier|DataMart/i.test(JSON.stringify(await api('GET', p, null, ama))), p); T('customers never see cost or supplier')
assert.equal((await sql(`select count(*)::int c from profiles p where balance <> coalesce((select sum(amount) from wallet_entries where user_id=p.id),0)`))[0].c, 0); T('every wallet equals the sum of its entries')
await api('GET', 'admin/wallet?id=' + ama, null, boss); await cron(10); await cron(5)
console.log(n, 'checks passed'); await end()

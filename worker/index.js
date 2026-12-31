// BINGIDATA's server. It holds the secret keys; the app in the browser never sees them.
import { sendCode } from './sms.js'
import { SUPABASE_URL, SUPABASE_KEY } from '../src/config.js'
import * as dm from './datamart.js'

class Refuse extends Error { constructor(code, http = 400, extra) { super(code); this.code = code; this.http = http; this.extra = extra } }
const WORDS = {
  SIGN_IN: 'Please sign in first.', SIGN_IN_FIRST: 'Please create an account or sign in to buy.', NOT_ENOUGH_MONEY: 'Your wallet does not have enough money for this. Add money first.',
  ACCOUNT_BLOCKED: 'This account has been stopped. Contact support.', SHOP_CLOSED: 'Buying is paused at the moment. Please try again later.',
  NOT_AVAILABLE: 'That product is not available right now. Refresh the page to see what is.', BAD_ITEMS: 'Check the numbers and quantities and try again.',
  BAD_PHONE: 'Enter a 10-digit Ghana number, such as 0244123456.', BAD_EMAIL: 'Enter a valid email address.', BAD_AMOUNT: 'That amount is not allowed.', BAD_KEY: 'Refresh the page and try again.',
  NO_SUCH_ORDER: 'We could not find that order.', NO_SUCH_PAYMENT: 'We could not find that payment.', NOT_ALLOWED: 'Only the administrator can do that.', NOTE_NEEDED: 'Write a short reason.',
  AGENTS_ONLY: 'Only agents and subagents can have API keys.', TOO_MANY_KEYS: 'You already have 5 keys. Stop one first.', BEING_SENT: 'This order is being sent right now. Try again in a few minutes.',
  NOT_POSSIBLE: 'That cannot be done to this one any more. Refresh the page.', NOT_YOURSELF: 'You cannot change your own account here.', TOO_LATE: 'This order has already been picked up for delivery, so it cannot be cancelled.',
  PAYSTACK: 'The payment page could not be opened. Please try again.', REFUND_FAILED: 'Paystack did not accept the refund. Try again, or do it on the Paystack website.',
  SLOW_DOWN: 'Too many tries. Wait a minute and try again.', NOT_SET_UP: 'BINGIDATA is not fully set up yet.', NOT_FOUND: 'Not found.', KEY: 'That API key does not work.',
  NO_STORE: 'This store is not open. Ask the person who sent you the link.', SELLERS_ONLY: 'Only agents and subagents have this page.', PRICE_CHANGED: 'The price has just changed. Refresh the page to see the new one.',
  BAD_STORE_NAME: 'The store name needs 3 to 40 characters. The link needs 3 to 30 small letters or numbers.', NAME_NOT_ALLOWED: 'That name could be mistaken for BINGIDATA or another company. Choose your own.', NAME_TAKEN: 'Another store already uses that link. Choose a different one.',
  BELOW_YOUR_PRICE: 'A price is below what you pay. Prices must be the same or higher.', PRICE_TOO_HIGH: 'A price is more than 10 times the normal price. Check it.', NOT_ENOUGH_EARNINGS: 'You do not have that much in earnings.', NAME_NEEDED: 'Write the name on the mobile money account.',
  BAD_NETWORK: 'Choose the network of the mobile money number.', BAD_PAYOUT: 'That amount is below the smallest payout, or above GH₵ 50,000.', BAD_CODE: 'Paystack did not accept that code. Check it and try again.',
  NO_JOINING_FEE: 'There is no joining fee to pay. Contact BINGIDATA support to become an agent.', ALREADY_PAID: 'You have already paid. BINGIDATA is looking at your request.', PAY_FIRST: 'The joining fee must be paid first. Refresh the page.',
  NEED_EMAIL: 'Add your email on the Account page first. Paystack sends the receipt there.',
  BAD_INVITE: 'This invitation no longer works. Ask the agent for a new link.', ALREADY_SELLING: 'This account is already an agent or subagent.',
  NUMBER_WARNING: 'The network may refuse this number. It could be a new SIM or not registered.', NEED_KEY: 'Send an X-Idempotency-Key header of 8 to 100 characters, a new one for each purchase.',
}

async function db(env, fn, args = {}) {
  const key = env.SUPABASE_SECRET_KEY
  if (!key || !(env.SUPABASE_URL || SUPABASE_URL)) throw new Refuse('NOT_SET_UP', 503)
  const headers = { apikey: key, 'Content-Type': 'application/json' }
  if (key.startsWith('eyJ')) headers.Authorization = 'Bearer ' + key
  const r = await fetch(`${env.SUPABASE_URL || SUPABASE_URL}/rest/v1/rpc/${fn}`, { method: 'POST', headers, body: JSON.stringify(args) })
  const text = await r.text(), json = text ? JSON.parse(text) : null
  if (r.ok) return json
  if (WORDS[json?.message]) throw new Refuse(json.message, json.message === 'NOT_ALLOWED' ? 403 : 400)
  if (json?.code === '23514' || json?.code?.startsWith('22')) throw new Refuse('BAD_ITEMS')
  console.error('database', fn, r.status, json?.message); throw new Error('database')
}

async function user(env, req) {
  const token = (req.headers.get('Authorization') || '').replace(/^Bearer /, '')
  if (!token) return null
  const r = await fetch(`${env.SUPABASE_URL || SUPABASE_URL}/auth/v1/user`, { headers: { apikey: env.SUPABASE_KEY || SUPABASE_KEY, Authorization: 'Bearer ' + token } })
  return r.ok ? (await r.json()).id : null
}
const must = u => { if (!u) throw new Refuse('SIGN_IN', 401); return u }

export function cleanPhone(p) {
  let d = String(p || '').replace(/[^0-9]/g, '')
  if (d.length === 12 && d.startsWith('233')) d = '0' + d.slice(3)
  if (d.length === 9) d = '0' + d
  if (!/^0[235][0-9]{8}$/.test(d)) throw new Refuse('BAD_PHONE')
  return d
}
const mail = e => { e = String(e || '').trim(); if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) || e.length > 120) throw new Refuse('BAD_EMAIL'); return e }
const whole = v => { const n = Number(v); if (!Number.isSafeInteger(n)) throw new Refuse('BAD_AMOUNT'); return n }
const hash = async t => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)))].map(b => b.toString(16).padStart(2, '0')).join('')

// ---------- Paystack ----------
// Gives Paystack's clear answer, yes or no. With no clear answer (lost connection, their server down) it throws.
async function askPaystack(env, path, body) {
  if (!env.PAYSTACK_SECRET_KEY) throw new Refuse('NOT_SET_UP', 503)
  const r = await fetch((env.PAYSTACK_HOST || 'https://api.paystack.co') + path, { method: body ? 'POST' : 'GET', signal: AbortSignal.timeout(20000),
    headers: { Authorization: 'Bearer ' + env.PAYSTACK_SECRET_KEY, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) })
  const j = await r.json().catch(() => null)
  if (r.status >= 500 || !j) throw new Error('Paystack ' + r.status)
  return { ok: r.ok && j.status === true, data: j.data, http: r.status, message: String(j.message || '').slice(0, 200) }
}
const paystack = async (env, path, body) => { const r = await askPaystack(env, path, body); return r.ok ? r.data : null }

async function payPage(env, y, origin) {
  const d = await paystack(env, '/transaction/initialize', { email: y.email, amount: y.amount + y.fee, currency: 'GHS', reference: y.ref,
    channels: ['mobile_money', 'card'], callback_url: `${origin}${origin.includes('/s/') ? '' : '/'}?paid=${y.ref}` })
  if (!d?.authorization_url) throw new Refuse('PAYSTACK', 502)
  return { url: d.authorization_url, ref: y.ref }
}
// Never trusts the browser or the caller: asks Paystack itself whether the money came in.
async function settle(env, ref) {
  const d = await paystack(env, '/transaction/verify/' + encodeURIComponent(ref))
  if (d?.status === 'success' && d.reference === ref) {
    await db(env, 'confirm_payment', { p_ref: ref, p_paid: d.amount, p_currency: d.currency, p_channel: d.channel || '' })
    return true
  }
  return false
}

// ---------- Payouts to agents ----------
const result = (env, y, r, x = {}) => db(env, 'payout_result', { p_ref: y.ref, p_result: r, p_code: x.code || null, p_needs_code: !!x.otp, p_note: x.note || '' })
async function readTransfer(env, y, d) {
  if (d.status === 'success') return result(env, y, 'paid', { code: d.transfer_code })
  if (['failed', 'reversed', 'abandoned', 'blocked', 'rejected'].includes(d.status)) return result(env, y, 'failed', { note: { failed: 'The network could not take it. Check the number and the name.', reversed: 'The network sent it back. Check the number and the name.' }[d.status] || 'It was not approved in time.' })
  return result(env, y, 'wait', { code: d.transfer_code, otp: d.status === 'otp' }) // pending, received, otp
}
async function checkPayout(env, y) {
  const r = await askPaystack(env, '/transfer/verify/' + y.ref)
  if (r.ok) return readTransfer(env, y, r.data)
  // Paystack does not know this reference: it was never sent. Pressing Send again uses the same reference, so it is safe.
  if (r.http === 404 || /not found/i.test(r.message)) return y.status === 'sending' && result(env, y, 'back', { note: 'Paystack did not receive this the first time. You can send it again.' })
}
async function sendPayout(env, y) {
  const banks = await askPaystack(env, '/bank?currency=GHS&type=mobile_money'), find = { MTN: /mtn/i, Telecel: /telecel|vodafone/i, AT: /airtel|tigo|^at\b/i }[y.network]
  const bank = banks.ok && banks.data.find(b => find.test(b.name)); if (!bank) return result(env, y, 'back', { note: banks.message || `Paystack does not list ${y.network}.` })
  const who = await askPaystack(env, '/transferrecipient', { type: 'mobile_money', name: y.account_name, account_number: y.phone, bank_code: bank.code, currency: 'GHS' })
  if (!who.ok) return result(env, y, 'back', { note: 'Paystack: ' + who.message })
  const t = await askPaystack(env, '/transfer', { source: 'balance', amount: y.amount - y.fee, currency: 'GHS', recipient: who.data.recipient_code, reference: y.ref, reason: 'BINGIDATA earnings' })
  if (t.ok) return readTransfer(env, y, t.data)
  if (/unique reference|reference/i.test(t.message)) return checkPayout(env, y) // it went out before: see how it ended
  return result(env, y, 'back', { note: 'Paystack: ' + t.message })
}

// ---------- Sending orders ----------
async function record(env, o, a) {
  if (a.result === 'ok') await db(env, 'update_order', { p_id: o.id, p_status: a.status, p_supplier_ref: a.supplier_ref || null, p_message: a.message || '', p_codes: a.codes || null, p_cost: a.cost ?? null })
  else if (a.result === 'refused') await db(env, 'update_order', { p_id: o.id, p_status: 'failed', p_supplier_ref: null, p_message: a.message, p_codes: null })
  else if (a.result === 'later') {
    await db(env, 'update_order', { p_id: o.id, p_status: 'queued', p_supplier_ref: null, p_message: a.message, p_codes: null })
    if (a.message) await db(env, 'note_supplier', { p_balance: null, p_note: a.message })
  } else if (o.status !== 'processing') await db(env, 'update_order', { p_id: o.id, p_status: 'check', p_supplier_ref: null, p_message: a.message || o.message || '', p_codes: null })
}
async function inGroups(list, size, work) { for (let i = 0; i < list.length; i += size) await Promise.all(list.slice(i, i + size).map(x => work(x).catch(e => console.error('order', x.id || x.ref, e.message)))) }

export async function sendQueued(env, limit, ids = null) {
  const list = await db(env, 'claim_orders', { p_limit: limit, p_ids: ids })
  if (!list.length) return 0
  const sms = list.some(o => o.kind === 'checker') ? await db(env, 'wants_sms') : false
  await inGroups(list, 4, async o => record(env, o, await dm.sendOrder(env, o, sms)))
  return list.length
}
async function checkOrder(env, o) { await record(env, o, await dm.lookUp(env, o, o.kind === 'checker' ? await db(env, 'wants_sms') : false)) }
async function refreshCatalogue(env) {
  const c = await dm.catalogue(env)
  const n = (c.data ? await db(env, 'sync_products', { p_kind: 'data', p_items: c.data }) : 0) + (c.checker ? await db(env, 'sync_products', { p_kind: 'checker', p_items: c.checker }) : 0)
  // Kept apart, so that a missing 004_mashup.sql cannot stop the other lists.
  let mashups = 0, note = c.note
  if (c.mashup?.length) try { mashups = await db(env, 'sync_mashup', { p_items: c.mashup }) } catch { note = [note, 'Mashup: run database/004_mashup.sql in Supabase, then read the list again.'].filter(Boolean).join(' ') }
  return { count: n + mashups, note, left: c.left }
}

// Runs every minute. The numbers keep it inside Cloudflare's free limit of 50 outside calls per run.
export async function everyMinute(env, minute) {
  await db(env, 'park_lost_orders')
  await sendQueued(env, 8)
  await inGroups(await db(env, 'take_open_orders', { p_limit: 5 }), 4, o => checkOrder(env, o))
  await inGroups(await db(env, 'take_open_payments', { p_limit: 2 }), 2, y => settle(env, y.ref))
  await inGroups(await db(env, 'take_open_payouts', { p_limit: 2 }), 2, y => checkPayout(env, y))
  if (minute % 10 === 0) { const b = await dm.balance(env); await db(env, 'note_supplier', { p_balance: b.balance ?? null, p_note: b.note || '' }) }
  if (minute === 5) await refreshCatalogue(env)
}

async function warnNumbers(env, products, items, sure) {
  if (sure) return
  const mtn = new Set(products.filter(p => p.kind === 'data' && p.network === 'MTN').map(p => p.id))
  const bad = await dm.doubtful(env, [...new Set(items.filter(i => mtn.has(i.product_id)).map(i => i.phone))])
  if (bad.length) throw new Refuse('NUMBER_WARNING', 409, { numbers: bad })
}
const basket = items => {
  if (!Array.isArray(items) || !items.length || items.length > 100) throw new Refuse('BAD_ITEMS')
  return items.map(i => ({ product_id: whole(i.product_id), phone: cleanPhone(i.phone), qty: whole(i.qty ?? 1) }))
}
async function buy(env, ctx, uid, items, key, source, sure = true) {
  items = basket(items)
  if (!sure) await warnNumbers(env, (await db(env, 'shop', { p_user: uid })).products, items, false)
  const orders = await db(env, 'buy_with_wallet', { p_user: uid, p_items: items, p_key: String(key || ''), p_source: source })
  ctx.waitUntil(sendQueued(env, 8, orders.map(o => o.id)))
  return orders
}

const routes = {
  'GET shop': async ({ env, uid }) => db(env, 'shop', { p_user: uid }),
  'GET me': async ({ env, uid }) => db(env, 'whoami', { p_user: must(uid) }),
  'POST me': async ({ env, uid, b }) => db(env, 'save_me', { p_user: must(uid), p_name: String(b.full_name || ''), p_phone: String(b.phone || ''), p_email: b.email ? mail(b.email) : '' }),
  'GET my/referrals': async ({ env, uid }) => db(env, 'my_referrals', { p_user: must(uid) }),
  'POST referral': async ({ env, uid, b }) => ({ counted: await db(env, 'claim_referral', { p_user: must(uid), p_code: String(b.code || '').slice(0, 40) }) }),
  'POST buy': async ({ env, uid, b, ctx }) => ({ refs: (await buy(env, ctx, must(uid), b.items, b.key, 'web', !!b.sure)).map(o => o.ref) }),
  // Signed in, but paying this order with mobile money instead of the wallet.
  'POST momo-buy': async ({ env, uid, b, origin, req }) => {
    must(uid); await slow(env, req)
    const items = basket(b.items); if (!b.sure) await warnNumbers(env, (await db(env, 'shop', { p_user: uid })).products, items, false)
    return payPage(env, await db(env, 'start_user_order', { p_user: uid, p_items: items }), origin)
  },
  'POST guest-buy': async ({ env, b, origin, req }) => {
    await slow(env, req)
    const email = mail(b.email)
    const phone = cleanPhone(b.phone), id = whole(b.product_id)
    if (!b.sure) await warnNumbers(env, (await db(env, 'shop')).products, [{ product_id: id, phone }], false)
    return payPage(env, await db(env, 'start_guest_order', { p_product: id, p_phone: phone, p_qty: whole(b.qty ?? 1), p_email: email }), origin)
  },
  'GET store': async ({ env, q }) => db(env, 'store_view', { p_slug: q.get('slug') || '' }),
  'POST store/buy': async ({ env, b, origin, req }) => {
    await slow(env, req)
    const email = mail(b.email), phone = cleanPhone(b.phone), id = whole(b.product_id), slug = String(b.slug || '')
    if (!b.sure) await warnNumbers(env, (await db(env, 'store_view', { p_slug: slug })).products, [{ product_id: id, phone }], false)
    return payPage(env, await db(env, 'start_store_order', { p_slug: slug, p_product: id, p_phone: phone, p_qty: whole(b.qty ?? 1), p_email: email, p_price: whole(b.price) }), `${origin}/s/${slug.toLowerCase()}`)
  },
  'GET invite': async ({ env, q, req }) => { await slow(env, req); const v = await db(env, 'invite_view', { p_code: q.get('code') || '' }); if (!v) throw new Refuse('BAD_INVITE', 404); return v },
  'POST invite': async ({ env, uid, b }) => db(env, 'join_agent', { p_user: must(uid), p_code: String(b.code || '') }),
  // The joining fee. The account changes only when Paystack confirms the money.
  'POST join': async ({ env, uid, b, origin, req }) => { must(uid); await slow(env, req); return payPage(env, await db(env, 'start_joining', { p_user: uid, p_code: String(b.code || '') }), origin) },
  'GET my/store': async ({ env, uid }) => db(env, 'my_store', { p_user: must(uid) }),
  'POST my/store': async ({ env, uid, b }) => db(env, 'save_store', { p_user: must(uid), p_slug: String(b.slug || ''), p_name: String(b.name || ''), p_whatsapp: String(b.whatsapp || ''), p_notice: String(b.notice || ''), p_open: b.open !== false }),
  'POST my/invite': async ({ env, uid }) => db(env, 'new_invite', { p_user: must(uid) }),
  'GET my/prices': async ({ env, uid }) => db(env, 'my_prices', { p_user: must(uid) }),
  'POST my/prices': async ({ env, uid, b }) => {
    if (!Array.isArray(b.items)) throw new Refuse('BAD_ITEMS')
    return db(env, 'save_prices', { p_user: must(uid), p_items: b.items.map(i => ({ id: whole(i.id), store_price: whole(i.store_price), sub_price: i.sub_price == null ? null : whole(i.sub_price) })) })
  },
  'GET my/orders': async ({ env, uid, q }) => db(env, 'store_orders', { p_user: must(uid), p_before: Number(q.get('before')) || null }),
  'GET my/earnings': async ({ env, uid }) => db(env, 'my_earnings', { p_user: must(uid) }),
  'POST my/payout': async ({ env, uid, b }) => db(env, 'ask_payout', { p_user: must(uid), p_amount: whole(b.amount), p_phone: cleanPhone(b.phone), p_name: String(b.name || ''), p_network: String(b.network || '') }),
  'POST my/earnings': async ({ env, uid, b }) => db(env, 'earnings_to_wallet', { p_user: must(uid), p_amount: whole(b.amount) }),
  'GET my/team': async ({ env, uid }) => db(env, 'my_team', { p_user: must(uid) }),
  'POST my/team/remove': async ({ env, uid, b }) => db(env, 'leave_team', { p_agent: must(uid), p_sub: b.id }),
  'POST topup': async ({ env, uid, b, origin }) => payPage(env, await db(env, 'start_topup', { p_user: must(uid), p_amount: whole(b.amount) }), origin),
  'POST payment': async ({ env, b, ctx, uid, req }) => {
    await slow(env, req)
    const ref = String(b.ref || ''), before = await db(env, 'payment_view', { p_ref: ref })
    if (!before) throw new Refuse('NO_SUCH_PAYMENT', 404)
    if (before.status === 'waiting' && await settle(env, ref) && before.order) ctx.waitUntil(sendQueued(env, 8, before.order_ids || [before.order.id]))
    const v = await db(env, 'payment_view', { p_ref: ref })
    if (v.user_id && v.user_id !== uid) throw new Refuse('NO_SUCH_PAYMENT', 404)
    v.count = v.order_ids?.length || 1; delete v.order_ids; delete v.user_id; return v
  },
  'GET orders': async ({ env, uid, q }) => db(env, 'my_orders', { p_user: must(uid), p_before: Number(q.get('before')) || null, p_q: (q.get('q') || '').trim().slice(0, 30) }),
  'POST orders/cancel': async ({ env, uid, b }) => {
    const ref = String(b.ref || ''), c = await db(env, 'cancel_queued', { p_user: must(uid), p_ref: ref })
    if (!c.done) {
      if (c.status !== 'processing' || c.kind === 'checker' || !c.supplier_ref || !await dm.cancel(env, c.supplier_ref)) throw new Refuse('TOO_LATE')
      await db(env, 'update_order', { p_id: c.id, p_status: 'failed', p_supplier_ref: null, p_message: 'Cancelled by the customer', p_codes: null })
    }
    return db(env, 'my_order', { p_user: uid, p_ref: ref })
  },
  'GET track': async ({ env, q, req }) => { await slow(env, req); const o = await db(env, 'track_order', { p_ref: q.get('ref') || '', p_phone: cleanPhone(q.get('phone')) }); if (!o) throw new Refuse('NO_SUCH_ORDER', 404); return o },
  'GET wallet': async ({ env, uid, q }) => db(env, 'my_wallet', { p_user: must(uid), p_before: Number(q.get('before')) || null }),
  'GET keys': async ({ env, uid }) => db(env, 'my_keys', { p_user: must(uid) }),
  'POST keys': async ({ env, uid, b }) => {
    const key = 'bingi_' + [...crypto.getRandomValues(new Uint8Array(24))].map(x => x.toString(16).padStart(2, '0')).join('')
    await db(env, 'add_key', { p_user: must(uid), p_name: String(b.name || ''), p_hash: await hash(key), p_hint: key.slice(0, 10) + '…' + key.slice(-4) }); return { key }
  },
  'POST keys/stop': async ({ env, uid, b }) => db(env, 'stop_key', { p_user: must(uid), p_id: whole(b.id) }),

  // DataMart and Paystack knock here when something changed. What they say is not trusted: we go and look for ourselves.
  'POST hook/paystack': async ({ env, b, ctx }) => {
    const ref = String(b?.data?.reference || '')
    if (/^bdp-[0-9]+-[0-9a-f]{32}$/.test(ref)) { for (const y of await db(env, 'payout_by_ref', { p_ref: ref })) await checkPayout(env, y); return { received: true } }
    const v = /^BD[TGJ][0-9A-F]{12}$/.test(ref) && await db(env, 'payment_view', { p_ref: ref })
    if (v && v.status === 'waiting' && await settle(env, ref) && v.order) ctx.waitUntil(sendQueued(env, 8, v.order_ids || [v.order.id]))
    return { received: true }
  },
  'POST hook/datamart': async ({ env, b }) => {
    const ref = String(b?.data?.orderReference || '').slice(0, 80)
    for (const o of ref ? await db(env, 'order_by_supplier_ref', { p_ref: ref }) : []) await checkOrder(env, o)
    return { received: true }
  },

  // ---------- Administrator (each database function checks the account again) ----------
  'GET admin/home': async ({ env, uid, q }) => db(env, 'admin_home', { p_admin: must(uid), p_from: q.get('from'), p_to: q.get('to') }),
  'GET admin/orders': async ({ env, uid, q }) => db(env, 'admin_orders', { p_admin: must(uid), p_filter: q.get('filter') || 'all', p_q: (q.get('q') || '').trim(), p_before: Number(q.get('before')) || null }),
  'POST admin/orders/done': async ({ env, uid, b }) => db(env, 'admin_finish', { p_admin: must(uid), p_id: whole(b.id) }),
  'POST admin/orders/refund': async ({ env, uid, b }) => { await db(env, 'admin_refund', { p_admin: must(uid), p_id: whole(b.id), p_why: String(b.why || '') }); return { ok: true } },
  'GET admin/products': async ({ env, uid }) => db(env, 'admin_products', { p_admin: must(uid) }),
  'POST admin/products': async ({ env, uid, b }) => db(env, 'admin_save_product', { p_admin: must(uid), p: b }),
  'POST admin/products/delete': async ({ env, uid, b }) => db(env, 'admin_delete_mashup', { p_admin: must(uid), p_id: whole(b.id) }),
  'POST admin/products/fetch': async ({ env, uid }) => {
    await db(env, 'admin_products', { p_admin: must(uid) })
    const [r, bal] = await Promise.all([refreshCatalogue(env), dm.balance(env)])
    await db(env, 'note_supplier', { p_balance: bal.balance ?? null, p_note: bal.note || r.note }); return r
  },
  'POST admin/products/price-all': async ({ env, uid, b }) => ({ count: await db(env, 'admin_price_all', { p_admin: must(uid), p_kind: b.kind, p_network: b.network || '', p_percent: Number(b.percent), p_agent_percent: Number(b.agent_percent), p_on: !!b.on }) }),
  'GET admin/customers': async ({ env, uid, q }) => db(env, 'admin_customers', { p_admin: must(uid), p_q: (q.get('q') || '').trim() }),
  'POST admin/customers': async ({ env, uid, b }) => db(env, 'admin_set_customer', { p_admin: must(uid), p_id: b.id, p_role: b.role, p_blocked: !!b.blocked }),
  'GET admin/wallet': async ({ env, uid, q }) => db(env, 'admin_wallet', { p_admin: must(uid), p_id: q.get('id') }),
  'POST admin/wallet': async ({ env, uid, b }) => ({ balance: await db(env, 'adjust_wallet', { p_admin: must(uid), p_user: b.id, p_amount: whole(b.amount), p_note: String(b.note || '') }) }),
  'GET admin/payments': async ({ env, uid }) => db(env, 'admin_payments', { p_admin: must(uid) }),
  'POST admin/payments/refund': async ({ env, uid, b }) => {
    const ref = String(b.ref || ''); await db(env, 'admin_payment_refund', { p_admin: must(uid), p_ref: ref, p_undo: false })
    // Only a clear "no" from Paystack undoes the mark. A lost connection does not, or a second press could pay twice.
    if (!await paystack(env, '/refund', { transaction: ref })) { await db(env, 'admin_payment_refund', { p_admin: uid, p_ref: ref, p_undo: true }); throw new Refuse('REFUND_FAILED', 502) }
    return { ok: true }
  },
  'GET admin/payouts': async ({ env, uid }) => db(env, 'admin_payouts', { p_admin: must(uid) }),
  'POST admin/payouts/refuse': async ({ env, uid, b }) => db(env, 'admin_payout_refuse', { p_admin: must(uid), p_id: whole(b.id), p_note: String(b.note || '') }),
  'POST admin/payouts/send': async ({ env, uid, b }) => {
    const y = await db(env, 'admin_payout_start', { p_admin: must(uid), p_id: whole(b.id) })
    // With no clear answer it stays 'sending', and the check that runs every minute finds out what happened.
    await sendPayout(env, y).catch(e => console.error('payout', y.id, e.message))
    return db(env, 'admin_payouts', { p_admin: uid })
  },
  'POST admin/payouts/code': async ({ env, uid, b }) => {
    const y = await db(env, 'admin_payout_get', { p_admin: must(uid), p_id: whole(b.id) }); if (y?.status !== 'sending' || !y.transfer_code) throw new Refuse('NOT_POSSIBLE')
    const r = await askPaystack(env, '/transfer/finalize_transfer', { transfer_code: y.transfer_code, otp: String(b.code || '').trim() }); if (!r.ok) throw new Refuse('BAD_CODE')
    await readTransfer(env, y, r.data); return db(env, 'admin_payouts', { p_admin: uid })
  },
  'GET admin/paystack': async ({ env, uid }) => { await db(env, 'admin_check', { p_admin: must(uid) }); const l = await paystack(env, '/balance'); return { balance: l?.find(x => x.currency === 'GHS')?.balance ?? null } },
  'GET admin/joinings': async ({ env, uid }) => db(env, 'admin_joinings', { p_admin: must(uid) }),
  'POST admin/joinings': async ({ env, uid, b }) => db(env, 'admin_decide_joining', { p_admin: must(uid), p_ref: String(b.ref || ''), p_yes: b.yes === true }),
  'GET admin/settings': async ({ env, uid }) => db(env, 'admin_settings', { p_admin: must(uid) }),
  'POST admin/settings': async ({ env, uid, b }) => db(env, 'admin_save_settings', { p_admin: must(uid), p: b }),
}

// ---------- API for agents who sell from their own website ----------
const cedis = p => p / 100
const forApi = o => ({ reference: o.ref, product: o.name, network: o.network, phoneNumber: o.phone, quantity: o.qty, price: cedis(o.amount), status: ['sending', 'check', 'queued'].includes(o.status) ? 'processing' : o.status, cards: o.status === 'completed' ? o.codes || undefined : undefined, createdAt: o.created_at })
async function agentApi({ env, req, ctx, path, b }) {
  const uid = await db(env, 'use_api_key', { p_hash: await hash(req.headers.get('X-API-Key') || '') })
  if (!uid) throw new Refuse('KEY', 401)
  await slow(env, req, uid)
  const data = async () => {
    if (req.method === 'GET' && path === 'balance') return { balance: cedis((await db(env, 'whoami', { p_user: uid })).balance), currency: 'GHS' }
    if (req.method === 'GET' && path === 'products') return (await db(env, 'shop', { p_user: uid })).products.map(p => ({ id: p.id, type: p.kind, network: p.network, name: p.name, price: cedis(p.price) }))
    if (req.method === 'GET' && path.startsWith('orders/')) { const o = await db(env, 'my_order', { p_user: uid, p_ref: path.slice(7) }); if (!o) throw new Refuse('NO_SUCH_ORDER', 404); return forApi(o) }
    if (req.method === 'POST' && path === 'purchase') {
      const key = req.headers.get('X-Idempotency-Key') || ''; if (key.length < 8 || key.length > 100) throw new Refuse('NEED_KEY')
      return forApi((await buy(env, ctx, uid, [{ product_id: b.productId, phone: b.phoneNumber, qty: b.quantity }], 'api-' + (await hash(key)).slice(0, 40), 'api'))[0])
    }
    throw new Refuse('NOT_FOUND', 404)
  }
  return { status: 'success', data: await data() }
}

async function slow(env, req, who) {
  if (env.LIMIT && !(await env.LIMIT.limit({ key: who || req.headers.get('CF-Connecting-IP') || '?' })).success) throw new Refuse('SLOW_DOWN', 429)
}
const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } })

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url), path = url.pathname.replace(/^\/api\//, '').replace(/\/$/, '')
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(req)
    const api = path.startsWith('v1/')
    try {
      let b = {}
      if (req.method === 'POST' && path === 'hook/sms') return sendCode(env, req, (await req.text()).slice(0, 60000))
      if (req.method === 'POST') { const t = await req.text(); if (t.length > 60000) throw new Refuse('BAD_ITEMS', 413); try { b = JSON.parse(t || '{}') || {} } catch { throw new Refuse('BAD_ITEMS') } }
      if (api) return reply(await agentApi({ env, req, ctx, path: path.slice(3), b }))
      const work = routes[`${req.method} ${path}`]; if (!work) throw new Refuse('NOT_FOUND', 404)
      const uid = path.startsWith('hook/') ? null : await user(env, req)
      return reply(await work({ env, req, ctx, b, uid, q: url.searchParams, origin: url.origin }) ?? { ok: true })
    } catch (e) {
      if (!(e instanceof Refuse)) console.error(path, e.message)
      const code = e instanceof Refuse ? e.code : 'ERROR', message = WORDS[code] || 'Something went wrong. Please try again.'
      return reply(api ? { status: 'error', code, message } : { error: message, code, ...e.extra }, e.http || 500)
    }
  },
  async scheduled(event, env, ctx) { ctx.waitUntil(everyMinute(env, new Date(event.scheduledTime).getUTCMinutes())) },
}

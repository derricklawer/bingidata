// The only file that talks to DataMart (https://beta.datamartgh.shop/api-doc).
// Every function answers { result, ... } where result is one of:
//   'ok'      DataMart took the order
//   'refused' DataMart said no, nothing was bought, and trying again will not help
//   'later'   DataMart said no for now (their wallet is low, busy, key problem). Nothing was bought
//   'unsure'  No clear answer. It MAY have been bought, so it must never be refunded or re-bought with a new key
const HOST = 'https://api.datamartgh.shop'
export const NETWORKS = { MTN: 'YELLO', Telecel: 'TELECEL', AT: 'AT_PREMIUM' }
// MTN mashup. Not in DataMart's guide, but it is in their live list. Its "capacity" is the size in cedis, NOT gigabytes:
// 10 is the GHS 10 mashup with about 511MB, minutes and SMS. What is inside comes from the list their own website uses.
const MASHUP = 'MTN_COMBO'
const NAMES = Object.fromEntries(Object.entries(NETWORKS).map(([a, b]) => [b, a]))
const pesewas = v => Math.round(Number(v) * 100)

async function call(env, path, { method = 'GET', body, key } = {}) {
  const headers = { 'Content-Type': 'application/json', 'X-API-Key': (env.DATAMART_API_KEY || '').trim() }
  if (env.DATAMART_API_SECRET) headers['X-API-Secret'] = env.DATAMART_API_SECRET.trim()
  if (key) headers['X-Idempotency-Key'] = key
  try {
    const r = await fetch((env.DATAMART_HOST || HOST) + path, { method, headers, body: body && JSON.stringify(body), signal: AbortSignal.timeout(25000) })
    let json = null; try { json = await r.json() } catch { /* not JSON */ }
    return { http: r.status, json, ok: r.ok && json?.status === 'success' }
  } catch (e) { return { http: 0, json: null, ok: false, lost: true } }
}

export const supplierRef = (env, o) => (env.DATAMART_REF_PREFIX || '').trim() + o.ref

function judge(r) {
  const text = String(r.json?.message || '').slice(0, 250), code = r.json?.code || ''
  if (r.ok) return { result: 'ok' }
  if (!r.json || r.http === 0 || r.http >= 500 && code !== 'AUTH_BACKEND_UNAVAILABLE' || r.http < 400 || code === 'REQUEST_IN_PROGRESS' || r.http === 409) return { result: 'unsure', message: text || 'No clear answer from DataMart' }
  if (/duplicate|already (exists|used|been used)|must be unique/i.test(text)) return { result: 'unsure', message: text }
  if (r.json.requiredAmount != null || /insufficient|not enough/i.test(text + code)) return { result: 'later', message: 'Your DataMart wallet is too low. Top it up and waiting orders go out by themselves.' }
  if ([401, 403, 429, 503].includes(r.http)) return { result: 'later', message: `DataMart did not accept the request (${code || r.http}): ${text}` }
  return { result: 'refused', message: text || `DataMart error ${r.http}` }
}

const STATUS = { completed: 'completed', failed: 'failed', refunded: 'failed', cancelled: 'failed' } // pending, waiting, processing: still on its way
const cards = d => (d.cards || [d]).filter(c => c.serialNumber || c.pin).map(c => ({ serial: c.serialNumber, pin: c.pin }))

export async function sendOrder(env, o, sms) {
  const ref = supplierRef(env, o)
  if (o.kind !== 'checker') {
    const r = await call(env, '/api/developer/purchase', { method: 'POST', key: `${ref}-${o.attempt}`,
      body: { phoneNumber: o.phone, network: o.kind === 'mashup' ? MASHUP : NETWORKS[o.network], capacity: o.supplier_code, gateway: 'wallet', ref } })
    const j = judge(r); if (j.result !== 'ok') return j
    const d = r.json.data || {}
    return { result: 'ok', status: STATUS[d.orderStatus] || 'processing', supplier_ref: d.orderReference || ref, message: d.orderStatus || '', cost: d.price != null ? pesewas(d.price) : null, balance: d.balanceAfter }
  }
  const body = { checkerType: o.supplier_code, phoneNumber: o.phone, ref, skipSms: !sms }, many = o.qty > 1
  const r = await call(env, many ? '/api/checkers/bulk-purchase' : '/api/checkers/purchase', { method: 'POST', key: `${ref}-${o.attempt}`, body: many ? { ...body, quantity: o.qty } : body })
  const j = judge(r); if (j.result !== 'ok') return j
  const d = r.json.data || {}, c = cards(d)
  if (c.length < o.qty) return { result: 'unsure', message: 'DataMart answered without all the card numbers. Look on DataMart.' }
  return { result: 'ok', status: 'completed', supplier_ref: d.reference || d.cards?.[0]?.reference || ref, message: '', codes: c, cost: d.totalCost ?? d.price ? pesewas(d.totalCost ?? d.price) : null, balance: d.balanceAfter }
}

// Finds out what happened to an order that was sent before.
export async function lookUp(env, o, sms) {
  if (o.kind !== 'checker') {
    // Same key, so DataMart gives back its first answer and does not charge twice (they remember keys for 24 hours).
    if (o.status === 'check') return sendOrder(env, o, sms)
    const r = await call(env, '/api/developer/order-status/' + encodeURIComponent(o.supplier_ref))
    if (!r.ok) return { result: 'unsure' }
    return { result: 'ok', status: STATUS[r.json.data.orderStatus] || 'processing', supplier_ref: o.supplier_ref, message: r.json.data.orderStatus }
  }
  const ref = supplierRef(env, o), r = await call(env, '/api/checkers/order-status/' + encodeURIComponent(ref))
  if (r.ok) {
    const c = cards(r.json.data)
    if (c.length >= o.qty) return { result: 'ok', status: 'completed', supplier_ref: r.json.data.reference || ref, message: '', codes: c }
    return { result: 'unsure', message: 'Bought on DataMart, but the cards could not be read back. Look on DataMart.' }
  }
  if (r.http === 404) {
    const v = await call(env, '/api/checkers/validate-reference', { method: 'POST', body: { reference: ref } })
    if (v.ok && v.json.data.available === true && v.json.data.exists === false) return { result: 'later', message: '' } // never bought: safe to send again
  }
  return { result: 'unsure', message: o.message || 'No clear answer from DataMart' }
}

export async function cancel(env, supplier_ref) {
  const r = await call(env, '/api/developer/cancel-order', { method: 'POST', body: { reference: supplier_ref, reason: 'Customer asked' } })
  return r.ok && r.json.data?.orderStatus === 'cancelled'
}

export async function balance(env) {
  const r = await call(env, '/api/developer/balance')
  return r.ok ? { balance: Number(r.json.data.balance) } : { note: r.http === 0 ? 'DataMart could not be reached.' : judge(r).message || `DataMart answered ${r.http}` }
}

// Says in plain words why DataMart did not send something, for the administrator.
function why(env, r) {
  const code = r.json?.code || '', text = String(r.json?.message || '').slice(0, 200), said = ` (DataMart said: ${[r.http, code, text].filter(Boolean).join(' ')})`
  if (!(env.DATAMART_API_KEY || '').trim()) return 'DATAMART_API_KEY is not in Cloudflare yet. Add it under Settings, Variables and Secrets, then deploy.'
  if (r.http === 0) return 'DataMart could not be reached. Try again in a minute.'
  if (/IP_NOT_ALLOWED/.test(code)) return 'The IP allow-list is on for your DataMart key. Turn it off on DataMart, API Keys.' + said
  if (/RULE/.test(code)) return 'Your DataMart key has a rule that this app did not meet. Check that DATAMART_API_SECRET and DATAMART_REF_PREFIX in Cloudflare match API rules on DataMart.' + said
  if (r.http === 401 || r.http === 403) return 'DataMart did not accept the key. Check DATAMART_API_KEY in Cloudflare. A new key on DataMart stops the old one.' + said
  if (r.http === 429) return 'DataMart is busy. Try again in a minute.' + said
  return 'DataMart did not send its list.' + said
}
// DataMart sometimes puts an impossible price on a bundle (Telecel 5GB was 5e+31 on Dec 31 2026). Such a line, or one with no
// size or price, is left out, and one line is kept for each size, so that one odd line cannot stop the whole list.
const fair = p => p.cost > 0 && p.cost <= 1000000 // up to GHS 10,000
const tidy = list => [...new Map(list.filter(p => p.code && p.code !== 'undefined' && fair(p)).map(p => [p.network + ' ' + p.code, p])).values()]
function inside(c) {
  const mb = Number(c.mb), size = mb >= 1000 ? `${+(mb / 1000).toFixed(2)}GB` : `${mb}MB`
  return { name: `MTN Mashup ${size}`, detail: [c.onnetMins && `${c.onnetMins} MTN minutes`, c.offnetMins && `${c.offnetMins} minutes to other networks`, c.sms && `${c.sms} SMS`, c.validityDays && `lasts ${c.validityDays} days`].filter(Boolean).join(', ') }
}
export async function catalogue(env) {
  const [a, b, m] = await Promise.all([call(env, '/api/developer/data-packages'), call(env, '/api/checkers/products'), call(env, '/api/combo/packages')])
  const packs = !a.ok ? [] : Array.isArray(a.json.data) ? a.json.data : Object.entries(a.json.data || {}).flatMap(([net, l]) => Array.isArray(l) ? l.map(p => ({ ...p, network: net })) : [])
  const all = packs.filter(p => NAMES[p.network]).map(p => (
    { network: NAMES[p.network], name: `${NAMES[p.network]} ${p.capacity}GB`, code: String(p.capacity), cost: pesewas(p.price), sort: Number(p.capacity) || 0, in_stock: p.inStock !== false }))
  const data = a.ok ? tidy(all) : null, left = all.filter(p => p.code !== 'undefined' && !fair(p)).map(p => p.name)
  const boxes = new Map(m.ok && Array.isArray(m.json.data) ? m.json.data.filter(c => c.mb > 0).map(c => [String(c.cost), c]) : [])
  const mashup = !a.ok ? null : tidy(packs.filter(p => p.network === MASHUP).map(p => { const c = boxes.get(String(p.capacity))
    return { network: 'MTN', code: String(p.capacity), cost: pesewas(p.price), in_stock: p.inStock !== false && m.json?.open !== false, ...(c ? inside(c) : { name: '', detail: '' }) } }))
  const checker = !b.ok ? null : tidy((Array.isArray(b.json.data) ? b.json.data : []).map(p => ({ network: 'WAEC', name: p.name + ' result checker', code: String(p.name), cost: pesewas(p.price), in_stock: !!p.inStock })))
  const notes = [!a.ok ? 'Data bundles: ' + why(env, a) : !data.length ? 'Data bundles: DataMart accepted the key but its list was empty.' : '', !b.ok ? 'Result checkers: ' + why(env, b) : !checker.length ? 'Result checkers: DataMart accepted the key but its list was empty.' : '']
  return { data, checker, mashup, left, note: !a.ok && !b.ok && why(env, a) === why(env, b) ? why(env, a) : notes.filter(Boolean).join(' ') }
}

// Numbers MTN is likely to refuse. Nothing is charged. If DataMart is busy we simply do not warn.
export async function doubtful(env, phones) {
  if (!phones.length) return []
  const r = await call(env, '/api/developer/verify-number/bulk', { method: 'POST', body: { numbers: phones.slice(0, 100) } })
  return r.ok ? (r.json.results || []).filter(x => x.accepted === false).map(x => x.normalized || x.number) : []
}

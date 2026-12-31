// The customer's own pages: orders, wallet, many at once, tracking, account.
import { useEffect, useState } from 'react'
import { call, goPay, auth } from '@api'
import { cedis, toPesewas, when, Field, Bad, Good, Go, Status, Cards, Copy, Loading, useLoad, NETS, tidy, phoneOk, newKey } from '../ui.jsx'

export function Orders({ refresh }) {
  const [q, setQ] = useState(''), [error, setError] = useState(''), [end, setEnd] = useState(false)
  const l = useLoad(() => call('GET', 'orders?q=' + encodeURIComponent(q.trim())), [q])
  const open = l.data?.some(o => ['queued', 'processing'].includes(o.status))
  useEffect(() => { if (!open) return; const t = setInterval(() => { if (!document.hidden) { l.load(); refresh() } }, 20000); return () => clearInterval(t) }, [open, q]) // eslint-disable-line
  async function cancel(o) { setError(''); try { const n = await call('POST', 'orders/cancel', { ref: o.ref }); l.set(l.data.map(x => x.id === o.id ? n : x)); refresh() } catch (e) { setError(e.message) } }
  async function older() { try { const more = await call('GET', `orders?q=${encodeURIComponent(q.trim())}&before=${l.data.at(-1).id}`); setEnd(more.length < 30); l.set([...l.data, ...more]) } catch (e) { setError(e.message) } }
  return <><h1>My orders</h1><Field label="Find by phone number or reference"><input type="search" value={q} onChange={e => { setQ(e.target.value); setEnd(false) }} /></Field><Bad>{error}</Bad>
    {!l.data ? <Loading error={l.error} retry={l.load} /> : !l.data.length ? <p className="empty">{q ? 'No order matches that.' : 'You have not bought anything yet.'}</p> :
      <ul className="rows">{l.data.map(o => <li key={o.id}><OrderRow o={o} /><Cards codes={o.codes} />{['queued', 'processing'].includes(o.status) && o.kind !== 'checker' && <Go className="small" onClick={() => cancel(o)}>Cancel</Go>}</li>)}</ul>}
    {l.data?.length >= 30 && !end && <Go className="small wide" onClick={older}>Show older orders</Go>}</>
}
export const OrderRow = ({ o }) => <div className="row"><i className={'dot ' + (o.kind === 'checker' ? 'exam' : o.network)} /><div><b>{o.name}{o.qty > 1 ? ` × ${o.qty}` : ''}</b><span>{o.phone}</span><small>{when(o.created_at)} · {o.ref}</small></div><div className="end"><b>{cedis(o.amount)}</b><Status s={o.status} /></div></div>

export function Wallet({ me, shop }) {
  const [amount, setAmount] = useState(''), [error, setError] = useState(''), l = useLoad(() => call('GET', 'wallet'), [me.balance]), s = shop.settings
  const p = toPesewas(amount), fee = Math.ceil(p * s.fee_percent / 100)
  async function add() { setError(''); if (p < s.min_topup) return setError(`The smallest amount is ${cedis(s.min_topup)}.`); try { goPay(await call('POST', 'topup', { amount: p })) } catch (e) { setError(e.message) } }
  return <><h1>Wallet</h1><div className="two"><section className="balance"><span>Money in your wallet</span><b>{cedis(me.balance)}</b></section>
    <section className="box"><h2>Add money</h2><div className="chips">{[10, 20, 50, 100, 200].map(x => <button key={x} aria-pressed={amount === String(x)} onClick={() => setAmount(String(x))}>{x}</button>)}</div>
      <Field label="Amount in cedis"><input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} placeholder="50.00" /></Field>
      {fee > 0 && <p className="quiet">Payment charge {cedis(fee)}. You pay {cedis(p + fee)}.</p>}<Bad>{error}</Bad><Go onClick={add}>Pay with mobile money or card</Go></section></div>
    <h2>Every movement</h2>{!l.data ? <Loading error={l.error} retry={l.load} /> : <Entries list={l.data} />}</>
}
const KIND = { topup: 'Money added', order: 'Order', refund: 'Refund', adjust: 'Changed by BINGIDATA', earnings: 'From your earnings' }
export const Entries = ({ list }) => !list.length ? <p className="empty">Nothing yet.</p> : <ul className="rows">{list.map(e => <li key={e.id}><div className="row"><div><b>{KIND[e.kind]}</b><span>{e.note}</span><small>{when(e.created_at)}</small></div><div className="end"><b className={e.amount > 0 ? 'in' : ''}>{e.amount > 0 ? '+ ' : '− '}{cedis(Math.abs(e.amount))}</b><small>Left: {cedis(e.balance_after)}</small></div></div></li>)}</ul>

export function Bulk({ me, shop, refresh, go }) {
  const [net, setNet] = useState('MTN'), [text, setText] = useState(''), [error, setError] = useState(''), [done, setDone] = useState(''), [key, setKey] = useState(newKey), [warn, setWarn] = useState(null)
  const bundles = shop.products.filter(p => p.kind === 'data' && p.network === net)
  const lines = text.split('\n').map(t => t.trim()).filter(Boolean).map(t => { const m = t.match(/^([+\d][\d\s-]*?)[\s,;]+(\d+(?:\.\d+)?)\s*(?:gb)?$/i), p = m && bundles.find(b => b.name === `${net} ${Number(m[2])}GB`); return { t, phone: m && tidy(m[1]), p, bad: !m ? 'Write the number, a space, then the GB' : !phoneOk(m[1]) ? 'Check the phone number' : !p ? `No ${net} ${m[2]}GB bundle` : '' } })
  const bad = lines.filter(l => l.bad).length, total = lines.reduce((a, l) => a + (l.bad ? 0 : l.p.price), 0), short = total > me.balance, fee = short ? Math.ceil(total * shop.settings.fee_percent / 100) : 0
  const edit = v => { setText(v); setKey(newKey()); setWarn(null); setDone(''); setError('') }
  async function send() {
    setError(''); if (lines.length > 100) return setError('Send at most 100 at a time.')
    const items = lines.map(l => ({ product_id: l.p.id, phone: l.phone }))
    try { if (short) return goPay(await call('POST', 'momo-buy', { items, sure: !!warn })); const r = await call('POST', 'buy', { key, sure: !!warn, items }); edit(''); setDone(`${r.refs.length} orders received.`); refresh() }
    catch (e) { if (e.code === 'NUMBER_WARNING') setWarn(e.numbers); else setError(e.message) }
  }
  return <><h1>Buy for many numbers</h1><div className="two"><section><div className="nets" role="radiogroup" aria-label="Network">{NETS.map(x => <button key={x} role="radio" aria-checked={x === net} className={'net ' + x} onClick={() => { setNet(x); setKey(newKey()); setWarn(null) }}>{x}</button>)}</div>
    <Field label="One number and its GB on each line" hint={'Sizes on sale: ' + (bundles.map(b => b.name.split(' ')[1]).join(', ') || 'none')}><textarea rows="10" value={text} onChange={e => edit(e.target.value)} placeholder={'0244123456 5\n0551234567 10'} /></Field></section>
    <section className="box"><h2>{lines.length} {lines.length === 1 ? 'number' : 'numbers'}</h2>{bad > 0 && <ul className="wrong">{lines.map((l, i) => l.bad && <li key={i}><b>{l.t}</b> {l.bad}</li>)}</ul>}
      <dl className="sum"><div><dt>Total</dt><dd>{cedis(total)}</dd></div>{fee > 0 && <div><dt>Payment charge</dt><dd>{cedis(fee)}</dd></div>}<div><dt>Your wallet</dt><dd>{cedis(me.balance)}</dd></div></dl>
      {short && <p className="note">Your wallet does not have enough for this. You can pay for all of it with mobile money now.</p>}{warn && <p className="note">The network may refuse {warn.join(', ')}. Take them out, or press Buy anyway. Refused orders are refunded.</p>}<Bad>{error}</Bad><Good>{done}</Good>
      <Go disabled={!lines.length || bad > 0} onClick={send}>{warn ? 'Buy anyway · ' + cedis(total + fee) : short ? `Pay ${cedis(total + fee)} with mobile money` : 'Buy all' + (total ? ' · ' + cedis(total) : '')}</Go>{short && <button className="small wide" onClick={() => go('wallet')}>Add money to your wallet instead</button>}
      {done && <button className="small wide" onClick={() => go('orders')}>See my orders</button>}</section></div></>
}

export function Track() {
  const [ref, setRef] = useState(''), [phone, setPhone] = useState(''), [o, setO] = useState(null), [error, setError] = useState('')
  async function find() { setError(''); setO(null); try { setO(await call('GET', `track?ref=${encodeURIComponent(ref.trim())}&phone=${encodeURIComponent(phone)}`)) } catch (e) { setError(e.message) } }
  return <div className="narrow"><h1>Track an order</h1><Field label="Order reference" hint="It starts with BD."><input value={ref} autoCapitalize="characters" onChange={e => setRef(e.target.value)} /></Field><Field label="Phone number on the order"><input inputMode="tel" value={phone} onChange={e => setPhone(e.target.value)} /></Field><Bad>{error}</Bad><Go onClick={find}>Find my order</Go>
    {o && <ul className="rows"><li><OrderRow o={o} /><Cards codes={o.codes} /></li></ul>}</div>
}

export function Paid({ payRef, me, refresh, go, drop }) {
  const [v, setV] = useState(null), [error, setError] = useState(''), [tries, setTries] = useState(0)
  const joined = v?.joining, open = joined === 'open' && v.status === 'paid'
  const over = v && v.status !== 'waiting' && (!v.order || !['queued', 'processing'].includes(v.order.status))
  useEffect(() => { let on = true; call('POST', 'payment', { ref: payRef }).then(x => { if (on) { setV(x); setError(''); if (x.status === 'paid') refresh() } }, e => on && setError(e.message)); return () => { on = false } }, [tries, !!me]) // eslint-disable-line
  useEffect(() => { if (over || tries > 20) return; const t = setTimeout(() => setTries(n => n + 1), tries < 5 ? 4000 : 15000); return () => clearTimeout(t) }, [tries, over])
  return <div className="narrow"><h1>{!v || v.status === 'waiting' ? 'Checking your payment' : v.status === 'paid' ? 'Payment received' : 'There is a problem with this payment'}</h1>
    {(!v || v.status === 'waiting') && <p>If you approved it on your phone, this takes a few seconds. You can also leave this page: your {v?.order ? 'order goes out' : joined ? 'request goes in' : 'money is added'} as soon as the payment arrives.</p>}
    {v?.status === 'mismatch' && <p>The amount paid does not match. Contact support with the reference {v.ref}.</p>}
    {v?.status === 'paid' && !v.order && !joined && <p>{cedis(v.amount)} is in your wallet.</p>}
    {v?.status === 'paid' && joined && <p>{{ open: `Welcome. You are now ${me?.role === 'subagent' ? 'a subagent' : 'an agent'}, and your store is ready to set up.`, paid: 'Your request is with BINGIDATA. Your store opens as soon as it is approved.', refund_due: 'This fee was not needed, so the money will be sent back to you.' }[joined]}</p>}
    {v?.status === 'refunded' && <p>This payment was sent back to you.</p>}
    {v?.order && v.status !== 'waiting' && <><ul className="rows"><li><OrderRow o={v.order} /><Cards codes={v.order.codes} /></li></ul><p>Keep this reference to track your order: <b>{v.order.ref}</b> <Copy text={v.order.ref} /></p>{v.count > 1 && <p>This is the first of the {v.count} orders you paid for. The rest are on the Orders page.</p>}{me && <button className="small wide" onClick={() => go('orders')}>See my orders</button>}</>}
    <Bad>{error}</Bad><button className="main" onClick={() => { if (open) { drop?.(); return go('store') } go(v?.order || joined || !me ? 'buy' : 'wallet') }}>{open ? 'Set up my store' : joined ? 'Go to BINGIDATA' : v?.order || !me ? 'Buy again' : 'Go to my wallet'}</button></div>
}

// People who sign in by phone have no email yet. Paystack needs one for the receipt.
export function Finish({ me, refresh }) {
  const [name, setName] = useState(me.full_name), [email, setEmail] = useState(''), [error, setError] = useState('')
  const save = async () => { setError(''); if (name.trim().length < 3) return setError('Enter your full name.'); if (!email.trim()) return setError('Enter a valid email address.'); try { await call('POST', 'me', { full_name: name, phone: me.phone, email }); await refresh() } catch (e) { setError(e.message) } }
  return <div className="narrow"><h1>Finish your account</h1><p>You only do this once.</p><Field label="Full name"><input autoComplete="name" value={name} onChange={e => setName(e.target.value)} /></Field><Field label="Email" hint="For your payment receipts. You still sign in with your phone number."><input type="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} /></Field><Bad>{error}</Bad><Go onClick={save}>Continue</Go><Go className="small wide" onClick={() => auth.signOut()}>Sign out</Go></div>
}

function Friends({ go }) {
  const l = useLoad(() => call('GET', 'my/referrals')), d = l.data
  if (!d || !d.bonus && !d.joined) return null
  const link = `${location.origin.startsWith('http') ? location.origin : 'https://bingidata.example'}/?ref=${d.code}`
  return <section className="box friends"><h2>Invite friends</h2>{d.bonus > 0 ? <><p>Earn {cedis(d.bonus)} for each friend who opens an account with your link and {d.need > 0 ? `buys ${cedis(d.need)} worth in all` : 'buys something'}.</p><div className="link-box"><code>{link}</code><Copy text={link} /></div><a className="button" href={`https://wa.me/?text=${encodeURIComponent('Buy cheap data bundles on BINGIDATA: ' + link)}`} target="_blank" rel="noreferrer">Share on WhatsApp</a></> : <p>No bonus is offered for new friends at the moment.</p>}
    <dl className="sum"><div><dt>Friends who joined</dt><dd>{d.joined}</dd></div><div><dt>Bonuses earned</dt><dd>{d.paid}, {cedis(d.earned)}</dd></div></dl>{d.paid > 0 && <button className="small wide" onClick={() => go('earnings')}>Take out my bonuses</button>}</section>
}

export function Account({ me, shop, refresh, go }) {
  const [name, setName] = useState(me.full_name), [phone, setPhone] = useState(me.phone), [msg, setMsg] = useState(''), [error, setError] = useState(''), wa = shop.settings.whatsapp.replace(/\D/g, '').replace(/^0/, '233')
  const join = shop.settings.agent_fee || 0, charge = Math.ceil(join * shop.settings.fee_percent / 100), [joinError, setJoinError] = useState('')
  return <><h1>My account</h1><div className="two"><section className="box"><h2>{me.email}</h2><Field label="Full name"><input value={name} onChange={e => setName(e.target.value)} /></Field><Field label="Phone number"><input inputMode="tel" value={phone} onChange={e => setPhone(e.target.value)} /></Field><Bad>{error}</Bad><Good>{msg}</Good>
    <Go onClick={async () => { setMsg(''); setError(''); try { await call('POST', 'me', { full_name: name, phone }); await refresh(); setMsg('Saved.') } catch (e) { setError(e.message) } }}>Save</Go></section>
    <section className="box"><h2>{me.role === 'customer' ? 'Become an agent' : me.role === 'subagent' ? 'You are a subagent' : 'You buy at agent prices'}</h2><p>{me.role === 'customer' ? 'Agents pay lower prices, open their own store with their own prices, and can have subagents.' : 'You can also connect your own website or app.'}</p>
      {me.role === 'customer' ? me.joining ? <p className="note">Your joining fee is paid. Your store opens as soon as BINGIDATA approves your request.</p> : join > 0 ? <><dl className="sum"><div><dt>Joining fee, paid once</dt><dd>{cedis(join)}</dd></div>{charge > 0 && <div><dt>Payment charge</dt><dd>{cedis(charge)}</dd></div>}</dl>{shop.settings.agent_approval && <p>BINGIDATA looks at your request after you pay. If it is refused, your money is sent back.</p>}<Bad>{joinError}</Bad><Go onClick={async () => { setJoinError(''); try { goPay(await call('POST', 'join', {})) } catch (e) { setJoinError(e.message) } }}>Pay {cedis(join + charge)} and become an agent</Go></> : wa ? <a className="button" href={`https://wa.me/${wa}?text=${encodeURIComponent('Hello BINGIDATA, I would like to become an agent. My account is ' + me.email)}`} target="_blank" rel="noreferrer">Ask on WhatsApp</a> : <p>Contact BINGIDATA support to ask.</p> : <button className="main" onClick={() => go('api')}>API keys and guide</button>}
      {me.role === 'customer' && me.earnings !== 0 && <button className="small wide" onClick={() => go('earnings')}>My earnings: {cedis(me.earnings)}</button>}
      <Go className="small wide" onClick={() => auth.signOut()}>Sign out</Go></section><Friends go={go} /></div></>
}

export function Api() {
  const l = useLoad(() => call('GET', 'keys')), [name, setName] = useState(''), [made, setMade] = useState(''), [error, setError] = useState(''), base = location.origin.startsWith('http') ? location.origin + '/api/v1' : '/api/v1'
  const act = async f => { setError(''); try { await f(); await l.load() } catch (e) { setError(e.message) } }
  const buy = `curl -X POST ${base}/purchase \\\n  -H "X-API-Key: YOUR_KEY" \\\n  -H "X-Idempotency-Key: a-new-code-each-time" \\\n  -H "Content-Type: application/json" \\\n  -d '{"productId": 12, "phoneNumber": "0244123456"}'`
  return <><h1>Sell from your own website</h1><div className="two"><section className="box"><h2>Your API keys</h2><p>A key can spend the money in your wallet. Keep it on your server and never put it in a web page.</p>
    {made && <div className="note"><p>Copy this key now. It is not shown again.</p><code>{made}</code><Copy text={made} /></div>}
    {l.data?.map(k => <div className="key" key={k.id}><div><b>{k.name}</b><small>{k.hint} · {k.last_used ? 'used ' + when(k.last_used) : 'not used yet'}</small></div><Go className="small" onClick={() => act(() => call('POST', 'keys/stop', { id: k.id }))}>Stop</Go></div>)}
    <Field label="Name for a new key"><input value={name} onChange={e => setName(e.target.value)} placeholder="My shop" /></Field><Bad>{error || l.error}</Bad><Go onClick={() => act(async () => { setMade((await call('POST', 'keys', { name })).key); setName('') })}>Make a key</Go></section>
    <section className="guide"><h2>How to use it</h2><p>Send your key in the <code>X-API-Key</code> header. The address starts with <code>{base}</code></p>
      <dl><dt>GET /balance</dt><dd>The money in your wallet.</dd><dt>GET /products</dt><dd>Everything on sale, with its id and your price.</dd><dt>POST /purchase</dt><dd>Buys one product. Result checkers also take <code>quantity</code>, 1 to 20.</dd><dt>GET /orders/REFERENCE</dt><dd>The status: processing, completed or refunded. Result checker cards are in <code>cards</code>.</dd></dl>
      <pre>{buy}</pre><Copy text={buy} /><p>Use a new <code>X-Idempotency-Key</code> for each purchase. If the connection drops, send the same key again: you are not charged twice.</p></section></div></>
}

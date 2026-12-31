import { useEffect, useState } from 'react'
import { call } from '@api'
import { cedis, toPesewas, when, Field, Bad, Good, Go, Status, Cards, Sheet, Tabs, Loading, useLoad, NETS } from '../ui.jsx'
import { Entries } from './Mine.jsx'
import { Pay } from './Store.jsx'
const day = back => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate() - back) }
const SPANS = { today: ['Today', () => day(0)], week: ['Last 7 days', () => day(6)], month: ['This month', () => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1) }] }
const KIND = { data: 'data', checker: 'result checkers', mashup: 'mashup' }

export function Sales({ go }) {
  const [span, setSpan] = useState('today'), l = useLoad(() => call('GET', `admin/home?from=${SPANS[span][1]().toISOString()}&to=${new Date(Date.now() + 6e4).toISOString()}`), [span]), d = l.data
  if (!d) return <Loading error={l.error} retry={l.load} />
  const sum = k => d.sales.reduce((a, s) => a + s[k], 0), top = Math.max(1, ...d.sales.map(s => s.sales)), low = d.supplier.balance != null && d.supplier.balance * 100 < 5000
  const todo = [[d.by_hand, 'mashup to deliver by hand', 'mashup orders to deliver by hand', 'orders-all'], [d.unsure, 'order needs a look', 'orders need a look', 'orders-all'], [d.refund_due + d.mismatch + (d.joining_back || 0), 'payment to refund', 'payments to refund', 'payments'], [d.joining_wait, 'person paid to become an agent', 'people paid to become agents', 'customers'], [d.payouts, 'payout to an agent', 'payouts to agents', 'payments'], [d.losing, 'product costs more than its price', 'products cost more than their price', 'products']].filter(x => x[0])
  return <><h1>Sales</h1><Tabs label="Period" list={Object.entries(SPANS).map(([k, v]) => [k, v[0]])} on={span} pick={setSpan} />
    <section className="figures"><div><b>{cedis(sum('sales'))}</b><span>sold in {sum('orders')} {sum('orders') === 1 ? 'order' : 'orders'}</span></div><div className="gold"><b>{cedis(sum('profit'))}</b><span>profit before Paystack’s charges</span></div></section>
    <div className="two"><section><h2>What sold</h2>{!d.sales.length ? <p className="empty">Nothing sold in this period.</p> : <ul className="bars">{d.sales.map(s => <li key={s.kind + s.network}><div><b>{s.network} {KIND[s.kind]}</b><span>{cedis(s.sales)}</span></div><i className={s.kind === 'checker' ? 'exam' : s.network} style={{ width: Math.max(2, s.sales / top * 100) + '%' }} /><small>{s.orders} {s.orders === 1 ? 'order' : 'orders'}, {cedis(s.profit)} profit</small></li>)}</ul>}</section>
      <section className="box"><h2>To do</h2>{todo.length ? <ul className="todo">{todo.map(t => <li key={t[2]}><button onClick={() => go(t[3])}><b>{t[0]}</b> {t[0] === 1 ? t[1] : t[2]}</button></li>)}</ul> : <p>Nothing is waiting for you.</p>}
        <h2>DataMart wallet</h2><p className={low ? 'bad' : 'big'}>{d.supplier.balance == null ? 'Not read yet' : cedis(d.supplier.balance * 100)}{low ? '. Top it up on DataMart soon.' : ''}</p>{d.supplier.note && <p className="note">{d.supplier.note}</p>}{d.waiting > 0 && <p>{d.waiting} orders are waiting to go out.</p>}{d.supplier.checked && <small>Read {when(d.supplier.checked)}</small>}
        <h2>Customers</h2><p>{d.customers} {d.customers === 1 ? 'account' : 'accounts'}, holding {cedis(d.held)} in all. That money is owed to them.</p><h2>Agents</h2><p>{d.agents} {d.agents === 1 ? 'agent' : 'agents'} and {d.subagents} {d.subagents === 1 ? 'subagent' : 'subagents'}. They earned {cedis(d.agent_profit)} from the orders in this period, already taken off your profit. You still owe them {cedis(d.earnings)} in earnings.</p>{d.joining_fees > 0 && <p>Joining fees paid in this period: {cedis(d.joining_fees)}. They are not counted in the sales above.</p>}</section></div></>
}

const FILTERS = [['attention', 'Needs you'], ['all', 'All'], ['queued', 'Queued'], ['processing', 'On its way'], ['completed', 'Delivered'], ['refunded', 'Refunded']]
export function AllOrders() {
  const [f, setF] = useState('attention'), [q, setQ] = useState(''), [o, setO] = useState(null), [why, setWhy] = useState(''), [error, setError] = useState(''), [end, setEnd] = useState(false)
  const path = b => `admin/orders?filter=${f}&q=${encodeURIComponent(q.trim())}${b ? '&before=' + b : ''}`, l = useLoad(() => call('GET', path()), [f, q])
  const act = async (p, b) => { setError(''); try { await call('POST', p, { id: o.id, ...b }); setO(null); l.load() } catch (e) { setError(e.message) } }
  const hand = o && (o.by_hand && o.status === 'queued' || ['check', 'processing'].includes(o.status))
  return <><h1>Orders</h1><Tabs label="Show" list={FILTERS} on={f} pick={k => { setF(k); setEnd(false) }} /><Field label="Find by phone, reference or email"><input type="search" value={q} onChange={e => { setQ(e.target.value); setEnd(false) }} /></Field>
    {!l.data ? <Loading error={l.error} retry={l.load} /> : !l.data.length ? <p className="empty">{f === 'attention' ? 'Nothing needs you right now.' : 'No orders here.'}</p> :
      <ul className="rows">{l.data.map(x => <li key={x.id}><button className="row" onClick={() => { setO(x); setWhy(''); setError('') }}><i className={'dot ' + (x.kind === 'checker' ? 'exam' : x.network)} /><div><b>{x.name}{x.qty > 1 ? ` × ${x.qty}` : ''}</b><span>{x.phone}, {x.store ? 'from ' + x.store : x.buyer}</span><small>{when(x.created_at)} · {x.ref}</small></div><div className="end"><b>{cedis(x.amount)}</b><Status s={x.status} /></div></button></li>)}</ul>}
    {l.data?.length >= 40 && !end && <Go className="small wide" onClick={async () => { const m = await call('GET', path(l.data.at(-1).id)); setEnd(m.length < 40); l.set([...l.data, ...m]) }}>Show older orders</Go>}
    {o && <Sheet title={o.name + (o.qty > 1 ? ` × ${o.qty}` : '')} close={() => setO(null)}><p><Status s={o.status} /></p><dl className="sum"><div><dt>Phone</dt><dd>{o.phone}</dd></div><div><dt>Buyer</dt><dd>{o.buyer}<br /><small>{o.email}</small></dd></div><div><dt>Price</dt><dd>{cedis(o.amount)}</dd></div><div><dt>Cost to you</dt><dd>{cedis(o.cost)}</dd></div>{o.store && <div><dt>Store</dt><dd>{o.store}</dd></div>}{o.agent_profit > 0 && <div><dt>Agents’ profit</dt><dd>{cedis(o.agent_profit)}</dd></div>}<div><dt>Reference</dt><dd>{o.ref}</dd></div>{o.supplier_ref && <div><dt>DataMart reference</dt><dd>{o.supplier_ref}</dd></div>}</dl>
      <Cards codes={o.codes} />{o.message && <p className="note">{o.message}</p>}
      {o.status === 'check' && <p>DataMart did not answer clearly. Look for this phone number on the DataMart website first. If it was bought there, mark it delivered. If not, refund it.</p>}
      {o.by_hand && o.status === 'queued' && <p>Buy this on the DataMart website for {o.phone}, then mark it delivered.</p>}
      {o.status === 'refund_due' && <p>This guest paid with Paystack. Send the money back on the Money out page.</p>}
      <Bad>{error}</Bad>{hand && <Go onClick={() => act('admin/orders/done')}>Mark as delivered</Go>}
      {!['refunded', 'refund_due', 'sending'].includes(o.status) && <><Field label="Reason for a refund"><input value={why} onChange={e => setWhy(e.target.value)} /></Field><Go className="danger" disabled={!why.trim()} onClick={() => act('admin/orders/refund', { why })}>Refund {cedis(o.amount)}</Go></>}</Sheet>}</>
}

const mine = p => p.kind === 'mashup' && !p.supplier_data?.auto // a mashup typed in here and delivered by hand
const amt = p => (p / 100).toFixed(2)
export function Products({ refresh }) {
  const l = useLoad(() => call('GET', 'admin/products')), [kind, setKind] = useState('data'), [net, setNet] = useState('MTN'), [e, setE] = useState(null), [m, setM] = useState(['15', '8']), [msg, setMsg] = useState(''), [error, setError] = useState('')
  const act = async f => { setMsg(''); setError(''); try { const t = await f(); await l.load(); refresh(); setE(null); if (typeof t === 'string') setMsg(t) } catch (x) { setError(x.message) } }
  // DataMart may send one list and not the other, so show what came in and say what is missing.
  const read = () => act(async () => { const r = await call('POST', 'admin/products/fetch'); if (r.note) setError(r.note); return r.count ? `${r.count} products read from DataMart.${r.left?.length ? ` Left out because DataMart’s price is wrong: ${r.left.join(', ')}.` : ''}` : '' })
  if (!l.data) return <Loading error={l.error} retry={l.load} />
  const list = l.data.filter(p => p.kind === kind && (kind === 'checker' || p.network === net)), save = p => call('POST', 'admin/products', p)
  const set = k => x => setE({ ...e, [k]: x.target.value })
  return <><h1>Products and prices</h1><Tabs label="Kind" list={[['data', 'Data bundles'], ['checker', 'Result checkers'], ['mashup', 'Mashup']]} on={kind} pick={k => { setKind(k); setMsg('') }} />
    {kind !== 'checker' && <div className="nets" role="radiogroup" aria-label="Network">{NETS.map(x => <button key={x} role="radio" aria-checked={x === net} className={'net ' + x} onClick={() => setNet(x)}>{x}</button>)}</div>}
    <Good>{msg}</Good>{!e && <Bad>{error}</Bad>}
    <div className="two wideleft"><section>{!list.length ? <div className="empty"><p>{kind === 'mashup' && net !== 'MTN' ? `DataMart has no ${net} mashup. You can add your own.` : 'Nothing here yet. Bring in the list from DataMart.'}</p>{(kind !== 'mashup' || net === 'MTN') && <Go onClick={read}>Bring in the list</Go>}</div> :
      <table className="prices"><thead><tr><th>Product</th><th>Cost</th><th>Price</th><th>Agents</th><th>On sale</th></tr></thead><tbody>{list.map(p => <tr key={p.id} className={p.active ? '' : 'off'}><td><button className="link" onClick={() => { setE({ ...p, cost: amt(p.cost), price: amt(p.price), agent_price: amt(p.agent_price) }); setError('') }}>{p.name}</button>{p.kind === 'mashup' && <small>{p.detail}</small>}{mine(p) && <small>You deliver this one by hand</small>}{!p.in_stock && <small>Out of stock at DataMart</small>}{p.active && (p.price < p.cost || p.agent_price < p.cost) && <small className="warn">Below cost, so hidden</small>}</td><td>{amt(p.cost)}</td><td><b>{amt(p.price)}</b></td><td>{amt(p.agent_price)}</td><td><input type="checkbox" className="switch" aria-label={p.name + ' on sale'} checked={p.active} onChange={() => act(() => save({ ...p, active: !p.active }))} /></td></tr>)}</tbody></table>}</section>
      <section className="box">{(kind !== 'mashup' || net === 'MTN') && <><h2>Price them all at once</h2><p>Adds a percentage to DataMart’s cost and rounds up to the next 10 pesewas.</p><div className="pair"><Field label="Customers, %"><input inputMode="decimal" value={m[0]} onChange={x => setM([x.target.value, m[1]])} /></Field><Field label="Agents, %"><input inputMode="decimal" value={m[1]} onChange={x => setM([m[0], x.target.value])} /></Field></div>
          <Go onClick={() => act(async () => { const r = await call('POST', 'admin/products/price-all', { kind, network: kind === 'checker' ? '' : net, percent: m[0], agent_percent: m[1], on: true }); return `${r.count} products priced and put on sale.` })}>Price and put on sale</Go>
          <h2>DataMart’s list</h2><p>Costs and stock are read again every hour. New products come in switched off.</p><Go className="small wide" onClick={read}>Read the list now</Go></>}{kind === 'mashup' && <><h2>Add your own mashup</h2><p>For a mashup that is not on DataMart’s list. You deliver these yourself. Each order appears under Orders, Needs you.</p><button className="small wide" onClick={() => setE({ kind: 'mashup', network: net, name: '', detail: '', cost: '', price: '', agent_price: '', active: true })}>Add a bundle</button></>}</section></div>
    {e && <Sheet title={e.id ? e.name : `New ${e.network} mashup bundle`} close={() => setE(null)}>{mine(e) && <><Field label="Name"><input value={e.name} onChange={set('name')} placeholder="MTN Mashup GH₵ 10" /></Field><Field label="What is in it"><input value={e.detail} onChange={set('detail')} placeholder="2GB and 100 minutes" /></Field><Field label="Cost to you"><input inputMode="decimal" value={e.cost} onChange={set('cost')} /></Field></>}
      <div className="pair"><Field label="Price for customers"><input inputMode="decimal" value={e.price} onChange={set('price')} /></Field><Field label="Price for agents"><input inputMode="decimal" value={e.agent_price} onChange={set('agent_price')} /></Field></div>{!mine(e) && <p>DataMart’s cost is {cedis(toPesewas(e.cost))}.</p>}<Bad>{error}</Bad>
      <Go disabled={!e.name.trim() || !toPesewas(e.price) || !toPesewas(e.agent_price)} onClick={() => act(() => save({ ...e, cost: toPesewas(e.cost), price: toPesewas(e.price), agent_price: toPesewas(e.agent_price) }))}>Save</Go>{e.id && mine(e) && <Go className="danger" onClick={() => act(() => call('POST', 'admin/products/delete', { id: e.id }))}>Remove this bundle</Go>}</Sheet>}</>
}

export function Customers() {
  const [q, setQ] = useState(''), l = useLoad(() => call('GET', 'admin/customers?q=' + encodeURIComponent(q.trim())), [q]), [c, setC] = useState(null)
  return <><h1>Customers</h1><Joining changed={l.load} /><Field label="Find by name, phone or email"><input type="search" value={q} onChange={e => setQ(e.target.value)} /></Field>
    {!l.data ? <Loading error={l.error} retry={l.load} /> : !l.data.length ? <p className="empty">Nobody matches that.</p> : <ul className="rows">{l.data.map(p => <li key={p.id}><button className="row" onClick={() => setC(p)}><div><b>{p.full_name || p.email}</b><span>{p.phone}</span><small>{p.email}</small></div><div className="end"><b>{cedis(p.balance)}</b><small>{p.blocked ? 'Stopped' : { customer: 'Customer', subagent: 'Subagent', agent: 'Agent', admin: 'Administrator' }[p.role]}, {p.orders} orders</small></div></button></li>)}</ul>}
    {c && <Customer c={c} close={() => setC(null)} changed={l.load} />}</>
}
// People who paid the joining fee. Refusing sends the money back through Paystack.
function Joining({ changed }) {
  const l = useLoad(() => call('GET', 'admin/joinings')), [error, setError] = useState(''), [sure, setSure] = useState(''), wait = l.data?.filter(j => j.status === 'paid') || []
  const act = async f => { setError(''); try { await f() } catch (e) { setError(e.message) } setSure(''); l.load(); changed() }
  if (!wait.length && !error) return null
  return <section className="gapless"><h2>Paid to become agents</h2><Bad>{error}</Bad><ul className="rows">{wait.map(j => <li key={j.ref}><div className="row"><div><b>{j.full_name || j.email}</b><span>{j.phone}</span><small>{j.email}{j.agent && `, invited by ${j.agent}`} · {when(j.paid_at)}</small></div><div className="end"><b>{cedis(j.amount)}</b><Status s="queued" /></div></div>
    {sure === j.ref ? <><p className="note">Refuse this request and send the money back through Paystack?</p><Go className="small danger" onClick={() => act(async () => { await call('POST', 'admin/joinings', { ref: j.ref, yes: false }); try { await call('POST', 'admin/payments/refund', { ref: j.ref }) } catch (e) { throw new Error(`Refused, but the money is not back yet: ${e.message} Send it from the Money out page.`) } })}>Yes, refuse and refund</Go> <button className="small" onClick={() => setSure('')}>Not now</button></> : <><Go className="small strong" onClick={() => act(() => call('POST', 'admin/joinings', { ref: j.ref, yes: true }))}>Approve</Go> <button className="small" onClick={() => setSure(j.ref)}>Refuse</button></>}</li>)}</ul></section>
}
function Customer({ c, close, changed }) {
  const w = useLoad(() => call('GET', 'admin/wallet?id=' + c.id)), [p, setP] = useState(c), [a, setA] = useState(''), [note, setNote] = useState(''), [error, setError] = useState(''), [msg, setMsg] = useState('')
  const put = async x => { setError(''); setMsg(''); try { const n = { ...p, ...x }; await call('POST', 'admin/customers', { id: c.id, role: n.role, blocked: n.blocked }); setP(n); changed(); setMsg('Saved.') } catch (e) { setError(e.message) } }
  const move = async sign => { setError(''); setMsg(''); const n = Math.abs(toPesewas(a)); if (!n) return setError('Enter an amount.'); try { const r = await call('POST', 'admin/wallet', { id: c.id, amount: sign * n, note }); setP({ ...p, balance: r.balance }); setA(''); setNote(''); w.load(); changed(); setMsg('Done.') } catch (e) { setError(e.message) } }
  return <Sheet title={c.full_name || c.email} close={close}><p>{c.email}<br />{c.phone}</p><p className="big">{cedis(p.balance)}</p>{(p.store || p.agent || p.earnings !== 0) && <dl className="sum">{p.store && <div><dt>Store</dt><dd><a href={'/s/' + p.slug} target="_blank" rel="noreferrer">{p.store}</a></dd></div>}{p.agent && <div><dt>Subagent of</dt><dd>{p.agent}</dd></div>}{p.role === 'agent' && <div><dt>Subagents</dt><dd>{p.team}</dd></div>}<div><dt>Earnings</dt><dd>{cedis(p.earnings)}</dd></div></dl>}
    {p.role !== 'admin' && <div className="pair"><Field label="Kind of account"><select value={p.role} onChange={e => put({ role: e.target.value })}><option value="customer">Customer</option>{c.role === 'subagent' && <option value="subagent">Subagent</option>}<option value="agent">Agent</option></select></Field><Field label="Buying"><select value={p.blocked ? 'no' : 'yes'} onChange={e => put({ blocked: e.target.value === 'no' })}><option value="yes">Allowed</option><option value="no">Stopped</option></select></Field></div>}
    <h2>Correct the wallet</h2><p>Only to put a mistake right. Customers add money themselves through Paystack.</p><div className="pair"><Field label="Amount in cedis"><input inputMode="decimal" value={a} onChange={e => setA(e.target.value)} /></Field><Field label="Reason"><input value={note} onChange={e => setNote(e.target.value)} placeholder="What went wrong" /></Field></div><Bad>{error}</Bad><Good>{msg}</Good>
    <div className="pair"><Go onClick={() => move(1)}>Add money</Go><Go className="danger" onClick={() => move(-1)}>Take money out</Go></div><h2>Wallet history</h2>{w.data ? <Entries list={w.data} /> : <Loading error={w.error} retry={w.load} />}</Sheet>
}

export function Refunds() {
  return <><h1>Money out</h1><Payouts /><GuestRefunds /></>
}
function Payouts() {
  const l = useLoad(() => call('GET', 'admin/payouts')), b = useLoad(() => call('GET', 'admin/paystack')), [no, setNo] = useState(null), [sure, setSure] = useState(null), [t, setT] = useState(''), [error, setError] = useState('')
  const act = async (path, body) => { setError(''); try { const r = await call('POST', path, body); setNo(null); setSure(null); setT(''); Array.isArray(r) ? l.set(r) : l.load(); b.load() } catch (e) { setError(e.message); l.load() } }
  const open = l.data?.filter(p => ['asked', 'sending'].includes(p.status)) || [], old = l.data?.filter(p => ['paid', 'refused'].includes(p.status)) || []
  useEffect(() => { if (!open.some(p => p.status === 'sending')) return; const i = setInterval(() => !document.hidden && l.load(), 15000); return () => clearInterval(i) }, [l.data]) // eslint-disable-line
  const Row = p => <div className="row"><div><b>{p.account_name}</b><span>{p.phone}{p.network ? ', ' + p.network : ''}</span><small>{p.full_name}, {p.email} · {when(p.created_at)}</small></div><div className="end"><b>{cedis(p.amount - p.fee)}</b>{p.fee > 0 && <small>after {cedis(p.fee)} charge</small>}<Pay s={p.status} /></div></div>
  if (!l.data) return <Loading error={l.error} retry={l.load} />
  const need = open.filter(p => p.status === 'asked').reduce((a, p) => a + p.amount, 0), have = b.data?.balance
  return <><h2>Payouts to agents</h2><p>Paystack sends the money from your Paystack balance{have != null && <>, which has <b>{cedis(have)}</b></>}.</p>{have != null && need > have && <p className="note">The waiting payouts need {cedis(need)}. Top up your Paystack balance first.</p>}<Bad>{error}</Bad>
    {!open.length ? <p className="empty">Nobody is waiting for a payout.</p> : <ul className="rows">{open.map(p => <li key={p.id}>{Row(p)}{p.note && <p className="note">{p.note}</p>}
      {p.needs_code ? <><Field label="Code that Paystack sent you"><input inputMode="numeric" autoComplete="one-time-code" value={t} onChange={e => setT(e.target.value)} /></Field><Go className="small" onClick={() => act('admin/payouts/code', { id: p.id, code: t })}>Confirm the payout</Go></> :
        p.status === 'sending' ? <p className="quiet">Paystack is working on it. This page shows the result by itself.</p> :
          no === p.id ? <><Field label="Why it was not paid"><input value={t} onChange={e => setT(e.target.value)} /></Field><Go className="small" onClick={() => act('admin/payouts/refuse', { id: p.id, note: t })}>Return it to their earnings</Go></> :
            sure === p.id ? <><p className="note">Send {cedis(p.amount - p.fee)} to {p.account_name} on {p.phone} ({p.network})? Money sent cannot be called back.</p><Go className="small strong" onClick={() => act('admin/payouts/send', { id: p.id })}>Yes, send it</Go> <button className="small" onClick={() => setSure(null)}>Not now</button></> :
              <>{p.network && <button className="small strong" onClick={() => { setSure(p.id); setNo(null) }}>Send with Paystack</button>} <button className="small" onClick={() => { setNo(p.id); setSure(null); setT('') }}>Do not pay</button></>}</li>)}</ul>}
    {old.length > 0 && <details><summary>Earlier payouts</summary><ul className="rows">{old.map(p => <li key={p.id}>{Row(p)}{p.note && <small>{p.note}</small>}</li>)}</ul></details>}</>
}
function GuestRefunds() {
  const l = useLoad(() => call('GET', 'admin/payments')), [error, setError] = useState('')
  return <><h2 className="gap">Refunds through Paystack</h2><p>For people who bought without an account, paid the wrong amount, or paid a joining fee that was refused.</p><Bad>{error}</Bad>{!l.data ? <Loading error={l.error} retry={l.load} /> : !l.data.length ? <p className="empty">No refunds are waiting.</p> :
    <ul className="rows">{l.data.map(y => <li key={y.ref}><div className="row"><div><b>{y.status === 'mismatch' ? 'Paid the wrong amount' : y.joining === 'refund_due' ? 'Joining fee to give back' : 'Order could not be delivered'}</b><span>{y.email}</span><small>{when(y.created_at)} · {y.ref}</small></div><div className="end"><b>{cedis(y.paid_amount)}</b></div></div><Go className="small" onClick={async () => { setError(''); try { await call('POST', 'admin/payments/refund', { ref: y.ref }); l.load() } catch (e) { setError(e.message) } }}>Send the money back</Go></li>)}</ul>}</>
}

export function Settings({ refresh }) {
  const l = useLoad(() => call('GET', 'admin/settings')); return l.data ? <Form first={l.data} refresh={refresh} /> : <Loading error={l.error} retry={l.load} />
}
function Form({ first, refresh }) {
  const [s, set] = useState({ ...first, min: amt(first.min_topup), out: amt(first.min_payout), pfee: amt(first.payout_fee), afee: amt(first.agent_fee || 0), sfee: amt(first.subagent_fee || 0), fee: String(first.fee_percent) }), [msg, setMsg] = useState(''), [error, setError] = useState('')
  const t = (k, label, hint, x) => <Field label={label} hint={hint}><input {...x} value={s[k]} onChange={e => set({ ...s, [k]: e.target.value })} /></Field>, c = (k, label) => <label className="tick"><input type="checkbox" className="switch" checked={s[k]} onChange={e => set({ ...s, [k]: e.target.checked })} />{label}</label>
  return <div className="narrow"><h1>Settings</h1>{c('shop_open', 'The shop is open for buying')}{c('guest_buying', 'People can buy without an account')}{c('supplier_sms', 'DataMart also texts result checker cards to the buyer')}
    {t('notice', 'Notice at the top of every page', 'Leave it empty for no notice.')}{t('support_phone', 'Support phone number')}{t('whatsapp', 'WhatsApp number')}
    <div className="pair">{t('min', 'Smallest top-up, in cedis', '', { inputMode: 'decimal' })}{t('fee', 'Payment charge added, %', 'Passes Paystack’s charge to the buyer. 0 means you pay it.', { inputMode: 'decimal' })}</div><div className="pair">{t('out', 'Smallest payout, in cedis', '', { inputMode: 'decimal' })}{t('pfee', 'Charge taken from each payout', 'Paystack charges you GH₵ 1. 0 means you pay it.', { inputMode: 'decimal' })}</div><h2>Becoming an agent</h2><div className="pair">{t('afee', 'Joining fee for agents, in cedis', '0 means they ask you on WhatsApp instead.', { inputMode: 'decimal' })}{t('sfee', 'Joining fee for subagents, in cedis', 'Paid to you, not to the agent. 0 means they join free.', { inputMode: 'decimal' })}</div>{c('agent_approval', 'I approve each new agent after they pay')}<Bad>{error}</Bad><Good>{msg}</Good>
    <Go onClick={async () => { setMsg(''); setError(''); try { await call('POST', 'admin/settings', { ...s, min_topup: toPesewas(s.min), min_payout: toPesewas(s.out), payout_fee: toPesewas(s.pfee), agent_fee: toPesewas(s.afee), subagent_fee: toPesewas(s.sfee), fee_percent: parseFloat(s.fee) || 0 }); refresh(); setMsg('Saved.') } catch (e) { setError(e.message) } }}>Save settings</Go></div>
}

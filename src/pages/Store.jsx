// Pages for agents and subagents: their store, prices, orders, team and earnings. And the store itself, as customers see it.
import { useEffect, useState } from 'react'
import { call, goPay } from '@api'
import { cedis, toPesewas, when, Field, Bad, Good, Go, Status, Copy, Loading, useLoad, Tabs, NETS, tidy, phoneOk, guessNet, Icon } from '../ui.jsx'
import Buy from './Buy.jsx'
import { Track, Paid } from './Mine.jsx'
const amt = p => (p / 100).toFixed(2), wa = n => String(n || '').replace(/\D/g, '').replace(/^0/, '233')
const share = t => 'https://wa.me/?text=' + encodeURIComponent(t)

export function MyStore({ me, go, refresh }) {
  const l = useLoad(() => call('GET', 'my/store')), [tab, setTab] = useState('store'), agent = me.role === 'agent'
  if (!l.data) return <Loading error={l.error} retry={l.load} />
  const { store, today, on_the_way } = l.data
  if (!store) return <div className="narrow"><h1>Open your own store</h1><p>Your store has its own link and your own prices. Customers pay online, BINGIDATA delivers, and the difference between your price and what you pay is yours.</p><Setup done={() => l.load()} /></div>
  return <><h1>{store.name}</h1><Tabs label="My store" list={[['store', 'Store'], ['prices', 'Prices'], ['sold', 'Orders'], ...(agent ? [['team', 'Subagents']] : []), ['earnings', 'Earnings']]} on={tab} pick={setTab} />
    {tab === 'store' && <><section className="figures"><div><b>{cedis(me.earnings)}</b><span>earnings you can take out</span></div><div className="gold"><b>{cedis(today.profit)}</b><span>profit from {today.orders} store {today.orders === 1 ? 'order' : 'orders'} today</span></div></section>
      {on_the_way > 0 && <p className="quiet">{cedis(on_the_way)} more is added when the orders on their way are delivered.</p>}
      <div className="two"><section><h2>Your store link</h2>{!store.open && <p className="note">Your store is closed, so the link does not work now.</p>}<Link url={location.origin + '/s/' + store.slug} text={`Buy cheap data bundles from ${store.name}: `} />{!agent && me.agent && <p>You are a subagent of <b>{me.agent.name}</b>, who sets the prices you pay. {me.agent.whatsapp && <a href={'https://wa.me/' + wa(me.agent.whatsapp)} target="_blank" rel="noreferrer">Message them on WhatsApp</a>}</p>}</section>
        <section className="box"><h2>Store details</h2><Setup first={store} done={() => l.load()} /></section></div></>}
    {tab === 'prices' && <Prices agent={agent} />}{tab === 'sold' && <Sold />}{tab === 'team' && <Team store={store} reload={l.load} />}{tab === 'earnings' && <Earnings me={me} refresh={refresh} go={go} />}</>
}
const Link = ({ url, text }) => <div className="link-box"><code>{url}</code><div><Copy text={url} label="Copy link" /><a className="small" href={share(text + url)} target="_blank" rel="noreferrer">Share on WhatsApp</a></div></div>
const slugOf = t => t.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30).replace(/-$/, '')

function Setup({ first, done }) {
  const [s, set] = useState(first || { name: '', slug: '', whatsapp: '', notice: '', open: true }), [touched, setT] = useState(!!first), [error, setError] = useState(''), [msg, setMsg] = useState('')
  const on = k => e => set({ ...s, [k]: e.target.value })
  return <><Field label="Store name"><input value={s.name} maxLength={40} onChange={e => set({ ...s, name: e.target.value, slug: touched ? s.slug : slugOf(e.target.value) })} /></Field>
    <Field label="Store link" hint={location.host + '/s/' + (s.slug || 'your-store') + (first ? '. If you change it, the old link stops working.' : '')}><input value={s.slug} maxLength={30} autoCapitalize="none" onChange={e => { setT(true); set({ ...s, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '') }) }} /></Field>
    <Field label="WhatsApp number for your customers"><input inputMode="tel" value={s.whatsapp} onChange={on('whatsapp')} /></Field><Field label="Notice in your store" hint="Leave it empty for no notice."><input value={s.notice} maxLength={200} onChange={on('notice')} /></Field>
    {first && <label className="tick"><input type="checkbox" className="switch" checked={s.open} onChange={e => set({ ...s, open: e.target.checked })} />My store is open</label>}
    <Bad>{error}</Bad><Good>{msg}</Good><Go onClick={async () => { setError(''); setMsg(''); try { await call('POST', 'my/store', s); setMsg('Saved.'); await done() } catch (e) { setError(e.message) } }}>{first ? 'Save' : 'Open my store'}</Go></>
}

function Prices({ agent }) {
  const l = useLoad(() => call('GET', 'my/prices')), [e, setE] = useState({}), [kind, setKind] = useState('MTN'), [pc, setPc] = useState(['10', '5']), [error, setError] = useState(''), [msg, setMsg] = useState('')
  if (!l.data) return <Loading error={l.error} retry={l.load} />
  const groups = [...NETS, 'checker', 'mashup'].filter(g => l.data.some(p => group(p) === g)), at = groups.includes(kind) ? kind : groups[0], list = l.data.filter(p => group(p) === at)
  const val = (p, k) => e[p.id]?.[k] ?? amt(p[k]), put = (p, k, v) => { setMsg(''); setE({ ...e, [p.id]: { ...e[p.id], [k]: v } }) }, changed = l.data.filter(p => e[p.id])
  const wrong = p => toPesewas(val(p, 'store_price')) < p.mine || agent && toPesewas(val(p, 'sub_price')) < p.mine
  const up = (p, x) => amt(Math.ceil(p.mine * (1 + (parseFloat(x) || 0) / 100) / 10 - 1e-9) * 10)
  async function save() { setError(''); setMsg(''); try { await call('POST', 'my/prices', { items: changed.map(p => ({ id: p.id, store_price: toPesewas(val(p, 'store_price')), sub_price: agent ? toPesewas(val(p, 'sub_price')) : null })) }); setE({}); await l.load(); setMsg('Prices saved. Your store shows them now.') } catch (x) { setError(x.message) } }
  if (!list.length) return <p className="empty">Nothing is on sale at BINGIDATA right now.</p>
  return <><Tabs label="Products" list={groups.map(g => [g, { checker: 'Result checkers', mashup: 'Mashup' }[g] || g])} on={at} pick={setKind} />
    <div className="two wideleft"><section><table className="prices sell"><thead><tr><th>Product</th><th>You pay</th><th>Store price</th>{agent && <th>Subagents pay</th>}</tr></thead><tbody>{list.map(p => { const gain = toPesewas(val(p, 'store_price')) - p.mine; return <tr key={p.id}><td><b>{at === 'checker' || at === 'mashup' ? p.name : p.name.replace(p.network + ' ', '')}</b><small className={wrong(p) ? 'warn' : ''}>{wrong(p) ? 'Below what you pay' : `Profit ${amt(gain)}`}</small></td><td>{amt(p.mine)}</td>
      <td><input inputMode="decimal" aria-label={`Store price of ${p.name}`} value={val(p, 'store_price')} onChange={x => put(p, 'store_price', x.target.value)} /></td>{agent && <td><input inputMode="decimal" aria-label={`Subagent price of ${p.name}`} value={val(p, 'sub_price')} onChange={x => put(p, 'sub_price', x.target.value)} /></td>}</tr> })}</tbody></table></section>
      <section className="box"><h2>Fill this list quickly</h2><p>Adds a percentage to what you pay and rounds up to 10 pesewas. You can still change any price before you save.</p><div className="pair"><Field label="Store, %"><input inputMode="decimal" value={pc[0]} onChange={x => setPc([x.target.value, pc[1]])} /></Field>{agent && <Field label="Subagents, %"><input inputMode="decimal" value={pc[1]} onChange={x => setPc([pc[0], x.target.value])} /></Field>}</div>
        <button className="small wide" onClick={() => { setMsg(''); setE({ ...e, ...Object.fromEntries(list.map(p => [p.id, { store_price: up(p, pc[0]), ...(agent ? { sub_price: up(p, pc[1]) } : {}) }])) }) }}>Fill in</button><br /><Bad>{error}</Bad><Good>{msg}</Good><Go disabled={!changed.length || changed.some(wrong)} onClick={save}>{changed.length ? `Save ${changed.length} ${changed.length === 1 ? 'price' : 'prices'}` : 'No changes to save'}</Go></section></div></>
}
const group = p => p.kind === 'data' ? p.network : p.kind

function Sold() {
  const l = useLoad(() => call('GET', 'my/orders')), [end, setEnd] = useState(false)
  return !l.data ? <Loading error={l.error} retry={l.load} /> : !l.data.length ? <p className="empty">Nobody has bought from your store yet. Share your link.</p> : <><ul className="rows">{l.data.map(o => <li key={o.id}><div className="row"><i className={'dot ' + (o.kind === 'checker' ? 'exam' : o.network)} /><div><b>{o.name}{o.qty > 1 ? ` × ${o.qty}` : ''}</b><span>{o.phone}</span><small>{when(o.created_at)} · {o.ref}</small></div><div className="end"><b>{cedis(o.amount)}</b>{!['refunded', 'refund_due'].includes(o.status) && <small>Profit {cedis(o.profit)}</small>}<Status s={o.status} /></div></div></li>)}</ul>
    {l.data.length >= 30 && !end && <Go className="small wide" onClick={async () => { const m = await call('GET', 'my/orders?before=' + l.data.at(-1).id); setEnd(m.length < 30); l.set([...l.data, ...m]) }}>Show older orders</Go>}</>
}

function Team({ store, reload }) {
  const l = useLoad(() => call('GET', 'my/team')), [sure, setSure] = useState(null), [error, setError] = useState('')
  return <div className="two"><section><h2>Your subagents</h2><Bad>{error}</Bad>{!l.data ? <Loading error={l.error} retry={l.load} /> : !l.data.length ? <p className="empty">No subagents yet. Send someone your invitation.</p> : <ul className="rows">{l.data.map(p => <li key={p.id}><div className="row"><div><b>{p.full_name}</b><span>{p.phone}</span><small>{p.store ? 'Store: ' + p.store : 'No store yet'}{p.blocked ? ' · Stopped' : ''}</small></div><div className="end"><b className="in">{cedis(p.earned)}</b><small>your profit, {p.orders} {p.orders === 1 ? 'order' : 'orders'}</small></div></div>
    {sure === p.id ? <p className="note">{p.full_name} loses the subagent prices and their store closes. What they earned stays theirs. <Go className="small" onClick={async () => { setError(''); try { await call('POST', 'my/team/remove', { id: p.id }); setSure(null); l.load() } catch (e) { setError(e.message) } }}>Yes, remove</Go> <button className="small" onClick={() => setSure(null)}>Keep</button></p> : <button className="small" onClick={() => setSure(p.id)}>Remove</button>}</li>)}</ul>}</section>
    <section className="box"><h2>Invite a subagent</h2><p>They create an account with this link and get their own store. You set what they pay under Prices, and you earn the difference on everything they buy or sell.</p><Link url={location.origin + '/?join=' + store.invite} text={`Sell data bundles with me. Join ${store.name} here: `} />
      <Go className="small wide" onClick={async () => { setError(''); try { await call('POST', 'my/invite'); await reload() } catch (e) { setError(e.message) } }}>Make a new link and stop this one</Go></section></div>
}

const KIND = { store: 'Store sale', team: 'From a subagent', back: 'Taken back, order refunded', payout: 'Payout', returned: 'Payout returned', wallet: 'Moved to wallet', referral: 'Bonus for a friend' }
export function Earnings({ me, refresh }) {
  const l = useLoad(() => call('GET', 'my/earnings')), [a, setA] = useState(''), [phone, setPhone] = useState(me.phone), [name, setName] = useState(me.full_name), [net, setNet] = useState(guessNet(tidy(me.phone)) || ''), [error, setError] = useState(''), [msg, setMsg] = useState('')
  const act = async (path, body, done) => { setError(''); setMsg(''); if (!toPesewas(a)) return setError('Enter an amount.'); try { await call('POST', path, { amount: toPesewas(a), ...body }); setA(''); setMsg(done); await Promise.all([l.load(), refresh()]) } catch (e) { setError(e.message) } }
  if (!l.data) return <Loading error={l.error} retry={l.load} />
  const { earnings, entries, payouts, payout_fee: fee, min_payout: min } = l.data, p = toPesewas(a)
  const ask = () => !phoneOk(phone) ? setError('Enter a 10-digit Ghana number, such as 0244123456.') : !net ? setError('Choose the network of the mobile money number.') : p < min ? setError(`The smallest payout is ${cedis(min)}.`) : act('my/payout', { phone: tidy(phone), name, network: net }, 'Request sent. When BINGIDATA approves it, Paystack sends it to your mobile money.')
  return <><div className="two"><section className="balance"><span>Earnings you can take out</span><b>{cedis(earnings)}</b></section>
    <section className="box"><h2>Take money out</h2><Field label="Amount in cedis"><input inputMode="decimal" value={a} onChange={e => setA(e.target.value)} /></Field><Field label="Mobile money number"><input inputMode="tel" value={phone} onChange={e => { setPhone(e.target.value); const g = guessNet(tidy(e.target.value)); if (g) setNet(g) }} /></Field><Field label="Network"><select value={net} onChange={e => setNet(e.target.value)}><option value="">Choose</option>{NETS.map(n => <option key={n}>{n}</option>)}</select></Field><Field label="Name on the mobile money account"><input value={name} onChange={e => setName(e.target.value)} /></Field>{fee > 0 && <p className="quiet">Paystack’s charge is {cedis(fee)}.{p > fee ? ` You receive ${cedis(p - fee)}.` : ''}</p>}<Bad>{error}</Bad><Good>{msg}</Good>
      <Go onClick={ask}>Ask for a payout</Go><Go className="small wide" onClick={() => act('my/earnings', {}, 'Moved. You can buy with it now.')}>Move to my wallet instead</Go></section></div>
    {payouts.length > 0 && <><h2>Payouts</h2><ul className="rows">{payouts.map(p => <li key={p.id}><div className="row"><div><b>{cedis(p.amount)}</b><span>To {p.phone}</span><small>{when(p.created_at)}{p.note ? ' · ' + p.note : ''}</small></div><div className="end"><Pay s={p.status} /></div></div></li>)}</ul></>}
    <h2>Every movement</h2>{!entries.length ? <p className="empty">Nothing yet. Profit from delivered orders and bonuses for friends appear here.</p> : <ul className="rows">{entries.map(e => <li key={e.id}><div className="row"><div><b>{KIND[e.kind]}</b><span>{e.note}</span><small>{when(e.created_at)}</small></div><div className="end"><b className={e.amount > 0 ? 'in' : ''}>{e.amount > 0 ? '+ ' : '− '}{cedis(Math.abs(e.amount))}</b><small>Left: {cedis(e.balance_after)}</small></div></div></li>)}</ul>}</>
}
export const Pay = ({ s }) => <span className={'status s-' + { asked: 'processing', sending: 'processing', paid: 'completed', refused: 'refunded' }[s]}>{{ asked: 'Waiting', sending: 'Being sent', paid: 'Paid', refused: 'Not paid' }[s]}</span>

export function Invite({ code, me, go, refresh, drop }) {
  const l = useLoad(() => call('GET', 'invite?code=' + encodeURIComponent(code))), [error, setError] = useState('')
  if (!l.data) return l.error ? <div className="narrow"><h1>Invitation</h1><Bad>{l.error}</Bad><button className="main" onClick={() => { drop(); go('buy') }}>Go to BINGIDATA</button></div> : <Loading />
  return <div className="narrow"><h1>{l.data.name} invites you to sell data bundles</h1><p>As a subagent you get your own store with your own prices. You keep the difference between your price and what you pay.</p><p>{l.data.name} sets the prices you pay, and earns from what you buy and sell.</p>{l.data.fee > 0 && me?.role !== 'agent' && me?.role !== 'subagent' && <p className="note">There is a joining fee of {cedis(l.data.fee)}, paid once to BINGIDATA.{l.data.charge > 0 && ` Payment charge: ${cedis(l.data.charge)}.`}</p>}<Bad>{error}</Bad>
    {!me ? <><button className="main" onClick={() => go('signup')}>Create an account</button><button className="small wide" onClick={() => go('signin')}>I already have an account</button></> : me.role !== 'customer' ? <><p className="note">This account is already {me.role === 'subagent' ? 'a subagent' : 'an agent'}, so it cannot join.</p><button className="main" onClick={() => { drop(); go('buy') }}>Continue</button></> :
      <><Go onClick={async () => { setError(''); try { if (l.data.fee > 0) return goPay(await call('POST', 'join', { code })); await call('POST', 'invite', { code }); await refresh(); drop(); go('store') } catch (e) { setError(e.message) } }}>{l.data.fee > 0 ? `Pay ${cedis(l.data.fee + (l.data.charge || 0))} and become a subagent` : 'Become a subagent'}</Go><button className="small wide" onClick={() => { drop(); go('buy') }}>No, only buy</button></>}</div>
}

// What an agent's customers see.
export function StoreFront({ slug, page, payRef, go, extra }) {
  const l = useLoad(() => call('GET', 'store?slug=' + encodeURIComponent(slug)), [slug]), d = l.data
  useEffect(() => { if (d) document.title = d.store.name }, [d])
  if (!d) return <><main><Loading error={l.error} retry={l.load} /></main>{extra}</>
  const s = d.settings, at = payRef && page === 'paid' ? 'paid' : page === 'track' ? 'track' : 'buy', link = (k, t) => <a key={k} href={'#' + k} aria-current={at === k ? 'page' : undefined}><Icon n={k} /><span>{t}</span></a>, nav = [link('buy', 'Buy'), link('track', 'Track')], w = wa(s.whatsapp)
  return <><header className="top"><a className="brand" href="#buy"><i className="tile">{[...d.store.name][0].toUpperCase()}</i>{d.store.name}</a><nav className="wide-nav" aria-label="Pages">{nav}</nav>{w && <a className="purse" href={'https://wa.me/' + w} target="_blank" rel="noreferrer">WhatsApp</a>}</header>{s.notice && <p className="notice">{s.notice}</p>}
    <main>{at === 'paid' ? <Paid key={payRef} payRef={payRef} me={null} refresh={() => {}} go={go} /> : at === 'track' ? <Track /> : <Buy shop={d} me={null} store={d.store} refresh={l.load} go={go} />}</main>
    <footer><p>{d.store.name} sells through BINGIDATA, so your payment shows the name BINGIDATA.</p></footer>{extra}<nav className="foot" aria-label="Pages">{nav}</nav></>
}

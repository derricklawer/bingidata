import { useState } from 'react'
import { call, goPay } from '@api'
import { cedis, Field, Bad, Go, Sheet, Tabs, NETS, guessNet, tidy, phoneOk, newKey } from '../ui.jsx'
const KINDS = [['data', 'Data bundles'], ['checker', 'Result checkers'], ['mashup', 'Mashup']]
const size = p => p.kind === 'data' ? p.name.replace(p.network + ' ', '') : p.kind === 'checker' ? p.name.replace(' result checker', '') : p.name

export default function Buy({ shop, me, store, refresh, go }) {
  const [kind, setKind] = useState('data'), [net, setNet] = useState('MTN'), [pick, setPick] = useState(null), [phone, setPhone] = useState(''), [qty, setQty] = useState(1)
  const [email, setEmail] = useState(''), [ask, setAsk] = useState(null), [error, setError] = useState('')
  const s = shop.settings, ofKind = shop.products.filter(p => p.kind === kind)
  const list = kind === 'checker' ? ofKind : ofKind.filter(p => p.network === net), p = list.find(x => x.id === pick)
  const n = kind === 'checker' ? qty : 1, total = p ? p.price * n : 0, short = !!me && me.balance < total, fee = me && !short ? 0 : Math.ceil(total * s.fee_percent / 100)
  const other = kind !== 'checker' && phoneOk(phone) && guessNet(tidy(phone)) && guessNet(tidy(phone)) !== net ? guessNet(tidy(phone)) : null
  const choose = f => { f(); setPick(null); setError('') }
  function review() {
    if (!p) return setError('Choose what you want to buy.')
    if (!phoneOk(phone)) return setError('Enter a 10-digit Ghana number, such as 0244123456.')
    if (!me && !s.guest_buying) return go('signin')
    if (!me && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return setError('Enter your email. Paystack sends the payment receipt there.')
    setError(''); setAsk({ key: newKey(), sure: false })
  }
  async function pay() {
    try {
      const item = { product_id: p.id, phone: tidy(phone), qty: n }
      if (!me) return goPay(await call('POST', store ? 'store/buy' : 'guest-buy', { ...item, ...(store ? { slug: store.slug, price: p.price } : {}), email, sure: ask.sure }))
      if (short) return goPay(await call('POST', 'momo-buy', { items: [item], sure: ask.sure }))
      const r = await call('POST', 'buy', { items: [item], key: ask.key, sure: ask.sure })
      await refresh(); setAsk({ done: r.refs[0], checker: kind === 'checker' }); setPick(null); setPhone(''); setQty(1)
    } catch (e) { setAsk(a => ({ ...a, error: e.message, sure: e.code === 'NUMBER_WARNING' || a.sure, warned: e.code === 'NUMBER_WARNING' })) }
  }
  return <div className="buy">
    <section className="pick">
      {!me && <h1>Buy data for any network in Ghana</h1>}
      <Tabs label="What to buy" list={KINDS} on={kind} pick={k => choose(() => setKind(k))} />
      {kind !== 'checker' && <div className="nets" role="radiogroup" aria-label="Network">{NETS.map(x => <button key={x} role="radio" aria-checked={x === net} className={'net ' + x} onClick={() => choose(() => setNet(x))}>{x}</button>)}</div>}
      {!list.length ? <p className="empty">{kind === 'mashup' ? `No ${net} mashup bundles are on sale right now.` : kind === 'checker' ? 'Result checkers are out of stock right now.' : `No ${net} bundles are on sale right now.`}</p> :
        <div className={'vouchers ' + kind} role="radiogroup" aria-label="Choose one">{list.map(x => <button key={x.id} role="radio" aria-checked={x.id === pick} className={'voucher ' + (kind === 'checker' ? 'exam' : x.network)} onClick={() => { setPick(x.id); setError('') }}>
          <b>{size(x)}</b>{x.detail && <small>{x.detail}</small>}<span>{cedis(x.price)}</span></button>)}</div>}
    </section>
    <section className="pay" aria-label="Your order">
      <h2>{p ? p.name : 'Your order'}</h2>
      <Field label={kind === 'checker' ? 'Phone number to receive the card' : 'Phone number to receive it'}><input inputMode="tel" autoComplete="tel" value={phone} maxLength={16} placeholder="0244 123 456" onChange={e => setPhone(e.target.value)} /></Field>
      {other && <p className="note">This looks like {other === 'AT' ? 'an AT' : `a ${other}`} number, but you chose {net}. Carry on only if the number was moved to {net}.</p>}
      {kind === 'checker' && <Field label="How many cards"><select value={qty} onChange={e => setQty(+e.target.value)}>{Array.from({ length: 20 }, (_, i) => <option key={i}>{i + 1}</option>)}</select></Field>}
      {!me && <Field label="Your email" hint="For your payment receipt."><input type="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} /></Field>}
      <dl className="sum"><div><dt>Price</dt><dd>{cedis(total)}</dd></div>{fee > 0 && <div><dt>Payment charge</dt><dd>{cedis(fee)}</dd></div>}{me && <div><dt>Your wallet</dt><dd>{cedis(me.balance)}</dd></div>}</dl>
      <Bad>{error}</Bad>
      {!s.shop_open ? <p className="note">Buying is paused at the moment. Please check back soon.</p> : p && short ? <><p className="note">Your wallet does not have enough for this. You can pay for it with mobile money now.</p><button className="main" onClick={review}>Pay {cedis(total + fee)} with mobile money</button><button className="small wide" onClick={() => go('wallet')}>Add money to your wallet instead</button></> :
        <button className="main" onClick={review}>{me || store ? 'Buy' : 'Buy without an account'}{total ? ' · ' + cedis(total + fee) : ''}</button>}
      {me && kind === 'data' && <button className="link" onClick={() => go('bulk')}>Buy for many numbers at once</button>}
      {!me && !store && <p className="quiet">Buy often? <button className="link" onClick={() => go('signup')}>Create a free account</button> for a wallet and your full order history.</p>}
    </section>
    {ask && <Sheet title={ask.done ? 'Order received' : 'Check before you pay'} close={() => setAsk(null)}>
      {ask.done ? <><p>Reference <b>{ask.done}</b>. {ask.checker ? 'Your card numbers appear on the Orders page in a moment.' : 'You can follow it on the Orders page. If it cannot be delivered, the money goes back to your wallet.'}</p><button className="main" onClick={() => go('orders')}>See my orders</button></> : <>
        <p className={'check ' + (kind === 'checker' ? 'exam' : net)}><b>{p?.name}{n > 1 ? ` × ${n}` : ''}</b><span>{tidy(phone).replace(/(\d{3})(\d{3})(\d{4})/, '$1 $2 $3')}</span></p>
        {p?.detail && <p>{p.detail}</p>}<p>Data sent to a wrong number cannot be taken back.</p>
        {ask.warned ? <p className="note">{ask.error} It can take up to 72 hours to arrive, or be refused and refunded.</p> : <Bad>{ask.error}</Bad>}
        {short && <p>Paystack opens so you can approve it on your phone. If the order cannot be delivered, {cedis(total)} goes to your BINGIDATA wallet.</p>}<Go onClick={pay}>{ask.warned ? 'Buy anyway' : short ? 'Pay ' + cedis(total + fee) + ' with mobile money' : me ? 'Pay ' + cedis(total) + ' from wallet' : 'Pay ' + cedis(total + fee) + ' with Paystack'}</Go></>}
    </Sheet>}
  </div>
}

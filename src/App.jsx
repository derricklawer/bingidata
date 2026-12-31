import { useCallback, useEffect, useState } from 'react'
import { call, auth, ready, demo, demoStore } from '@api'
import { cedis, Icon, Loading } from './ui.jsx'
import mark from './assets/mark.png'
import Buy from './pages/Buy.jsx'
import SignIn from './pages/SignIn.jsx'
import { Orders, Wallet, Bulk, Track, Paid, Account, Api, Finish } from './pages/Mine.jsx'
import { Sales, AllOrders, Products, Customers, Refunds, Settings } from './pages/Admin.jsx'
import { MyStore, Earnings, Invite, StoreFront } from './pages/Store.jsx'
const GUEST = [['buy', 'Buy', 'buy'], ['track', 'Track', 'track'], ['signin', 'Sign in', 'account']]
const MINE = [['buy', 'Buy', 'buy'], ['orders', 'Orders', 'orders'], ['wallet', 'Wallet', 'wallet'], ['bulk', 'Many', 'bulk'], ['account', 'Account', 'account']]
const BOSS = [['sales', 'Sales', 'home'], ['orders-all', 'All orders', 'orders'], ['products', 'Products', 'products'], ['customers', 'Customers', 'people'], ['payments', 'Money out', 'wallet'], ['shop-settings', 'Settings', 'settings']]
const PAGES = { store: MyStore, earnings: Earnings, buy: Buy, orders: Orders, wallet: Wallet, bulk: Bulk, account: Account, api: Api, track: Track, sales: Sales, 'orders-all': AllOrders, products: Products, customers: Customers, payments: Refunds, 'shop-settings': Settings }
const OPEN = ['buy', 'track', 'signin', 'signup', 'forgot'], paidRef = new URLSearchParams(location.search).get('paid')
const pathSlug = location.pathname.match(/^\/s\/([a-z0-9-]+)\/?$/i)?.[1]
const kept = { get: () => { try { return sessionStorage.getItem('join') } catch { return null } }, set: v => { try { v ? sessionStorage.setItem('join', v) : sessionStorage.removeItem('join') } catch { /* private window */ } } }
// A friend's invitation. It waits here until the person has an account, even if they open the email link in a new tab.
const friend = { get: () => { try { return localStorage.getItem('friend') } catch { return null } }, set: v => { try { v ? localStorage.setItem('friend', v) : localStorage.removeItem('friend') } catch { /* private window */ } } }
{ const f = new URLSearchParams(location.search).get('ref'); if (f) friend.set(f) }
const here = () => location.hash.slice(1)

export default function App() {
  const [page, setPage] = useState(paidRef ? 'paid' : here()), [signed, setSigned] = useState(null), [me, setMe] = useState(null), [shop, setShop] = useState(null), [error, setError] = useState(''), [pay, setPay] = useState(paidRef), [recover, setRecover] = useState(false), [join, setJoin] = useState(() => { const j = new URLSearchParams(location.search).get('join'); if (j) kept.set(j); return j || kept.get() })
  const refresh = useCallback(async () => { try { const [s, m] = await Promise.all([call('GET', 'shop'), signed ? call('GET', 'me') : null]); setShop(s); setMe(m); setError('') } catch (e) { setError(e.message) } }, [signed])
  const slug = pathSlug || demoStore()
  useEffect(() => { if (ready && !pathSlug) return auth.watch((s, r) => { setSigned(s); if (r) setRecover(true) }) }, [])
  useEffect(() => { if (signed !== null) refresh() }, [signed, refresh])
  useEffect(() => { const code = me && friend.get(); if (code) call('POST', 'referral', { code }).then(() => friend.set(''), () => {}) }, [me?.id])
  useEffect(() => { const f = () => { const h = here(); if (h.startsWith('paid-')) { setPay(h.slice(5)); setPage('paid') } else setPage(h); scrollTo(0, 0) }; addEventListener('hashchange', f); return () => removeEventListener('hashchange', f) }, [])
  useEffect(() => { const n = document.querySelector('.boss'), a = n?.querySelector('[aria-current]'); if (a) n.scrollLeft = a.offsetLeft - (n.clientWidth - a.offsetWidth) / 2 }, [page, me])
  const go = p => { if (location.search) history.replaceState(null, '', location.pathname); if (here() === p) setPage(p); else location.hash = p }
  if (!ready) return <main><h1>Almost there</h1><p>Put your Supabase address and publishable key in <code>src/config.js</code>. SETUP.md has the steps.</p></main>
  if (slug) return <StoreFront slug={slug} page={page} payRef={pay} go={go} extra={demo && demo(me, setPage)} />
  if (!shop || signed && !me) return <main><Loading error={error} retry={refresh} /></main>
  const boss = me?.role === 'admin', seller = ['agent', 'subagent'].includes(me?.role), s = shop.settings
  const start = !page || ['signin', 'signup', 'forgot'].includes(page)
  let at = page === 'paid' ? 'paid' : me ? (PAGES[page] && page !== 'track' && (boss || !BOSS.some(b => b[0] === page)) && (seller || page !== 'store') ? page : boss && start ? 'sales' : 'buy') : OPEN.includes(page) ? page : page ? 'signin' : 'buy'
  if (join && !boss && !['signin', 'signup', 'forgot', 'paid'].includes(at)) at = 'join'
  if (me?.by_phone && !me.email && at !== 'paid') at = 'finish'
  if (recover) at = 'newpass'
  const Page = PAGES[at], nav = !me ? GUEST : seller ? [...MINE.slice(0, 3), ['store', 'My store', 'store'], ...MINE.slice(3)] : MINE, props = { me, shop, refresh, go }
  const link = ([k, t, i]) => <a key={k} className={seller && k === 'bulk' ? 'less' : undefined} href={'#' + k} aria-current={at === k ? 'page' : undefined}><Icon n={i} /><span>{t}</span></a>
  return <><header className="top"><a className="brand" href="#buy"><img src={mark} alt="" />BINGIDATA</a><nav className="wide-nav" aria-label="Pages">{nav.map(link)}</nav>{me && <a className="purse" href="#wallet">{cedis(me.balance)}</a>}</header>
    {boss && <nav className="boss" aria-label="Administrator">{BOSS.map(link)}</nav>}
    {s.notice && <p className="notice">{s.notice}</p>}
    <main>{at === 'finish' ? <Finish {...props} /> : at === 'join' ? <Invite code={join} {...props} drop={() => { kept.set(''); setJoin(null) }} /> : at === 'paid' ? <Paid key={pay} payRef={pay} {...props} drop={() => { kept.set(''); setJoin(null) }} /> : Page ? <Page {...props} /> : <SignIn key={at} mode={at} s={s} go={go} done={() => { setRecover(false); go('buy') }} />}</main>
    <footer><p>{s.support_phone && <>Help: <a href={'tel:' + s.support_phone}>{s.support_phone}</a> </>}{s.whatsapp && <a href={'https://wa.me/' + s.whatsapp.replace(/\D/g, '').replace(/^0/, '233')} target="_blank" rel="noreferrer">WhatsApp us</a>}</p><p>BINGIDATA sells bundles for MTN, Telecel and AT. It is not owned by any of the networks.</p></footer>
    {demo && demo(me, setPage)}
    <nav className="foot" aria-label="Pages">{nav.map(link)}</nav></>
}

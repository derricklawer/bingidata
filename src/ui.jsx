import { useEffect, useRef, useState } from 'react'
export const cedis = p => 'GH₵ ' + (p / 100).toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const toPesewas = t => { const n = Math.round(parseFloat(String(t).replace(/,/g, '')) * 100); return Number.isFinite(n) ? n : 0 }
export const when = t => new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
export const NETS = ['MTN', 'Telecel', 'AT']
const PRE = { MTN: ['024', '025', '053', '054', '055', '059'], Telecel: ['020', '050'], AT: ['026', '027', '056', '057'] }
export const guessNet = p => NETS.find(n => PRE[n].includes(p.slice(0, 3)))
export const tidy = p => { let d = String(p).replace(/\D/g, ''); if (d.length === 12 && d.startsWith('233')) d = '0' + d.slice(3); if (d.length === 9 && d[0] !== '0') d = '0' + d; return d }
export const phoneOk = p => /^0[235]\d{8}$/.test(tidy(p))
export const newKey = () => crypto.randomUUID()
export const STATUS = { awaiting_payment: 'Waiting for payment', queued: 'Queued', sending: 'Being sent', check: 'Needs a look', processing: 'On its way', completed: 'Delivered', failed: 'Failed', refund_due: 'Refund on its way', refunded: 'Refunded' }
export const Status = ({ s }) => <span className={'status s-' + s}>{STATUS[s] || s}</span>
const P = {
  buy: 'M4 7h16v12H4z M4 11h16 M8 15h3', orders: 'M6 3h12v18l-3-2-3 2-3-2-3 2z M9 8h6 M9 12h6', wallet: 'M3 7h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z M3 7l12-4v4 M16.5 13.5h.01', bulk: 'M4 6h16 M4 12h16 M4 18h10', account: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M4 21c0-4 4-6 8-6s8 2 8 6', track: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z M21 21l-5-5',
  store: 'M4 10v10h16V10 M3 10l2-6h14l2 6a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0z M10 20v-5h4v5',
  home: 'M4 20V10 M10 20V4 M16 20v-7 M21 20H3', products: 'M3 7l9-4 9 4-9 4z M3 7v10l9 4 9-4V7 M12 11v10', people: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z M2 20c0-4 3-6 7-6s7 2 7 6 M16 4.5a3.5 3.5 0 0 1 0 6.5 M18 14.5c2.500 .8 4 2.700 4 5.500', settings: 'M4 7h10 M18 7h2 M4 17h2 M10 17h10 M16 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4z M8 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4z', out: 'M14 4h5v16h-5 M4 12h10 M10 8l4 4-4 4', more: 'M4 7h16 M4 12h16 M4 17h16', close: 'M6 6l12 12 M18 6L6 18' }
export const Icon = ({ n }) => <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={P[n]} /></svg>
export function useLoad(get, deps = []) {
  const [s, set] = useState({ data: null, error: '' }), n = useRef(0)
  const load = () => { const me = ++n.current; return get().then(data => me === n.current && set({ data, error: '' }), e => me === n.current && set(x => ({ ...x, error: e.message }))) }
  useEffect(() => { load() }, deps) // eslint-disable-line
  return { ...s, load, set: data => set({ data, error: '' }) }
}
export function Go({ children, onClick, className = 'main', ...rest }) {
  const [busy, set] = useState(false), alive = useRef(true); useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  return <button {...rest} type="button" className={className} disabled={busy || rest.disabled} onClick={async () => { set(true); try { await onClick() } finally { if (alive.current) set(false) } }}>{busy ? 'Please wait…' : children}</button>
}
export const Field = ({ label, hint, children }) => <label className="field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>
export const Bad = ({ children }) => children ? <p className="bad" role="alert">{children}</p> : null
export const Good = ({ children }) => children ? <p className="good" role="status">{children}</p> : null
export function Sheet({ title, close, children }) {
  const ref = useRef(); useEffect(() => { const d = ref.current; d.showModal(); return () => d.close() }, [])
  return <dialog ref={ref} className="sheet" onCancel={e => { e.preventDefault(); close() }} onClick={e => e.target === ref.current && close()}><div><header><h2>{title}</h2><button className="x" onClick={close} aria-label="Close"><Icon n="close" /></button></header>{children}</div></dialog>
}
export function Copy({ text, label = 'Copy' }) { const [d, set] = useState(false); return <button className="small" onClick={async () => { try { await navigator.clipboard.writeText(text); set(true); setTimeout(() => set(false), 2000) } catch { /* the text can be selected by hand */ } }}>{d ? 'Copied' : label}</button> }
export const Tabs = ({ list, on, pick, label }) => <div className="tabs" role="tablist" aria-label={label}>{list.map(([k, t]) => <button key={k} role="tab" aria-selected={k === on} onClick={() => pick(k)}>{t}</button>)}</div>
export const Loading = ({ error, retry }) => error ? <div className="empty"><p>{error}</p><button className="small" onClick={retry}>Try again</button></div> : <p className="empty">Loading…</p>
export const Cards = ({ codes }) => codes?.length ? <div className="cards">{codes.map(c => <div key={c.serial}><span>Serial <b>{c.serial}</b></span><span>PIN <b>{c.pin}</b></span><Copy text={`Serial: ${c.serial}  PIN: ${c.pin}`} /></div>)}</div> : null

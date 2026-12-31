import { useEffect, useState } from 'react'
import { auth } from '@api'
import { Field, Bad, Good, phoneOk, tidy } from '../ui.jsx'
import banner from '../assets/banner.jpg'
export default function SignIn({ mode, go, done, s = {} }) {
  const [f, set] = useState({ email: '', password: '', name: '', phone: '' }), [error, setError] = useState(''), [msg, setMsg] = useState(''), [show, setShow] = useState(false), [busy, setBusy] = useState(false)
  const enter = ['signin', 'signup'].includes(mode), [bySms, setBySms] = useState(false), [sent, setSent] = useState(''), [code, setCode] = useState(''), [wait, setWait] = useState(0)
  useEffect(() => { if (!wait) return; const t = setTimeout(() => setWait(wait - 1), 1000); return () => clearTimeout(t) }, [wait])
  const tryIt = async f => { setError(''); setMsg(''); setBusy(true); try { await f() } catch (x) { setError(x.message) } finally { setBusy(false) } }
  const askCode = () => phoneOk(f.phone) ? tryIt(async () => { await auth.sendCode(tidy(f.phone)); setSent(tidy(f.phone)); setCode(''); setWait(60) }) : setError('Enter a 10-digit Ghana number, such as 0244123456.')
  const on = k => e => set({ ...f, [k]: e.target.value }), T = { signin: 'Sign in', signup: 'Create your account', forgot: 'Get a new password', newpass: 'Choose a new password' }[mode]
  async function send(e) {
    e.preventDefault(); setError(''); setMsg('')
    if (['signup', 'newpass'].includes(mode) && f.password.length < 8) return setError('Use at least 8 characters for the password.')
    if (mode === 'signup' && !phoneOk(f.phone)) return setError('Enter a 10-digit Ghana number, such as 0244123456.')
    setBusy(true)
    try {
      if (mode === 'signin') await auth.signIn(f.email.trim(), f.password)
      else if (mode === 'signup') { if (!await auth.signUp(f.email.trim(), f.password, f.name.trim(), f.phone.trim())) return setMsg('Check your email and press the link in it, then sign in.') }
      else if (mode === 'forgot') { await auth.forgot(f.email.trim()); return setMsg('If that email has an account, a link is on its way.') }
      else { await auth.newPassword(f.password); done() }
    } catch (x) { setError(x.message) } finally { setBusy(false) }
  }
  if (enter && bySms && s.sms_sign_in) return <div className="enter"><img src={banner} alt="BINGIDATA. All networks Ghana, affordable bundles." /><form onSubmit={e => { e.preventDefault(); if (!sent) askCode(); else tryIt(() => auth.useCode(sent, code.trim())) }}><h1>Sign in with your phone</h1>
    {!sent ? <><Field label="Phone number" hint="We send a code by SMS. If you already have an account with an email, sign in with that instead, or you will get a second account."><input required inputMode="tel" autoComplete="tel" value={f.phone} onChange={on('phone')} /></Field><Bad>{error}</Bad><button className="main" disabled={busy}>{busy ? 'Please wait…' : 'Send me a code'}</button></> :
      <><Field label={`Code sent to ${sent}`}><input required inputMode="numeric" autoComplete="one-time-code" maxLength={10} value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ''))} /></Field><Bad>{error}</Bad><button className="main" disabled={busy || code.length < 6}>{busy ? 'Please wait…' : 'Sign in'}</button>
        <button type="button" className="small wide" disabled={busy || wait > 0} onClick={askCode}>{wait > 0 ? `Send a new code in ${wait} seconds` : 'Send a new code'}</button><button type="button" className="small wide" onClick={() => { setSent(''); setError('') }}>Use another number</button></>}
    <p className="quiet"><button type="button" className="link" onClick={() => { setBySms(false); setSent(''); setError('') }}>Use email and password</button></p></form></div>
  return <div className="enter"><img src={banner} alt="BINGIDATA. All networks Ghana, affordable bundles." /><form onSubmit={send}><h1>{T}</h1>
    {mode === 'signup' && <><Field label="Full name"><input required autoComplete="name" value={f.name} onChange={on('name')} /></Field><Field label="Phone number"><input required inputMode="tel" autoComplete="tel" value={f.phone} onChange={on('phone')} /></Field></>}
    {mode !== 'newpass' && <Field label="Email"><input required type="email" autoComplete="email" value={f.email} onChange={on('email')} /></Field>}
    {mode !== 'forgot' && <Field label="Password" hint={mode === 'signin' ? '' : 'At least 8 characters.'}><span className="secret"><input required type={show ? 'text' : 'password'} autoComplete={mode === 'signin' ? 'current-password' : 'new-password'} value={f.password} onChange={on('password')} /><button type="button" onClick={() => setShow(!show)}>{show ? 'Hide' : 'Show'}</button></span></Field>}
    <Bad>{error}</Bad><Good>{msg}</Good><button className="main" disabled={busy}>{busy ? 'Please wait…' : { signin: 'Sign in', signup: 'Create account', forgot: 'Send the link', newpass: 'Save password' }[mode]}</button>
    {enter && (s.google_sign_in || s.sms_sign_in) && <div className="others"><p>or</p>{s.google_sign_in && <button type="button" className="small wide" disabled={busy} onClick={() => tryIt(auth.google)}>Continue with Google</button>}{s.sms_sign_in && <button type="button" className="small wide" onClick={() => { setBySms(true); setError('') }}>Continue with your phone number</button>}</div>}
    {mode === 'signin' ? <p className="quiet"><button type="button" className="link" onClick={() => go('forgot')}>Forgot your password?</button> New here? <button type="button" className="link" onClick={() => go('signup')}>Create an account</button></p> : mode !== 'newpass' && <p className="quiet">Already have an account? <button type="button" className="link" onClick={() => go('signin')}>Sign in</button></p>}
  </form></div>
}

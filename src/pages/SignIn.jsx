import { useState } from 'react'
import { auth } from '@api'
import { Field, Bad, Good, phoneOk } from '../ui.jsx'
import banner from '../assets/banner.jpg'
export default function SignIn({ mode, go, done }) {
  const [f, set] = useState({ email: '', password: '', name: '', phone: '' }), [error, setError] = useState(''), [msg, setMsg] = useState(''), [show, setShow] = useState(false), [busy, setBusy] = useState(false)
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
  return <div className="enter"><img src={banner} alt="BINGIDATA. All networks Ghana, affordable bundles." /><form onSubmit={send}><h1>{T}</h1>
    {mode === 'signup' && <><Field label="Full name"><input required autoComplete="name" value={f.name} onChange={on('name')} /></Field><Field label="Phone number"><input required inputMode="tel" autoComplete="tel" value={f.phone} onChange={on('phone')} /></Field></>}
    {mode !== 'newpass' && <Field label="Email"><input required type="email" autoComplete="email" value={f.email} onChange={on('email')} /></Field>}
    {mode !== 'forgot' && <Field label="Password" hint={mode === 'signin' ? '' : 'At least 8 characters.'}><span className="secret"><input required type={show ? 'text' : 'password'} autoComplete={mode === 'signin' ? 'current-password' : 'new-password'} value={f.password} onChange={on('password')} /><button type="button" onClick={() => setShow(!show)}>{show ? 'Hide' : 'Show'}</button></span></Field>}
    <Bad>{error}</Bad><Good>{msg}</Good><button className="main" disabled={busy}>{busy ? 'Please wait…' : { signin: 'Sign in', signup: 'Create account', forgot: 'Send the link', newpass: 'Save password' }[mode]}</button>
    {mode === 'signin' ? <p className="quiet"><button type="button" className="link" onClick={() => go('forgot')}>Forgot your password?</button> New here? <button type="button" className="link" onClick={() => go('signup')}>Create an account</button></p> : mode !== 'newpass' && <p className="quiet">Already have an account? <button type="button" className="link" onClick={() => go('signin')}>Sign in</button></p>}
  </form></div>
}

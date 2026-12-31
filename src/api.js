// Sign-in goes to Supabase. Everything else goes to BINGIDATA's own server, which holds the secret keys.
import { createClient } from '@supabase/supabase-js'
import { SUPABASE_URL, SUPABASE_KEY } from './config.js'
export const ready = !!(SUPABASE_URL && SUPABASE_KEY)
const sb = ready ? createClient(SUPABASE_URL, SUPABASE_KEY) : null
export async function call(method, path, body) {
  const token = (await sb.auth.getSession()).data.session?.access_token
  let r; try { r = await fetch('/api/' + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body && JSON.stringify(body) }) } catch { throw new Error('No internet. Check your connection and try again.') }
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw Object.assign(new Error(j.error || 'Something went wrong. Please try again.'), j)
  return j
}
const say = e => { if (e) throw new Error(/invalid login/i.test(e.message) ? 'That email or password is not right.' : /registered|exists/i.test(e.message) ? 'That email already has an account. Sign in instead.' : e.message) }
export const auth = {
  watch: f => { sb.auth.getSession().then(({ data }) => f(!!data.session)); return sb.auth.onAuthStateChange((e, s) => setTimeout(() => f(!!s, e === 'PASSWORD_RECOVERY'), 0)).data.subscription.unsubscribe },
  signIn: async (email, password) => say((await sb.auth.signInWithPassword({ email, password })).error),
  signUp: async (email, password, full_name, phone) => { const { data, error } = await sb.auth.signUp({ email, password, options: { data: { full_name, phone } } }); say(error); return !!data.session },
  signOut: () => sb.auth.signOut(),
  forgot: async email => say((await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin })).error),
  newPassword: async password => say((await sb.auth.updateUser({ password })).error),
}
export const goPay = r => { location.href = r.url }
export const demoStore = () => null
export const demo = null // the preview puts its own bar here

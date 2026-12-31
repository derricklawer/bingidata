// Sends the sign-in code. Supabase makes the code and checks it; this file only carries it to the phone.
// Supabase signs every call (standardwebhooks.com), so nobody else can make BINGIDATA send messages.
const bytes = t => Uint8Array.from(atob(t), c => c.charCodeAt(0))
async function fromSupabase(env, req, raw) {
  const id = req.headers.get('webhook-id'), time = req.headers.get('webhook-timestamp'), signed = req.headers.get('webhook-signature') || ''
  if (!env.SMS_HOOK_SECRET || !id || !(Math.abs(Date.now() / 1000 - Number(time)) < 300)) return false
  const key = await crypto.subtle.importKey('raw', bytes(env.SMS_HOOK_SECRET.trim().replace(/^v1,/, '').replace(/^whsec_/, '')), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify'])
  const text = new TextEncoder().encode(`${id}.${time}.${raw}`)
  for (const s of signed.split(' ')) { const [v, sig] = s.split(','); try { if (v === 'v1' && await crypto.subtle.verify('HMAC', key, bytes(sig), text)) return true } catch { /* not base64 */ } }
  return false
}
const answer = (status, message) => new Response(JSON.stringify(message ? { error: { http_code: status, message } } : {}), { status, headers: { 'Content-Type': 'application/json' } })

export async function sendCode(env, req, raw) {
  if (!await fromSupabase(env, req, raw)) return answer(403, 'Not signed by Supabase')
  const b = JSON.parse(raw), to = String(b.user?.phone || '').replace(/\D/g, ''), code = String(b.sms?.otp || '')
  // Ghana numbers only: codes to far-away numbers are a known way to waste a shop's SMS money.
  if (!/^233[235][0-9]{8}$/.test(to) || !/^[0-9]{4,10}$/.test(code)) return answer(400, 'Only Ghana mobile numbers')
  if (!env.ARKESEL_API_KEY) return answer(400, 'SMS is not set up')
  // Supabase waits 5 seconds at most.
  try {
    const r = await fetch((env.ARKESEL_HOST || 'https://sms.arkesel.com') + '/api/v2/sms/send', { method: 'POST', signal: AbortSignal.timeout(4200), headers: { 'api-key': env.ARKESEL_API_KEY.trim(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ sender: (env.SMS_SENDER || 'BINGIDATA').trim().slice(0, 11), message: `${code} is your BINGIDATA sign-in code. Do not share it with anyone.`, recipients: [to] }) })
    const j = await r.json().catch(() => null)
    if (r.ok && (!j?.status || j.status === 'success')) return answer(200)
    console.error('sms', r.status, String(j?.message || '').slice(0, 200))
  } catch (e) { console.error('sms', e.message) }
  return answer(400, 'The message could not be sent')
}

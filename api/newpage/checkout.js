import { supabase } from '../../lib/supabase.js'
import { rateLimit, isBot } from '../../lib/security.js'
import { PRICE, cleanHours, joinTotalCents, normaliseCode } from '../../lib/newpage-pricing.js'
import { stripe, joinSessionParams, toolsSessionParams } from '../../lib/newpage-stripe.js'
import { grantMember } from '../../lib/newpage-grant.js'
import { applyCheckout } from '../../lib/newpage-payments.js'
import { signSession } from '../../lib/newpage-auth.js'
import { nextStart } from '../../newpage/start-dates.js'
import { ENROLMENTS_OPEN } from '../../newpage/enrolments.js'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const clip = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '')

// Nobody should be able to pay if we couldn't then give them access. This asks the
// database for everything a paid join writes to, before anyone is sent to Stripe.
async function canGiveAccess() {
  const checks = await Promise.all([
    supabase.from('newpage_members').select('id, plan_started_at, access_until, sessions_included, memory_state, stripe_subscription_id').limit(1),
    supabase.from('newpage_payments').select('id, stripe_session_id').limit(1)
  ])
  const bad = checks.find(r => r.error)
  if (bad) console.error('Checkout stopped, the database isn’t ready:', bad.error.message || bad.error)
  return !bad
}

// Public. Joining New Page, by card or with a scholarship code.
//   POST { action: 'quote', hours, code? }              -> what it would cost
//   POST { action: 'start', name, email, hours, code? } -> { url } to pay, or { joined: true } for a scholarship
// Prices are decided here. Nothing the browser sends changes them.
export default async function handler(req, res) {
  if (req.method === 'OPTIONS') return res.status(200).end()
  if (req.method !== 'POST') return res.status(405).end()
  if (!rateLimit(req, res, { max: 20, windowMs: 60 * 60 * 1000, key: 'np-checkout' })) return
  const b = req.body || {}
  if (isBot(b)) return res.json({ ok: true })

  // After paying, Stripe sends the buyer back with their session id. We check with Stripe that it
  // was paid, make sure access has been given (the webhook may not have arrived yet), and sign
  // brand-new members straight in. People who already have an account must use the emailed link.
  if (b.action === 'claim') {
    const sid = typeof b.sid === 'string' ? b.sid : ''
    if (!/^cs_(test_|live_)?[A-Za-z0-9]{10,200}$/.test(sid)) return res.status(400).json({ error: 'That payment link doesn’t look right.' })
    try {
      const session = await stripe().checkout.sessions.retrieve(sid)
      if (!['newpage_join', 'newpage_tools'].includes(session.metadata?.kind) || session.payment_status !== 'paid') return res.status(402).json({ error: 'We haven’t seen that payment come through yet. Give it a minute and refresh this page.', code: 'not_paid' })
      await applyCheckout(session)
      const email = (session.metadata.email || session.customer_email || '').toLowerCase()
      const { data: member } = await supabase.from('newpage_members').select('id, status, last_login_at, created_at, plan_started_at').eq('email', email).maybeSingle()
      const fresh = member && member.status === 'active' && !member.last_login_at && Date.now() - new Date(member.created_at).getTime() < 3 * 60 * 60 * 1000
      if (fresh) await supabase.from('newpage_members').update({ last_login_at: new Date().toISOString() }).eq('id', member.id)
      return res.json({ ok: true, email, ...(session.metadata.kind === 'newpage_tools' ? { plan: 'tools' } : { plan: 'program', startsAt: member?.plan_started_at || null }), ...(fresh ? { session: signSession(member.id) } : {}) })
    } catch (err) {
      console.error('Claim failed:', err)
      return res.status(502).json({ error: 'We couldn’t check your payment just now. Your welcome email will arrive shortly with a link.' })
    }
  }

  const plan = b.plan === 'tools' ? 'tools' : 'program'
  // Paid places and scholarship codes both stop here. Someone who had already paid is still let in, above.
  if (plan === 'program' && !ENROLMENTS_OPEN) return res.status(403).json({ error: 'New Page enrolments are paused for now. Nothing has been charged.', code: 'paused' })
  if (plan === 'tools' && b.action === 'quote') return res.json({ plan, totalCents: PRICE.toolsCents, monthly: true })
  const hours = cleanHours(b.hours)
  if (hours === null) return res.status(400).json({ error: `Choose between 0 and ${PRICE.maxHours} extra hours.` })

  let code = null
  if (b.code) {
    code = normaliseCode(b.code)
    if (!code) return res.status(400).json({ error: 'That code doesn’t look right. It starts with NP and has three groups of four characters.', code: 'bad_code' })
    const { data: row } = await supabase.from('newpage_codes').select('code, used_at').eq('code', code).maybeSingle()
    if (!row) return res.status(400).json({ error: 'We don’t recognise that code.', code: 'bad_code' })
    if (row.used_at) return res.status(400).json({ error: 'That code has already been used.', code: 'used_code' })
    if (hours > 0) return res.status(400).json({ error: 'Scholarships cover the four weeks and your session with a human coach. Extra hours can’t be added to a scholarship.', code: 'hours_with_code' })
  }

  if (b.action === 'quote') {
    return res.json({ totalCents: code ? 0 : joinTotalCents(hours), scholarship: !!code, programCents: code ? 0 : PRICE.programCents, hours, hourCents: PRICE.hourCents })
  }
  if (b.action !== 'start') return res.status(400).json({ error: 'Unknown action' })

  const email = clip(b.email, 200).toLowerCase()
  const name = clip(b.name, 80)
  if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'Add the email you want to use for New Page.' })
  if (!name) return res.status(400).json({ error: 'Add your name.' })

  if (!code && !(await canGiveAccess())) return res.status(503).json({ error: 'Joining isn’t working right now, so we haven’t taken any payment. Please try again a little later.', code: 'not_ready' })

  if (plan === 'tools') {
    try {
      const session = await stripe().checkout.sessions.create(toolsSessionParams({ email, name }))
      return res.json({ url: session.url })
    } catch (err) {
      console.error('Tools checkout failed:', err)
      return res.status(502).json({ error: 'We couldn’t start the payment. Please try again in a minute.' })
    }
  }

  if (code) {
    // Claim the code first, so two people can't use it at once.
    const { data: claimed } = await supabase.from('newpage_codes').update({ used_at: new Date().toISOString(), used_by_email: email }).eq('code', code).is('used_at', null).select('code')
    if (!claimed || !claimed.length) return res.status(400).json({ error: 'That code has already been used.', code: 'used_code' })
    const r = await grantMember({ email, name, source: 'scholarship', access: '4w', sessionsIncluded: 1, welcome: true, startsAt: nextStart() })
    if (r.error) {
      await supabase.from('newpage_codes').update({ used_at: null, used_by_email: null }).eq('code', code)
      return res.status(500).json({ error: 'Something went wrong. Your code hasn’t been used. Please try again.' })
    }
    return res.json({ joined: true, startsAt: r.startsAt, ...(r.created ? { session: await newSession(email) } : {}) })
  }

  try {
    const session = await stripe().checkout.sessions.create(joinSessionParams({ email, name, hours }))
    return res.json({ url: session.url })
  } catch (err) {
    console.error('Checkout failed:', err)
    return res.status(502).json({ error: 'We couldn’t start the payment. Please try again in a minute.' })
  }
}

async function newSession(email) {
  const { data: member } = await supabase.from('newpage_members').select('id').eq('email', email).maybeSingle()
  if (!member) return undefined
  await supabase.from('newpage_members').update({ last_login_at: new Date().toISOString() }).eq('id', member.id)
  return signSession(member.id)
}

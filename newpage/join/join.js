// Joining New Page: pay by card (Stripe) or use a scholarship code.
// Prices shown here are only for display. The server works out what you're charged.
import { nextStart, startDate, startLabel } from '/newpage/start-dates.js'
import { ENROLMENTS_OPEN } from '/newpage/enrolments.js'

const $ = id => document.getElementById(id)
const PRICE = { program: 500, hour: 250, max: 8 }
const S = { hours: 0, code: null, codeOk: false, busy: false, plan: new URL(location.href).searchParams.get('plan') === 'tools' ? 'tools' : 'program' }
const money = n => `$${n.toLocaleString('en-AU')}`
const text = (el, t) => { el.textContent = t }

// The form, or "enrolments are paused" for the four-week program while they are.
function showForm() {
  const open = ENROLMENTS_OPEN || S.plan === 'tools'
  $('paused-screen').hidden = open; $('form-screen').hidden = !open; $('cancel-screen').hidden = true
}

function render() {
  if (S.plan === 'tools') return renderTools()
  const total = S.codeOk ? 0 : PRICE.program + S.hours * PRICE.hour
  const box = $('summary'); box.replaceChildren()
  const row = (l, r, cls) => { const d = document.createElement('div'); d.className = 'sum ' + (cls || ''); const a = document.createElement('span'), b = document.createElement('span'); a.textContent = l; b.textContent = r; d.append(a, b); box.append(d) }
  row('New Page: 4 weeks, with a 60-minute session with a human coach', S.codeOk ? '$0' : money(PRICE.program))
  if (S.hours > 0 && !S.codeOk) row(`${S.hours} extra hour${S.hours === 1 ? '' : 's'} with a human coach`, money(S.hours * PRICE.hour))
  if (S.codeOk) row('Scholarship', 'covered')
  row('Starts', startDate(nextStart()))
  row('Total', money(total), 'total')
  $('j-start').replaceChildren(Object.assign(document.createElement('b'), { textContent: 'Enrolments are open.' }), ` You’ll join the next start: ${startLabel(nextStart())}. Your four weeks run from then.`)
  text($('h-val'), String(S.hours))
  $('h-minus').disabled = S.hours <= 0 || S.codeOk
  $('h-plus').disabled = S.hours >= PRICE.max || S.codeOk
  text($('j-submit'), S.busy ? 'One moment…' : S.codeOk ? 'Join with my scholarship' : `Pay ${money(total)} and enrol`)
  $('j-submit').disabled = S.busy
}

// The $25-a-month plan: no extra hours, no scholarship codes, renews monthly.
function renderTools() {
  document.querySelector('#form-screen .note').textContent = 'join'
  document.querySelector('#form-screen h1').replaceChildren('Start ', Object.assign(document.createElement('span'), { className: 'hl', textContent: 'Skaiy and the tools' }))
  document.querySelector('#form-screen .lead').textContent = 'Skaiy the AI Coach, the Compass, the resume and cover letter writers, your planner and notes. $25 a month, cancel any time.'
  $('j-start').hidden = true
  $('hours-field').hidden = true; $('j-code').closest('.field').hidden = true
  const box = $('summary'); box.replaceChildren()
  const row = (l, r, cls) => { const d = document.createElement('div'); d.className = 'sum ' + (cls || ''); const a = document.createElement('span'), b = document.createElement('span'); a.textContent = l; b.textContent = r; d.append(a, b); box.append(d) }
  row('Skaiy and the tools, monthly', '$25 / month')
  row('Today', '$25', 'total')
  text($('j-submit'), S.busy ? 'One moment…' : 'Pay $25 and start')
  $('j-submit').disabled = S.busy
  text($('j-fine'), 'Pay by card on the next page. Renews each month at $25 until you cancel, which you can do any time from the app. You keep access to the end of the month you’ve paid for. Each month includes 300 messages to Skaiy, 3 resumes, 150 tailored resumes and 100 cover letters. Coaching, not therapy. For people 18 and over.')
}

async function post(body) {
  const res = await fetch('/api/newpage/checkout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) { const e = new Error(data.error || 'Something went wrong. Please try again.'); e.code = data.code; throw e }
  return data
}

$('h-minus').addEventListener('click', () => { S.hours = Math.max(0, S.hours - 1); render() })
$('h-plus').addEventListener('click', () => { S.hours = Math.min(PRICE.max, S.hours + 1); render() })

$('code-apply').addEventListener('click', async () => {
  const code = $('j-code').value.trim()
  const msg = $('code-msg')
  if (!code) { S.codeOk = false; S.code = null; text(msg, ''); render(); return }
  try {
    const q = await post({ action: 'quote', hours: 0, code })
    S.codeOk = !!q.scholarship; S.code = code; S.hours = 0
    text(msg, 'Scholarship applied. Your four weeks and your session with a human coach are covered.')
    msg.style.color = '#1d6b3a'
  } catch (e) { S.codeOk = false; S.code = null; text(msg, e.message); msg.style.color = '#B3261E' }
  render()
})

$('join-form').addEventListener('submit', async e => {
  e.preventDefault()
  const err = $('j-error'); err.hidden = true
  const name = $('j-name').value.trim(), email = $('j-email').value.trim()
  if (!name) { text(err, 'Add your name.'); err.hidden = false; $('j-name').focus(); return }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { text(err, 'Add the email you want to use for New Page.'); err.hidden = false; $('j-email').focus(); return }
  S.busy = true; render()
  try {
    const d = await post({ action: 'start', plan: S.plan, name, email, hours: S.plan === 'tools' ? 0 : S.hours, code: S.plan !== 'tools' && S.codeOk ? S.code : undefined, website: $('j-website').value })
    if (d.joined) { showDone({ scholarship: true, email, session: d.session, startsAt: d.startsAt }); return }
    if (d.url) { location.href = d.url; return }
    throw new Error('Something went wrong. Please try again.')
  } catch (e2) { text(err, e2.message); err.hidden = false }
  S.busy = false; render()
})

function signIn(session) { try { localStorage.setItem('np_app_session', session); return true } catch { return false } }

// The thank-you screen. If we can sign them in, the button takes them straight into the app.
function showDone({ scholarship = false, email = '', session = null, checking = false, problem = '', plan = S.plan, startsAt = null } = {}) {
  $('paused-screen').hidden = true; $('form-screen').hidden = true; $('cancel-screen').hidden = true; $('done-screen').hidden = false
  const signedIn = session ? signIn(session) : false
  const start = startsAt ? new Date(startsAt).getTime() : null
  const soon = plan !== 'tools' && start > Date.now()
  text($('done-title'), checking ? 'Thanks. One moment…' : plan === 'tools' ? 'You’re in. Welcome to Skaiy and the tools.' : 'You’re in. Welcome to New Page.')
  text($('done-text'), problem || ((checking ? 'We’re confirming your payment.'
    : scholarship ? 'Your scholarship is confirmed, and you’re signed in.'
      : 'Your payment went through' + (signedIn ? ', and you’re signed in.' : '.')) + (soon && !checking ? ` Your four weeks start on ${startLabel(start)}.` : '')))
  const next = $('done-next'); next.replaceChildren()
  if (!checking && !problem) {
    const steps = plan === 'tools' ? [
      signedIn ? 'Tap the button below to open New Page.' : `Open the welcome email we’ve sent${email ? ' to ' + email : ''}. Its button signs you straight in.`,
      'Do the 2-minute check-in under Me, so Skaiy knows where you’re starting from.',
      'Say hello to Skaiy in the Coach tab, then look in Tools for the Compass and the writers.'
    ] : [
      signedIn ? 'Tap the button below to open your New Page.' : `Open the welcome email we’ve sent${email ? ' to ' + email : ''}. Its button signs you straight in. (Check your junk folder if it’s not there in a few minutes.)`,
      soon ? `Do your 2-minute check-in, or look through your plan if you’ve taken the quiz. Skaiy and the tools are open now, and week one begins on ${startDate(start)}.` : 'Do your 2-minute check-in, or open Today if you’ve taken the quiz. That’s your plan for the four weeks.',
      'Book your 60-minute session with a human coach in week 2 or 3, under Tools.'
    ]
    steps.forEach(t => { const li = document.createElement('li'); li.textContent = t; next.append(li) })
  }
  const go = $('done-go'); go.hidden = !!checking
  go.textContent = signedIn ? 'Open New Page' : 'Sign in to New Page'
  go.setAttribute('href', signedIn ? '/newpage/app#today' : '/newpage/app')
  window.scrollTo({ top: 0 })
}

async function claim(sid) {
  showDone({ checking: true })
  for (let i = 0; i < 4; i++) {
    try {
      const d = await post({ action: 'claim', sid })
      showDone({ email: d.email, session: d.session, plan: d.plan, startsAt: d.startsAt }); return
    } catch (e) {
      if (e.code !== 'not_paid') { showDone({ problem: e.message }); return }
      await new Promise(r => setTimeout(r, 2500))
    }
  }
  showDone({ problem: 'Your payment is still being confirmed. Your welcome email will arrive in a few minutes with a link to sign in.' })
}

const q = new URLSearchParams(location.search)
if (q.get('done')) { const sid = q.get('sid'); history.replaceState(null, '', location.pathname); sid ? claim(sid) : showDone() }
else if (q.get('cancelled')) { $('paused-screen').hidden = true; $('cancel-screen').hidden = false }
else showForm()
$('cancel-back').addEventListener('click', showForm)
const pre = q.get('code'); if (pre && ENROLMENTS_OPEN) { $('j-code').value = pre; $('code-apply').click() }
render()

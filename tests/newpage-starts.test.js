import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
process.env.SUPABASE_URL ||= 'http://supabase.test'
process.env.SUPABASE_SERVICE_KEY ||= 'k'
process.env.SUPABASE_ANON_KEY ||= 'k'
process.env.JWT_SECRET ||= 'x'
process.env.NEXT_PUBLIC_URL ||= 'https://example.org'

const { START, upcomingStarts, nextStart, startLabel, startDate } = await import('../newpage/start-dates.js')
const { joinDates, DAY } = await import('../lib/newpage-members.js')
const { programPosition, buildMe } = await import('../lib/newpage-app.js')
const { coachSystem } = await import('../lib/newpage-coach.js')
const { dueProgramEmail, buildProgramEmail } = await import('../lib/newpage-program-mail.js')
const { memberWelcomeEmail, launchEmail } = await import('../lib/newpage-emails.js')
const { joinSessionParams, setStripe } = await import('../lib/newpage-stripe.js')
const { applyCheckout, paidStart } = await import('../lib/newpage-payments.js')
const checkout = (await import('../api/newpage/checkout.js')).default

const FIRST = Date.parse('2027-01-08T23:00:00Z') // Saturday 9 January 2027, 10am Sydney
const DEC = Date.parse('2026-12-29T02:00:00Z')

test('starts are every second Saturday at 10am in Sydney, from January, across daylight saving', () => {
  const starts = upcomingStarts(20, DEC)
  assert.equal(starts[0], FIRST)
  const f = new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Sydney', weekday: 'long', hour: 'numeric', minute: '2-digit', hourCycle: 'h23' })
  for (const [i, s] of starts.entries()) {
    const p = Object.fromEntries(f.formatToParts(new Date(s)).map(x => [x.type, x.value]))
    assert.deepEqual([p.weekday, p.hour, p.minute], ['Saturday', '10', '00'], new Date(s).toISOString())
    if (i) assert.equal(Math.round((s - starts[i - 1]) / DAY), 14)
  }
  assert.equal(new Date(starts[7]).toISOString(), '2027-04-17T00:00:00.000Z', 'after daylight saving ends, 10am is an hour later in UTC')
  assert.equal(startLabel(FIRST), 'Saturday 9 January at 10am, Sydney time')
  assert.equal(START.everyDays, 14)
})

test('joining up to the minute before gets that start; from 10am it is the next one', () => {
  assert.equal(nextStart(FIRST - 1), FIRST)
  assert.equal(startDate(nextStart(FIRST)), 'Saturday 23 January')
  assert.equal(startDate(nextStart(Date.parse('2027-07-01T00:00:00Z'))), 'Saturday 10 July')
})

test('a new member gets four weeks from their start; someone midway keeps their place', () => {
  const d = joinDates(FIRST, null, DEC)
  assert.deepEqual([d.plan_started_at, d.access_until], [new Date(FIRST).toISOString(), new Date(FIRST + 28 * DAY).toISOString()])
  const began = new Date(DEC - 10 * DAY).toISOString()
  const midway = joinDates(FIRST, { status: 'active', source: 'purchase', plan_started_at: began, access_until: new Date(DEC + 18 * DAY).toISOString() }, DEC)
  assert.deepEqual([midway.midway, midway.plan_started_at, midway.access_until], [true, began, new Date(FIRST + 28 * DAY).toISOString()])
  const back = joinDates(FIRST, { status: 'ended', source: 'purchase', plan_started_at: new Date(DEC - 90 * DAY).toISOString(), access_until: new Date(DEC - 60 * DAY).toISOString() }, DEC)
  assert.deepEqual([back.midway, back.plan_started_at], [false, new Date(FIRST).toISOString()])
  const tools = joinDates(FIRST, { status: 'active', source: 'tools', plan_started_at: began, access_until: new Date(DEC + 20 * DAY).toISOString() }, DEC)
  assert.equal(tools.plan_started_at, new Date(FIRST).toISOString(), 'a tools member who joins the program starts with the group')
})

test('a buyer gets the start they were shown, or the next one if that is missing, junk or long gone', () => {
  const p = joinSessionParams({ email: 'a@b.co', name: 'Sam', hours: 0, startsAt: FIRST })
  assert.equal(p.metadata.starts, new Date(FIRST).toISOString())
  assert.match(p.line_items[0].price_data.product_data.name, /starting Saturday 9 January/)
  assert.equal(paidStart(p.metadata.starts, FIRST - DAY), FIRST)
  assert.equal(paidStart(p.metadata.starts, FIRST + 60e3), FIRST, 'paid as it began')
  for (const bad of [undefined, '', 'soon', '2031-01-01T00:00:00Z']) assert.equal(paidStart(bad, DEC), FIRST, String(bad))
  assert.equal(startDate(paidStart(p.metadata.starts, FIRST + 5 * DAY)), 'Saturday 23 January')
})

test('days change at midnight in Sydney, and nothing counts before the start', () => {
  const at = iso => programPosition(new Date(FIRST).toISOString(), Date.parse(iso))
  assert.deepEqual([at('2027-01-05T00:00:00Z').started, at('2027-01-05T00:00:00Z').day], [false, 1])
  assert.equal(at('2027-01-08T23:00:00Z').started, true)
  assert.equal(at('2027-01-15T12:59:00Z').week, 1, '11:59pm Friday')
  assert.equal(at('2027-01-15T13:01:00Z').week, 2, 'just after midnight on the second Saturday')
})

test('before the start, the app and Skaiy both know when it begins', () => {
  const member = { id: 'm', email: 'a@b.co', name: 'Sam', source: 'purchase', quadrant: 'launch', plan_started_at: new Date(FIRST).toISOString() }
  const none = { progress: [], tasks: [], goals: [], checkins: [], memory: [], messages: [] }
  const me = buildMe({ member, ...none, now: DEC })
  assert.deepEqual([me.program.started, me.program.startsAt], [false, new Date(FIRST).toISOString()])
  const sys = coachSystem({ member, tasks: [], memory: [], now: DEC })
  assert.ok(/have not started yet. They start on Saturday 9 January at 10am/.test(sys) && !/They are on day/.test(sys) && !/This week's tasks/.test(sys))
  const on = coachSystem({ member, tasks: [], memory: [], now: FIRST + 3600e3 })
  assert.ok(/They are on day 1, week 1 of 4/.test(on) && !/have not started yet/.test(on))
})

test('the start email goes out on the morning they start, once, and nothing goes before it', () => {
  const member = { status: 'active', source: 'purchase', quadrant: 'launch', name: 'Jo Park', plan_started_at: new Date(FIRST).toISOString(), access_until: new Date(FIRST + 28 * DAY).toISOString(), last_login_at: new Date(DEC).toISOString() }
  const cron = d => Date.parse(`2027-01-${String(d).padStart(2, '0')}T21:15:00Z`) // 8:15am the next day in Sydney
  const due = (d, sent = [], extra = {}) => dueProgramEmail({ member: { ...member, ...extra }, now: cron(d), sent, sessionsRemaining: 1 })
  assert.equal(due(7), null, 'the day before')
  assert.equal(due(8)?.key, 'start')
  assert.equal(due(8, [{ kind: 'start', sent_at: new Date(cron(8)).toISOString() }]), null)
  const sent = [{ kind: 'start', sent_at: new Date(cron(8)).toISOString() }]
  assert.equal(due(11, sent), null, 'signing in before the start is not "gone quiet"')
  assert.equal(due(15, sent, { last_login_at: new Date(cron(14)).toISOString() })?.key, 'week-2', 'week 2 goes out on the Saturday it starts')
  const again = [{ kind: 'week-2', sent_at: '2026-10-01T00:00:00Z' }, { kind: 'renew', sent_at: '2026-10-20T00:00:00Z' }]
  assert.equal(due(15, again, { last_login_at: new Date(cron(14)).toISOString() })?.key, 'week-2', 'someone who joined again gets the nudges again')
  const mail = buildProgramEmail({ kind: 'start', key: 'start' }, { member })
  assert.ok(mail.html.includes('start today at 10am, Sydney time') && !/\{\w+\}/.test(mail.html))
})

test('the welcome and launch emails say when it starts', () => {
  const soon = memberWelcomeEmail({ name: 'Sam', hasPlan: true, startsAt: new Date(FIRST).toISOString(), now: DEC })
  assert.ok(soon.html.includes('Saturday 9 January at 10am, Sydney time') && !soon.html.includes('start today'))
  assert.ok(memberWelcomeEmail({ name: 'Sam', now: DEC }).html.includes('your four weeks start today'), 'access given by hand starts straight away')
  assert.ok(launchEmail({ name: 'Jo', now: DEC }).html.includes('Saturday 9 January at 10am, Sydney time'))
})

// ── Paying ─────────────────────────────────────────────────────
const res = () => ({ code: 200, status(c) { this.code = c; return this }, json(b) { this.body = b; return this }, setHeader() { return this }, end() { return this } })
const req = body => ({ method: 'POST', headers: {}, socket: { remoteAddress: '10.0.0.' + Math.floor(Math.random() * 250) }, body })
const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
async function withDb(handle, fn) {
  const real = globalThis.fetch, err = console.error
  globalThis.fetch = async (url, init = {}) => handle(new URL(typeof url === 'string' ? url : url.url), init)
  console.error = () => {}
  try { return await fn() } finally { globalThis.fetch = real; console.error = err }
}

test('nobody is sent to pay while the database can’t be reached', async () => {
  let sessions = 0
  setStripe({ checkout: { sessions: { create: async () => { sessions++; return { url: 'https://pay.test' } } } } })
  for (const plan of ['tools']) {
    const r = await withDb(() => reply(401, { message: 'Invalid API key' }), async () => { const r = res(); await checkout(req({ action: 'start', plan, name: 'Sam', email: 'a@b.co', hours: 0 }), r); return r })
    assert.deepEqual([r.code, r.body.code], [503, 'not_ready'], plan)
    assert.match(r.body.error, /haven’t taken any payment/)
  }
  assert.equal(sessions, 0)
  const ok = await withDb(() => reply(200, []), async () => { const r = res(); await checkout(req({ action: 'start', plan: 'tools', name: 'Sam', email: 'a@b.co', hours: 0 }), r); return r })
  assert.equal(ok.body.url, 'https://pay.test')
  setStripe(null)
})

test('enrolments are paused: nobody can start paying or use a code, and the pages say so', async () => {
  let sessions = 0, calls = 0
  setStripe({ checkout: { sessions: { create: async () => { sessions++; return { url: 'https://pay.test' } } } } })
  for (const body of [{ action: 'start' }, { action: 'start', plan: 'program' }, { action: 'start', plan: 'other' }, { action: 'start', code: 'NP-1A2B-3C4D-5E6F' }, { action: 'quote', code: 'NP-1A2B-3C4D-5E6F' }]) {
    const r = await withDb(() => { calls++; return reply(200, []) }, async () => { const r = res(); await checkout(req({ name: 'Sam', email: 'a@b.co', hours: 0, ...body }), r); return r })
    assert.deepEqual([r.code, r.body.code, r.body.url, r.body.joined], [403, 'paused', undefined, undefined], JSON.stringify(body))
  }
  assert.deepEqual([sessions, calls], [0, 0])
  setStripe(null)
  const read = f => readFileSync(f, 'utf8')
  const page = read('newpage/program/index.html')
  assert.ok(page.includes('Enrolments are paused') && !/newpage\/join|Enrol now|Enrolments are open/.test(page))
  assert.match(read('newpage/join/index.html'), /id="form-screen" hidden/)
  assert.match(read('newpage/quiz.js'), /programOpen: ENROLMENTS_OPEN/)
})

test('a paid join is saved with the start date they paid for, and access for four weeks from then', async () => {
  const start = nextStart()
  let saved = null
  await withDb((url, init) => {
    const table = url.pathname.split('/').pop(), method = init.method || 'GET'
    if (table === 'newpage_members' && method === 'POST') { saved = JSON.parse(init.body); return reply(201, null) }
    if (table === 'newpage_payments' && method === 'POST') return reply(201, [{ id: 'p1' }])
    return reply(200, [])
  }, () => applyCheckout({ id: 'cs_test_1', payment_status: 'paid', amount_total: 50000, metadata: joinSessionParams({ email: 'a@b.co', name: 'Sam', hours: 0, startsAt: start }).metadata }))
  assert.ok(saved, 'a member was created')
  assert.equal(saved.plan_started_at, new Date(start).toISOString())
  assert.equal(saved.access_until, new Date(start + 28 * DAY).toISOString())
})

test('nothing in New Page names the coach: it is always "a human coach"', () => {
  const walk = d => readdirSync(d, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(`${d}/${e.name}`) : [`${d}/${e.name}`]))
  const files = [...walk('newpage'), ...walk('api/newpage'), ...readdirSync('lib').filter(f => f.startsWith('newpage')).map(f => `lib/${f}`)].filter(f => /\.(js|html|css|py)$/.test(f))
  for (const f of files) {
    // The web address and the stored value for "a task the coach added" stay.
    const s = readFileSync(f, 'utf8').replace(/vikashan\.(org|com\.au)/g, '').replace(/'vik'|\bvik:/g, '')
    assert.ok(!/\bvik(ashan)?\b/i.test(s), `${f}: ${s.match(/.{0,40}\bvik(ashan)?\b.{0,40}/i)?.[0]}`)
  }
})

test('New Page only links to the domain we own', () => {
  const walk = d => readdirSync(d, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(`${d}/${e.name}`) : [`${d}/${e.name}`]))
  const files = [...walk('newpage'), ...walk('api/newpage'), ...readdirSync('lib').filter(f => f.startsWith('newpage')).map(f => `lib/${f}`)].filter(f => /\.(js|html|css|py)$/.test(f))
  for (const f of files) assert.ok(!/vikashan\.com\.au/.test(readFileSync(f, 'utf8')), f)
})

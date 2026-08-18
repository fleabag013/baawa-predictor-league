import { chromium } from 'playwright'

// Seed a fake Supabase session so PROTECTED routes actually RENDER rather than
// bouncing to /login. The previous smoke test only asserted the redirect, which
// is precisely why a ReferenceError inside Dashboard shipped to production.
const session = {
  access_token: 'fake', token_type: 'bearer', expires_in: 3600,
  expires_at: Math.floor(Date.now() / 1000) + 36000,
  refresh_token: 'fake',
  user: { id: '00000000-0000-0000-0000-000000000001', aud: 'authenticated',
          role: 'authenticated', email: 't@bpl.internal', user_metadata: {} },
}

const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' })
const ctx = await b.newContext()
await ctx.addInitScript(([key, value]) => {
  try { window.localStorage.setItem(key, value) } catch { /* private mode */ }
}, ['sb-placeholder-auth-token', JSON.stringify(session)])

const page = await ctx.newPage()
const errors = []
page.on('pageerror', e => errors.push(e.message))

const routes = ['/', '/login', '/signup', '/rules', '/dashboard', '/predictions',
                '/picks-left', '/leaderboard', '/fixtures', '/table', '/sidelines',
                '/payment', '/admin', '/player/00000000-0000-0000-0000-000000000001']

let bad = 0
for (const r of routes) {
  errors.length = 0
  await page.goto('http://localhost:4190' + r, { waitUntil: 'networkidle' })
  await page.waitForTimeout(400)
  const text = (await page.textContent('body') ?? '').trim()
  // A rendered page always has the footer; a crashed one has nothing at all.
  const rendered = text.length > 40
  const ok = rendered && errors.length === 0
  if (!ok) bad++
  console.log(`  ${ok ? 'OK  ' : 'FAIL'} ${r.padEnd(46)} chars:${String(text.length).padStart(5)}  ${errors[0] ?? ''}`)
}
// ── the unpaid journey ───────────────────────────────────────────────────────
//
// A rendering check is not enough for /payment. It rendered perfectly well while
// telling every unpaid player "You're paid up" and hiding the UPI details behind
// the wrong branch, which left new players in a loop between the gate and this
// page. hasPaid fails closed to false when the backend is unreachable, as it is
// here, so the unpaid branch is what must appear.
await page.goto('http://localhost:4190/payment', { waitUntil: 'networkidle' })
// Polled, not a fixed wait. Against an unreachable backend supabase-js retries
// and the paid check only settles when its 6s timeout fires, so a 600ms wait
// caught the spinner and reported a false failure. In production this resolves
// in a few hundred milliseconds; the generous ceiling is for this environment.
await page.waitForFunction(
  () => (document.body.innerText ?? '').length > 300,
  null, { timeout: 15000 },
).catch(() => {})
const pay = (await page.textContent('body') ?? '')
const journeyChecks = [
  ['shows how to pay',      /Scan to pay|pay by UPI ID/i.test(pay)],
  ['not falsely paid up',  !/You.{0,3}re paid up/i.test(pay)],
]
for (const [what, ok] of journeyChecks) {
  if (!ok) bad++
  console.log(`  ${ok ? 'OK  ' : 'FAIL'} /payment ${what}`)
}

await b.close()
console.log(bad === 0 ? '\n  every route renders, zero uncaught errors' : `\n  ${bad} check(s) failed`)
if (bad > 0) process.exitCode = 1

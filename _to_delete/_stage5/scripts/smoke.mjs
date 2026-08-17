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
                '/picks-left', '/leaderboard', '/fixtures', '/sidelines',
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
await b.close()
console.log(bad === 0 ? '\n  every route renders, zero uncaught errors' : `\n  ${bad} route(s) broken`)

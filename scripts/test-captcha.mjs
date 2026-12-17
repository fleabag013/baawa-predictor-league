/**
 * The human check on login and signup.
 *
 * What matters is less "does a token get sent" than "can this lock the league
 * out". So: no site key, a blocked script, a slow answer, a spent token.
 * Cloudflare and Supabase are both stubbed; nothing here leaves the machine.
 */
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build, preview } from 'vite'
import { chromium } from 'playwright'

let bad = 0
const ok = (what, cond, extra = '') => {
  if (!cond) bad++
  console.log(`  ${cond ? 'OK  ' : 'FAIL'} ${what}${cond ? '' : `  ${extra}`}`)
}

process.env.VITE_SUPABASE_URL = 'https://placeholder.supabase.co'
process.env.VITE_SUPABASE_ANON_KEY = 'placeholder-anon-key'

async function serve(siteKey, port) {
  // Set, even when empty, so a real key in .env cannot leak into the test.
  process.env.VITE_TURNSTILE_SITE_KEY = siteKey
  const outDir = mkdtempSync(join(tmpdir(), 'bpl-captcha-'))
  await build({ logLevel: 'error', build: { outDir, emptyOutDir: true } })
  const server = await preview({ logLevel: 'error', build: { outDir }, preview: { port, strictPort: true } })
  return { url: `http://localhost:${port}`, close: async () => { await server.close(); rmSync(outDir, { recursive: true, force: true }) } }
}

// Hands out tok-1, tok-2, ... after `delay` ms, as the real one does on render and reset.
const fakeTurnstile = delay => `
  window.__t = { renders: [], resets: 0, removes: 0, n: 0 };
  const go = o => setTimeout(() => o.callback('tok-' + (++window.__t.n)), ${delay});
  window.turnstile = {
    render: (el, o) => { window.__t.renders.push({ sitekey: o.sitekey, appearance: o.appearance, theme: o.theme }); window.__t.o = o; go(o); return 'w1' },
    reset: () => { window.__t.resets++; go(window.__t.o) },
    remove: () => { window.__t.removes++ },
  };`

const USER = { id: '00000000-0000-0000-0000-000000000001', aud: 'authenticated', role: 'authenticated', email: 't@bpl.internal', user_metadata: {} }
const SESSION = { access_token: 'fake', token_type: 'bearer', expires_in: 3600, refresh_token: 'fake', user: USER }
const refuse = (status, code, msg) => ({ status, json: { code, error_code: code, msg, message: msg } })

const exe = '/opt/pw-browsers/chromium'
const browser = await chromium.launch(existsSync(exe) ? { executablePath: exe } : {})

async function visit(base, path, { delay = 0, block = false, replies = [], signups = true } = {}) {
  const ctx = await browser.newContext({ serviceWorkers: 'block' })
  const seen = { auth: [], script: 0, errors: [] }
  await ctx.route(/challenges\.cloudflare\.com/, r => {
    seen.script++
    return block ? r.abort() : r.fulfill({ contentType: 'text/javascript', body: fakeTurnstile(delay) })
  })
  await ctx.route(/placeholder\.supabase\.co/, r => {
    const u = new URL(r.request().url())
    if (/\/auth\/v1\/(token|signup)$/.test(u.pathname)) {
      const body = r.request().postDataJSON()
      seen.auth.push({ path: u.pathname, token: body?.gotrue_meta_security?.captcha_token })
      return r.fulfill(replies[seen.auth.length - 1] ?? { json: SESSION })
    }
    if (u.pathname.endsWith('/auth/v1/user')) return r.fulfill({ json: USER })
    if (u.pathname.endsWith('/rpc/login_email')) return r.fulfill({ json: 't@bpl.internal' })
    if (u.pathname.endsWith('/rpc/signups_open')) return r.fulfill({ json: signups })
    if (u.pathname.endsWith('/rpc/username_available')) return r.fulfill({ json: true })
    return r.fulfill({ json: [] })
  })
  const page = await ctx.newPage()
  page.on('pageerror', e => seen.errors.push(e.message))
  await page.goto(base + path, { waitUntil: 'load' })
  return { page, seen, done: () => ctx.close() }
}

async function typePin(page, pin) {
  await page.locator('form input:not([placeholder="Username"])').first().click()
  await page.keyboard.type(pin)
}
async function login(page, pin = '123456') {
  await page.getByPlaceholder('Username').fill('tester')
  await typePin(page, pin)
  await page.getByRole('button', { name: 'Sign in' }).click()
}
const until = async (f, ms = 5000) => { const end = Date.now() + ms; while (!(await f()) && Date.now() < end) await new Promise(r => setTimeout(r, 50)); return f() }
const left = page => until(() => !page.url().includes('/login') && !page.url().includes('/signup'))

// ── no site key: exactly the app as it was ──────────────────────────────────
const off = await serve('', 4191)
{
  const { page, seen, done } = await visit(off.url, '/login')
  await login(page)
  ok('no key: login works', await left(page))
  ok('no key: Cloudflare is never contacted', seen.script === 0)
  ok('no key: no token is sent', seen.auth[0]?.token === undefined)
  ok('no key: no errors', seen.errors.length === 0, seen.errors[0])
  await done()
}
await off.close()

const on = await serve('test-site-key', 4192)

// ── the ordinary case ───────────────────────────────────────────────────────
{
  const { page, seen, done } = await visit(on.url, '/login')
  await until(() => page.evaluate(() => window.__t?.n === 1))
  const r = await page.evaluate(() => window.__t.renders)
  ok('widget renders once, with our key, hidden unless needed',
     r.length === 1 && r[0].sitekey === 'test-site-key' && r[0].appearance === 'interaction-only', JSON.stringify(r))
  await login(page)
  ok('login works', await left(page))
  ok('the token reaches Supabase', seen.auth[0]?.token === 'tok-1', JSON.stringify(seen.auth))
  ok('no errors', seen.errors.length === 0, seen.errors[0])
  await done()
}

// ── a wrong PIN must not burn the second try ────────────────────────────────
{
  const { page, seen, done } = await visit(on.url, '/login',
    { replies: [refuse(400, 'invalid_credentials', 'Invalid login credentials')] })
  await login(page, '000000')
  ok('wrong PIN still says so', await until(() => page.getByText('Wrong username or PIN.').isVisible()))
  await typePin(page, '123456')
  await page.getByRole('button', { name: 'Sign in' }).click()
  ok('the second try succeeds', await left(page))
  ok('and it used a NEW token', seen.auth[0]?.token === 'tok-1' && seen.auth[1]?.token === 'tok-2', JSON.stringify(seen.auth))
  await done()
}

// ── Cloudflare slower than the player ───────────────────────────────────────
{
  const { page, seen, done } = await visit(on.url, '/login', { delay: 2500 })
  await login(page)
  await page.waitForTimeout(400)
  ok('slow check: the login waits for it', seen.auth.length === 0)
  ok('slow check: then goes through with a token', await left(page) && seen.auth[0]?.token === 'tok-1', JSON.stringify(seen.auth))
  await done()
}

// ── Cloudflare blocked ──────────────────────────────────────────────────────
{
  const { page, seen, done } = await visit(on.url, '/login', { block: true })
  await login(page)
  ok('blocked script: login is still attempted', await left(page) && seen.auth.length === 1 && seen.auth[0].token === undefined, JSON.stringify(seen.auth))
  await done()
}
{
  const { page, seen, done } = await visit(on.url, '/login',
    { block: true, replies: [refuse(400, 'captcha_failed', 'captcha protection: request disallowed (no captcha_token found)')] })
  await login(page)
  ok('blocked script, CAPTCHA enforced: says it was the check, not the PIN',
     await until(() => page.getByText(/human check did not go through/).isVisible()) && !(await page.getByText(/Wrong username/).isVisible()))
  ok('no errors', seen.errors.length === 0, seen.errors[0])
  await done()
}

// ── rate limited ────────────────────────────────────────────────────────────
{
  const { page, done } = await visit(on.url, '/login',
    { replies: [refuse(429, 'over_request_rate_limit', 'Request rate limit reached')] })
  await login(page)
  ok('rate limited: says wait, not wrong PIN', await until(() => page.getByText(/Too many attempts/).isVisible()))
  await done()
}

// ── signup ──────────────────────────────────────────────────────────────────
{
  const { page, seen, done } = await visit(on.url, '/signup')
  await page.getByPlaceholder('Username').fill('newbie')
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.getByPlaceholder('Full name').fill('New Bie')
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.getByText('Choose a 6-digit PIN').waitFor()
  await typePin(page, '246810')
  ok('signup: no check before the last step', seen.script === 0)
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.getByText('Confirm your PIN').waitFor()
  await typePin(page, '246810')
  await page.getByRole('button', { name: 'Create account' }).click()
  ok('signup works', await left(page))
  ok('signup sends the token', seen.auth[0]?.path.endsWith('/signup') && seen.auth[0]?.token === 'tok-1', JSON.stringify(seen.auth))
  ok('no errors', seen.errors.length === 0, seen.errors[0])
  await done()
}

await on.close()
await browser.close()
console.log(bad === 0 ? '\n  the human check works, and cannot lock anyone out on its own' : `\n  ${bad} check(s) failed`)
process.exit(bad === 0 ? 0 : 1)

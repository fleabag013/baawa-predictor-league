/**
 * Integration test for /api/admin-reset-pin.
 *
 * The endpoint's whole job is authorisation, and its failure modes are the
 * expensive kind: a non-admin resetting somebody's PIN, or one admin resetting
 * another admin's and then signing in as them. Neither is visible in a lint pass
 * or a render check, so the handler is exercised against a stub that speaks just
 * enough GoTrue and PostgREST to answer it.
 *
 *   node scripts/test-reset-pin.mjs
 */

import http from 'node:http'

// ── the stub backend ─────────────────────────────────────────────────────────
//
// Keyed by bearer token so each case can present a different caller.

const PLAYERS = {
  'admin-1':  { id: 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa', username: 'fleabag',  is_admin: true  },
  'admin-2':  { id: 'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb', username: 'cohost',   is_admin: true  },
  'player-1': { id: 'cccccccc-3333-4333-8333-cccccccccccc', username: 'rohan',    is_admin: false },
  'player-2': { id: 'dddddddd-4444-4444-8444-dddddddddddd', username: 'testacct', is_admin: false },
}
const byId = Object.fromEntries(Object.values(PLAYERS).map(p => [p.id, p]))

let passwordSetFor = null

const stub = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://stub')
  const token = (req.headers.authorization ?? '').replace(/^Bearer /, '')
  const json = (code, body) => {
    res.writeHead(code, { 'content-type': 'application/json' })
    res.end(JSON.stringify(body))
  }

  // GoTrue: who is this token
  if (url.pathname === '/auth/v1/user') {
    const who = PLAYERS[token]
    if (!who) return json(401, { message: 'bad jwt' })
    return json(200, { id: who.id, aud: 'authenticated', email: `${who.username}@bpl.internal` })
  }

  // GoTrue admin: set a password
  if (url.pathname.startsWith('/auth/v1/admin/users/')) {
    passwordSetFor = url.pathname.split('/').pop()
    return json(200, { id: passwordSetFor })
  }

  // PostgREST: players lookup
  if (url.pathname === '/rest/v1/players') {
    const filter = url.searchParams.get('id') ?? ''
    const id = filter.replace('eq.', '')
    const row = byId[id]
    return json(200, row ? [row] : [])
  }

  return json(404, { message: `unstubbed ${url.pathname}` })
})

await new Promise(r => stub.listen(0, r))
const port = stub.address().port

process.env.SUPABASE_URL = `http://127.0.0.1:${port}`
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-stub'

const { default: handler } = await import('../api/admin-reset-pin.js')

// ── harness ──────────────────────────────────────────────────────────────────

function call({ method = 'POST', token, body }) {
  const req = {
    method,
    headers: token ? { authorization: `Bearer ${token}` } : {},
    body,
  }
  let status = 0, payload = null
  const res = {
    status(c) { status = c; return this },
    json(b)   { payload = b; return this },
  }
  return handler(req, res).then(() => ({ status, payload }))
}

let failed = 0
function check(name, ok, detail) {
  if (!ok) failed++
  console.log(`  ${ok ? 'OK  ' : 'FAIL'} ${name}${ok ? '' : `  — ${detail ?? ''}`}`)
}

// ── cases ────────────────────────────────────────────────────────────────────

// 1. the happy path
passwordSetFor = null
let r = await call({ token: 'admin-1', body: { playerId: PLAYERS['player-1'].id } })
check('admin resets a player -> 200 with a PIN',
  r.status === 200 && /^[0-9]{6}$/.test(r.payload?.pin ?? ''), JSON.stringify(r))
check('the PIN was actually set on that account',
  passwordSetFor === PLAYERS['player-1'].id, `set for ${passwordSetFor}`)
check('the response names the player, for the admin to pass it on',
  r.payload?.username === 'rohan', JSON.stringify(r.payload))

// 2. PINs must not be predictable — a sequential or fixed PIN would let anyone
//    who saw one reset guess the next.
const pins = new Set()
for (let i = 0; i < 40; i++) {
  const out = await call({ token: 'admin-1', body: { playerId: PLAYERS['player-1'].id } })
  pins.add(out.payload?.pin)
}
check('40 resets produce distinct PINs', pins.size > 35, `only ${pins.size} distinct`)

// 3. a non-admin cannot reset anybody
passwordSetFor = null
r = await call({ token: 'player-1', body: { playerId: PLAYERS['player-2'].id } })
check('non-admin -> 403', r.status === 403, JSON.stringify(r))
check('non-admin changed nothing', passwordSetFor === null, `set for ${passwordSetFor}`)

// 4. THE takeover case. One admin must not be able to reset another admin's PIN
//    and then sign in as them — an admin controls the pot and the payment ticks.
passwordSetFor = null
r = await call({ token: 'admin-1', body: { playerId: PLAYERS['admin-2'].id } })
check('admin resetting ANOTHER admin -> 403', r.status === 403, JSON.stringify(r))
check('no password was set on the other admin', passwordSetFor === null, `set for ${passwordSetFor}`)
check('the refusal explains the way out',
  /demote|dashboard/i.test(r.payload?.error ?? ''), r.payload?.error)

// 5. ...but an admin resetting their OWN PIN is fine
passwordSetFor = null
r = await call({ token: 'admin-1', body: { playerId: PLAYERS['admin-1'].id } })
check('admin resetting their own PIN -> 200', r.status === 200, JSON.stringify(r))

// 6. no token at all
r = await call({ body: { playerId: PLAYERS['player-1'].id } })
check('no bearer token -> 401', r.status === 401, JSON.stringify(r))

// 7. a token the backend rejects
r = await call({ token: 'forged', body: { playerId: PLAYERS['player-1'].id } })
check('unrecognised token -> 401', r.status === 401, JSON.stringify(r))

// 8. a player who does not exist
r = await call({ token: 'admin-1', body: { playerId: 'eeeeeeee-5555-4555-8555-eeeeeeeeeeee' } })
check('unknown player -> 404', r.status === 404, JSON.stringify(r))

// 9. a malformed id must be rejected before it reaches the database
r = await call({ token: 'admin-1', body: { playerId: "'; drop table players; --" } })
check('malformed playerId -> 400', r.status === 400, JSON.stringify(r))

// 10. GET is not a way to reset somebody's PIN
r = await call({ method: 'GET', token: 'admin-1', body: { playerId: PLAYERS['player-1'].id } })
check('GET -> 405', r.status === 405, JSON.stringify(r))

// 11. a JSON string body, as some runtimes deliver it
passwordSetFor = null
r = await call({ token: 'admin-1', body: JSON.stringify({ playerId: PLAYERS['player-1'].id }) })
check('string body is parsed', r.status === 200 && passwordSetFor === PLAYERS['player-1'].id,
  JSON.stringify(r))

stub.close()
console.log(failed === 0
  ? '\n  reset-pin: authorisation holds on every path'
  : `\n  ${failed} check(s) failed`)
process.exitCode = failed === 0 ? 0 : 1

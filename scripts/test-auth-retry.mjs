/**
 * The expired-token retry.
 *
 * Written after a profile page came up blank until it was reloaded: the tab had
 * been open past the token's lifetime, the first queries raced the automatic
 * refresh and lost, and a 401 was indistinguishable from "this player has no
 * data". The retry lives at the fetch layer so no page has to remember.
 */
import { createAuthAwareFetch } from '../src/lib/authFetch.js'

let bad = 0
const ok = (what, cond, extra = '') => {
  if (!cond) bad++
  console.log(`  ${cond ? 'OK  ' : 'FAIL'} ${what}${cond ? '' : `  ${extra}`}`)
}
const res = (status, url = 'https://x.supabase.co/rest/v1/players') => ({ status, url })

// The stub deliberately exposes BOTH methods, and refreshSession() blows up.
// Calling it is the bug this suite now guards: refreshSession() forces a second
// refresh competing with supabase-js's own background loop, they spend the same
// rotating token, and the loser is told it was already used — at which point
// the client clears the session and the player finds themselves at the login
// screen. getSession() refreshes only if the token has actually expired, under
// the lock the background loop already holds.
function clientWith(session, { fail = false, onRefresh = () => {} } = {}) {
  return {
    auth: {
      getSession: async () => {
        onRefresh()
        await new Promise(r => setTimeout(r, 5))
        return fail ? { data: null, error: new Error('refresh token used') }
                    : { data: { session: { access_token: session } }, error: null }
      },
      refreshSession: async () => {
        throw new Error('refreshSession() must not be called — it races the background refresh')
      },
    },
  }
}

// ── the ordinary case ───────────────────────────────────────────────────────
{
  const seen = []
  let call = 0
  const base = async (url, init) => {
    call++
    seen.push(new Headers(init?.headers ?? {}).get('Authorization'))
    return call === 1 ? res(401) : res(200)
  }
  const f = createAuthAwareFetch(() => clientWith('FRESH'), base)
  const r = await f('https://x.supabase.co/rest/v1/players',
                    { headers: { Authorization: 'Bearer STALE' } })
  ok('a 401 is retried and succeeds', r.status === 200 && call === 2, `calls=${call}`)
  ok('the retry carries the NEW token', seen[1] === 'Bearer FRESH', String(seen[1]))
  ok('the first attempt used the old one', seen[0] === 'Bearer STALE')
}

// ── one refresh, however many requests race ─────────────────────────────────
{
  let refreshes = 0, call = 0
  const base = async () => (++call <= 4 ? res(401) : res(200))
  const f = createAuthAwareFetch(
    () => clientWith('FRESH', { onRefresh: () => refreshes++ }), base)
  const out = await Promise.all(Array.from({ length: 4 }, () =>
    f('https://x.supabase.co/rest/v1/players', { headers: {} })))
  ok('four simultaneous 401s all recover', out.every(r => r.status === 200))
  // THE assertion. A refresh token can be spent once; four refreshes means
  // three failures and a player thrown back to the login screen.
  ok('they share ONE refresh', refreshes === 1, `refreshes=${refreshes}`)
}

// ── what must NOT be retried ────────────────────────────────────────────────
{
  let call = 0
  const base = async () => { call++; return res(401, 'https://x.supabase.co/auth/v1/token') }
  const f = createAuthAwareFetch(() => clientWith('FRESH'), base)
  const r = await f('https://x.supabase.co/auth/v1/token', {})
  ok('a failing refresh is not itself retried', call === 1 && r.status === 401, `calls=${call}`)
}
{
  let call = 0
  const base = async () => { call++; return res(401) }
  const f = createAuthAwareFetch(() => clientWith('FRESH'), base)
  const r = await f('https://x.supabase.co/rest/v1/players', {})
  ok('a still-401 second attempt is not retried again', call === 2 && r.status === 401, `calls=${call}`)
}
{
  let call = 0
  const base = async () => { call++; return res(403) }
  const f = createAuthAwareFetch(() => clientWith('FRESH'), base)
  await f('https://x.supabase.co/rest/v1/players', {})
  ok('403 is left alone — that is RLS, not an expired token', call === 1)
}
{
  let call = 0
  const base = async () => { call++; return res(200) }
  const f = createAuthAwareFetch(() => clientWith('FRESH'), base)
  await f('https://x.supabase.co/rest/v1/players', {})
  ok('a successful request never triggers a refresh', call === 1)
}

// ── failure modes ───────────────────────────────────────────────────────────
{
  const base = async () => res(401)
  const f = createAuthAwareFetch(() => clientWith('FRESH', { fail: true }), base)
  const r = await f('https://x.supabase.co/rest/v1/players', {})
  ok('a refresh that fails returns the original 401', r.status === 401)
}
{
  const base = async () => res(401)
  const f = createAuthAwareFetch(() => null, base)
  const r = await f('https://x.supabase.co/rest/v1/players', {})
  ok('no client yet -> the 401 is returned, not a crash', r.status === 401)
}
{
  const throwing = { auth: { getSession: async () => { throw new Error('offline') } } }
  const f = createAuthAwareFetch(() => throwing, async () => res(401))
  const r = await f('https://x.supabase.co/rest/v1/players', {})
  ok('a refresh that throws is caught', r.status === 401)
}

{
  // The regression guard, stated outright: a 401 must go through getSession()
  // and must never call refreshSession(). This is the bug that signed players
  // out between visits.
  let refreshCalls = 0, getCalls = 0
  const client = {
    auth: {
      getSession: async () => { getCalls++; return { data: { session: { access_token: 'new' } }, error: null } },
      refreshSession: async () => { refreshCalls++; return { data: null, error: new Error('used') } },
    },
  }
  let n = 0
  const base = async () => (++n === 1 ? res(401) : res(200))
  const f = createAuthAwareFetch(() => client, base)
  const r = await f('https://x.supabase.co/rest/v1/players', {})
  ok('recovers through getSession', r.status === 200 && getCalls === 1, `get=${getCalls}`)
  ok('never spends a second refresh token', refreshCalls === 0, `refreshSession called ${refreshCalls}x`)
}

console.log(bad === 0 ? '\n  auth retry: one refresh, one retry, and never on /auth/v1/'
                      : `\n  ${bad} check(s) failed`)
if (bad > 0) process.exitCode = 1

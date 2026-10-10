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

// ── the upset card, with data ────────────────────────────────────────────────
//
// Every route check above runs against an unreachable backend, so the
// leaderboard renders its spinner and the upset card is never exercised at all.
// A card that only appears when there IS an upset is exactly the kind of thing
// that ships broken. This stubs PostgREST and asserts the rendered result.
const ctx2 = await b.newContext()
await ctx2.addInitScript(([key, value]) => {
  try { window.localStorage.setItem(key, value) } catch { /* private mode */ }
}, ['sb-placeholder-auth-token', JSON.stringify(session)])

const KICK = new Date(Date.now() + 86_400_000).toISOString()
const STUBS = {
  'leagues': [{ id: 1, slug: 'bpl-1', name: 'Baawa Premier League', sequence: 1,
                first_gw: 1, last_gw: 5, status: 'active',
                starts_at: '2026-08-21', ends_at: '2026-09-20', entry_fee: 500,
                admin_pc: 10, prize_pc: [40, 20, 15, 10, 5] }],
  'standings': [{ player_id: '00000000-0000-0000-0000-000000000001', username: 'flea',
                  full_name: 'Flea', club: 'Arsenal FC', club_crest: null, points: 12,
                  exact_scores: 2, correct_outcomes: 6, joker_points: 0,
                  wildcard_saves: 0, picks_made: 10, rank: 1, ordering: 1 }],
  'league_entries': [{ league_id: 1, player_id: '00000000-0000-0000-0000-000000000001',
                       paid: true, joined_at: '2026-08-20T00:00:00Z' }],
  'rpc/league_pot': [{ entry_fee: 500, paid: 22, entered: 25, pot: 11000 }],
  'matches': [1, 2, 3, 4, 5].map(i => ({
    id: i, league_id: 1, gameweek: 2, home: `Home ${i}`, away: `Away ${i}`,
    home_logo: null, away_logo: null, home_score: null, away_score: null,
    status: 'scheduled', kickoff: KICK, lock_at: KICK,
    odds_home: null, odds_draw: null, odds_away: null })),
  'predictions': [],
  'chips': [],
  'clubs': [],
  'club_form': [],
  'pl_standings': [],
  'players': { id: '00000000-0000-0000-0000-000000000001', username: 'flea',
               full_name: 'Flea', club: 'Arsenal FC', club_crest: null, is_admin: true,
               profile_background: null, pending_delete_at: null },
  'rpc/has_paid_entry': true,
  'gameweek_upsets': [{ gameweek: 1, match_id: 101, home: 'Arsenal FC', away: 'Coventry City',
                        home_logo: null, away_logo: null, home_score: 0, away_score: 2,
                        outcome: 'away', chance_pc: 9, callers: ['tinku', 'monty'],
                        exact_callers: ['monty'], gameweek_complete: true }],
}
await ctx2.route('**/placeholder.supabase.co/**', async route => {
  const path = new URL(route.request().url()).pathname.replace('/rest/v1/', '')
  if (path.startsWith('/auth/v1/user')) {
    return route.fulfill({ json: { id: '00000000-0000-0000-0000-000000000001',
                                   aud: 'authenticated', role: 'authenticated' } })
  }
  const key = Object.keys(STUBS).find(k => path === k)
  if (key) return route.fulfill({ json: STUBS[key] })
  return route.fulfill({ json: [] })
})

const p2 = await ctx2.newPage()
const errors2 = []
p2.on('pageerror', e => errors2.push(e.message))
await p2.goto('http://localhost:4190/leaderboard', { waitUntil: 'networkidle' })
await p2.waitForFunction(
  () => /Upset of the gameweek/i.test(document.body.innerText ?? ''),
  null, { timeout: 15000 },
).catch(() => {})
const lb = (await p2.textContent('body') ?? '')
const upsetChecks = [
  ['card is on the page',        /Upset of the gameweek/i.test(lb)],
  ['names the fixture',          /Arsenal FC/.test(lb) && /Coventry City/.test(lb)],
  ['shows the score',            /0.2/.test(lb)],
  // The market's number, not one the app made up. If this ever disagrees with
  // the odds bar on the fixture the whole card stops being trustworthy.
  ['quotes the market chance',   /9%/.test(lb)],
  ['credits the callers',        /tinku/.test(lb) && /monty/.test(lb)],
  ['singles out the exact call', /had the exact score/i.test(lb)],
  ['standings still render',     /Baawa Premier League/.test(lb)],
  // The split comes from the league row. This league pays five places, so the
  // pot card must show five, priced off the ₹11,000 pot: 40% and 5%.
  ['pot card pays five places',  /5th/.test(lb) && /₹4,400/.test(lb) && /₹550/.test(lb)],
  ['no uncaught errors',         errors2.length === 0],
]
for (const [what, ok] of upsetChecks) {
  if (!ok) bad++
  console.log(`  ${ok ? 'OK  ' : 'FAIL'} /leaderboard ${what}${ok ? '' : '  ' + (errors2[0] ?? '')}`)
}

// ── the dashboard nav grid ───────────────────────────────────────────────────
//
// Eight square tiles, two per row, and Admin taking the ninth slot full-width
// because an odd count would otherwise leave a hole. Counting them is the only
// way to catch a tile lost to a bad conditional — the page renders perfectly
// well with seven.
const pd = await ctx2.newPage()
// A phone, because that is the only width where squareness is the requirement:
// above 560px a square in this column would be 275px tall, so the stylesheet
// swaps the aspect ratio for a fixed height on purpose. Asserting "square" at
// the default 1280px viewport would be testing the wrong breakpoint.
await pd.setViewportSize({ width: 390, height: 900 })
await pd.goto('http://localhost:4190/dashboard', { waitUntil: 'networkidle' })
await pd.waitForFunction(
  () => document.querySelectorAll('.nav-tile').length > 0,
  null, { timeout: 15000 },
).catch(() => {})
const tiles = await pd.$$eval('.nav-tile', els => els.map(e => ({
  label: e.querySelector('.nav-tile-title')?.textContent ?? '',
  href:  e.getAttribute('href'),
  wide:  e.classList.contains('nav-tile-wide'),
  // A square is the entire point of the redesign; a tile that has collapsed to
  // its text height is the failure this catches.
  square: Math.abs(e.clientWidth - e.clientHeight) < 3,
})))
const admin = tiles.find(t => t.label === 'Admin')
// and the other side of that breakpoint: still a row of two, no longer square
await pd.setViewportSize({ width: 1100, height: 900 })
await pd.waitForTimeout(200)
const wide = await pd.$$eval('.nav-tile:not(.nav-tile-wide)', els => els.map(e => ({
  h: Math.round(e.clientHeight), w: Math.round(e.clientWidth),
})))
const tileChecks = [
  ['nine tiles for an admin',   tiles.length === 9],
  ['every one is a link',       tiles.every(t => t.href && t.href !== '#')],
  ['the eight are square',      tiles.filter(t => !t.wide).every(t => t.square)],
  ['admin takes the odd row',   !!admin && admin.wide],
  ['no duplicate destinations', new Set(tiles.map(t => t.href)).size === tiles.length],
  ['desktop caps the height',   wide.length > 0 && wide.every(t => t.h >= 125 && t.h <= 132 && t.w > t.h)],
]
for (const [what, ok] of tileChecks) {
  if (!ok) bad++
  console.log(`  ${ok ? 'OK  ' : 'FAIL'} /dashboard ${what}`)
}

// The card is a garnish; the standings are the page. Migration 0028 has to be
// applied to production for the view to exist at all, so "the view is missing"
// is a real state, not a hypothetical — and it must not take the leaderboard
// down with it. This is why the upsets fetch sits outside the Promise.all.
const ctx3 = await b.newContext()
await ctx3.addInitScript(([key, value]) => {
  try { window.localStorage.setItem(key, value) } catch { /* private mode */ }
}, ['sb-placeholder-auth-token', JSON.stringify(session)])
await ctx3.route('**/placeholder.supabase.co/**', async route => {
  const path = new URL(route.request().url()).pathname.replace('/rest/v1/', '')
  if (path === 'gameweek_upsets') {
    return route.fulfill({ status: 404, json: { code: '42P01', message: 'relation does not exist' } })
  }
  if (path.startsWith('/auth/v1/user')) {
    return route.fulfill({ json: { id: '00000000-0000-0000-0000-000000000001' } })
  }
  const key = Object.keys(STUBS).find(k => path === k)
  return route.fulfill({ json: key ? STUBS[key] : [] })
})
const p3 = await ctx3.newPage()
await p3.goto('http://localhost:4190/leaderboard', { waitUntil: 'networkidle' })
await p3.waitForFunction(
  () => /Baawa Premier League/.test(document.body.innerText ?? ''),
  null, { timeout: 15000 },
).catch(() => {})
const lb3 = (await p3.textContent('body') ?? '')
const degradeChecks = [
  ['survives a missing upsets view', /Baawa Premier League/.test(lb3) && /11,000/.test(lb3)],
  ['and shows no card',             !/Upset of the gameweek/i.test(lb3)],
]
for (const [what, ok] of degradeChecks) {
  if (!ok) bad++
  console.log(`  ${ok ? 'OK  ' : 'FAIL'} /leaderboard ${what}`)
}

// ── the guest view ───────────────────────────────────────────────────────────
//
// No session at all, which is the whole point: a stranger with the link. Two
// things are being checked and the second matters more than the first — that
// the pages render, and that they query the public_* views rather than the
// real ones. A guest reaching `standings` would be reading everybody's legal
// names.
const gctx = await b.newContext()
const asked = []
await gctx.route('**/placeholder.supabase.co/**', route => {
  const path = new URL(route.request().url()).pathname.replace('/rest/v1/', '')
  asked.push(path)
  if (path === 'public_leagues') return route.fulfill({ json: STUBS['leagues'] })
  if (path === 'public_standings') {
    // Deliberately WITHOUT full_name or player_id, as the real view is.
    return route.fulfill({ json: [{ username: 'flea', club: 'Arsenal FC', club_crest: null,
      points: 34, exact_scores: 4, correct_outcomes: 11, joker_points: 6,
      wildcard_saves: 1, picks_made: 10, rank: 1, ordering: 1 }] })
  }
  const key = Object.keys(STUBS).find(k => path === k)
  return route.fulfill({ json: key ? STUBS[key] : [] })
})

const gp = await gctx.newPage()
const gerrors = []
gp.on('pageerror', e => gerrors.push(e.message))
await gp.goto('http://localhost:4190/leaderboard', { waitUntil: 'networkidle' })
await gp.waitForFunction(
  () => /guest/i.test(document.body.innerText ?? ''), null, { timeout: 15000 },
).catch(() => {})
const guestText = (await gp.textContent('body') ?? '')

await gp.goto('http://localhost:4190/table', { waitUntil: 'networkidle' })
await gp.waitForTimeout(600)
const tableText = (await gp.textContent('body') ?? '')

// And the gate everywhere else must be untouched.
await gp.goto('http://localhost:4190/dashboard', { waitUntil: 'networkidle' })
await gp.waitForTimeout(600)
const dashUrl = gp.url()

const guestChecks = [
  ['leaderboard opens signed out',  /Baawa Premier League|guest/i.test(guestText)],
  ['and says it is a guest view',   /viewing/i.test(guestText) && /guest/i.test(guestText)],
  ['reads public_standings',        asked.includes('public_standings')],
  ['never touches real standings', !asked.includes('standings')],
  ['reads public_leagues',          asked.includes('public_leagues')],
  ['never touches real leagues',   !asked.includes('leagues')],
  ['table opens signed out',        tableText.length > 200],
  ['dashboard still redirects',     /\/login/.test(dashUrl)],
  ['no uncaught errors',            gerrors.length === 0],
  // undefined === undefined is true, so a guest row with no player_id matched
  // a guest with no user id and every single row was labelled "you".
  ['nobody is labelled "you"',     !/\byou\b/.test(guestText)],
]
for (const [what, okv] of guestChecks) {
  if (!okv) bad++
  console.log(`  ${okv ? 'OK  ' : 'FAIL'} guest: ${what}${okv ? '' : '  ' + (gerrors[0] ?? '')}`)
}

// ── a season that has ended ──────────────────────────────────────────────────
//
// The failure this covers: when a league completes, the next one becomes
// active and the leaderboard followed it — so the morning after a final,
// everyone opened the app to an empty table and the season they had just
// played was unreachable. The standings were never lost; nothing would show
// them.
const DONE = { id: 1, slug: 'bpl-1', name: 'Early Doors', sequence: 1, first_gw: 1,
               last_gw: 5, status: 'complete', starts_at: '2026-08-21',
               ends_at: '2026-09-20', entry_fee: 500, admin_pc: 10, prize_pc: [50, 25, 15] }
const NEXT = { id: 2, slug: 'bpl-2', name: 'Finding Feet', sequence: 2, first_gw: 6,
               last_gw: 10, status: 'active', starts_at: '2026-09-25',
               ends_at: '2026-10-25', entry_fee: 500, admin_pc: 10, prize_pc: [40, 20, 15, 10, 5] }

const rctx = await b.newContext()
await rctx.addInitScript(([k, v]) => {
  try { window.localStorage.setItem(k, v) } catch { /* private mode */ }
}, ['sb-placeholder-auth-token', JSON.stringify(session)])

const rAsked = []
await rctx.route('**/placeholder.supabase.co/**', route => {
  const url  = new URL(route.request().url())
  const path = url.pathname.replace('/rest/v1/', '')
  rAsked.push(path)
  if (path === 'leagues') return route.fulfill({ json: [DONE, NEXT] })
  // The new league is empty; the finished one has a table.
  if (path === 'standings') {
    const forNew = url.search.includes('league_id=eq.2')
    return route.fulfill({ json: forNew ? [] : STUBS['standings'] })
  }
  if (path === 'rpc/league_payouts') {
    return route.fulfill({ json: [
      { player_id: 'p1', username: 'AD21',   rank: 1, points: 92, share_pc: 50, payout: 6750 },
      { player_id: 'p2', username: 'sekhri', rank: 2, points: 81, share_pc: 25, payout: 3375 },
      { player_id: null, username: '(admin + rounding)', rank: null, points: null,
        share_pc: null, payout: 1350 },
    ] })
  }
  const key = Object.keys(STUBS).find(k => path === k)
  return route.fulfill({ json: key ? STUBS[key] : [] })
})

const rp = await rctx.newPage()
const rerrors = []
rp.on('pageerror', e => rerrors.push(e.message))
await rp.goto('http://localhost:4190/leaderboard', { waitUntil: 'networkidle' })
await rp.waitForFunction(
  () => /Early Doors/.test(document.body.textContent ?? ''), null, { timeout: 15000 },
).catch(() => {})
await rp.waitForTimeout(500)
const overText = (await rp.textContent('body') ?? '')

const overChecks = [
  // The bug, stated as a test: do not land on the empty new season.
  ['falls back to the finished season', /Early Doors/.test(overText)],
  ['and shows its table',               /AD21/.test(overText)],
  ['offers both seasons',               /Finding Feet/.test(overText)],
  ['marks the finished one completed',  /League 1 · Early Doors · Completed/.test(overText)],
  ['numbers the seasons',               /League 2 · Finding Feet/.test(overText)],
  // The picker is a <select> now, not a row of pills. A select stays one
  // control at six seasons; the pills wrapped and shoved the pot card down.
  ['the picker is a dropdown',          (await rp.locator('select').count()) === 1],
  ['with one option per season',        (await rp.locator('select option').count()) === 2],
  ['opened on the finished season',     (await rp.locator('select').inputValue()) === '1'],
  ['shows the payouts',                 /Final payouts/i.test(overText) && /6,750/.test(overText)],
  ['names who was paid what',           /sekhri/.test(overText) && /3,375/.test(overText)],
  ['no uncaught errors',                rerrors.length === 0],
]
for (const [what, okv] of overChecks) {
  if (!okv) bad++
  console.log(`  ${okv ? 'OK  ' : 'FAIL'} season over: ${what}${okv ? '' : '  ' + (rerrors[0] ?? '')}`)
}

// A guest must see the finished table but NOT the money — execute on
// league_payouts is revoked from anon, so asking would fail anyway; the page
// must not ask.
const gctx2 = await b.newContext()
const gAsked = []
await gctx2.route('**/placeholder.supabase.co/**', route => {
  const url  = new URL(route.request().url())
  const path = url.pathname.replace('/rest/v1/', '')
  gAsked.push(path)
  if (path === 'public_leagues') return route.fulfill({ json: [DONE, NEXT] })
  if (path === 'public_standings') {
    const forNew = url.search.includes('league_id=eq.2')
    return route.fulfill({ json: forNew ? [] : [{ username: 'AD21', club: 'Man City',
      club_crest: null, points: 92, exact_scores: 9, correct_outcomes: 24,
      joker_points: 18, wildcard_saves: 2, picks_made: 50, rank: 1, ordering: 1 }] })
  }
  const key = Object.keys(STUBS).find(k => path === k)
  return route.fulfill({ json: key ? STUBS[key] : [] })
})
const gp2 = await gctx2.newPage()
await gp2.goto('http://localhost:4190/leaderboard', { waitUntil: 'networkidle' })
await gp2.waitForFunction(
  () => /Early Doors/.test(document.body.textContent ?? ''), null, { timeout: 15000 },
).catch(() => {})
await gp2.waitForTimeout(500)
const gOver = (await gp2.textContent('body') ?? '')

const guestOverChecks = [
  ['guest sees the finished season',  /Early Doors/.test(gOver) && /AD21/.test(gOver)],
  ['guest never asks for payouts',   !gAsked.some(p => p.includes('league_payouts'))],
  ['and is shown no payouts',        !/Final payouts/i.test(gOver)],
]
for (const [what, okv] of guestOverChecks) {
  if (!okv) bad++
  console.log(`  ${okv ? 'OK  ' : 'FAIL'} season over: ${what}`)
}

// ── the dashboard between seasons ────────────────────────────────────────────
//
// A player who has not joined the new league saw the join card and nothing
// else — no tiles, no leaderboard, no way back to the season they had just
// played. A screen that asks for a decision still has to let you leave it.
const jctx = await b.newContext()
await jctx.addInitScript(([k, v]) => {
  try { window.localStorage.setItem(k, v) } catch { /* private mode */ }
}, ['sb-placeholder-auth-token', JSON.stringify(session)])
await jctx.route('**/placeholder.supabase.co/**', route => {
  const path = new URL(route.request().url()).pathname.replace('/rest/v1/', '')
  if (path === 'leagues') return route.fulfill({ json: [NEXT] })
  // Joined nothing: the new season is open and this player is not in it.
  if (path === 'league_entries') return route.fulfill({ json: [] })
  const key = Object.keys(STUBS).find(k => path === k)
  return route.fulfill({ json: key ? STUBS[key] : [] })
})
const jp = await jctx.newPage()
await jp.goto('http://localhost:4190/dashboard', { waitUntil: 'networkidle' })
await jp.waitForFunction(
  () => /Join this league/i.test(document.body.innerText ?? ''), null, { timeout: 15000 },
).catch(() => {})
await jp.waitForTimeout(400)
const joinText = (await jp.textContent('body') ?? '')
const joinHrefs = await jp.$$eval('a[href]', as => as.map(a => a.getAttribute('href')))

const joinChecks = [
  ['the join card is there',        /Join this league/i.test(joinText)],
  ['and so is the leaderboard',     joinHrefs.includes('/leaderboard')],
  ['and the table',                 joinHrefs.includes('/table')],
  ['and the rules',                 joinHrefs.includes('/rules')],
  ['it points at last season',      /Last season/i.test(joinText)],
]
for (const [what, okv] of joinChecks) {
  if (!okv) bad++
  console.log(`  ${okv ? 'OK  ' : 'FAIL'} between seasons: ${what}`)
}

// ── a season that has merely OPENED ──────────────────────────────────────────
//
// Distinct from the rollover case above. There, the new league was empty and
// falling back to last season was right. Here somebody has joined it — so the
// new season is the right thing to show, and it must appear in the picker.
// The old filter kept only 'active' and 'complete', so a league sitting at
// 'open' was invisible and the page quietly showed last season instead.
const OPEN = { ...NEXT, status: 'open' }
const octx = await b.newContext()
await octx.addInitScript(([k, v]) => {
  try { window.localStorage.setItem(k, v) } catch { /* private mode */ }
}, ['sb-placeholder-auth-token', JSON.stringify(session)])
await octx.route('**/placeholder.supabase.co/**', route => {
  const url  = new URL(route.request().url())
  const path = url.pathname.replace('/rest/v1/', '')
  if (path === 'leagues') return route.fulfill({ json: [DONE, OPEN] })
  if (path === 'standings') {
    const forNew = url.search.includes('league_id=eq.2')
    return route.fulfill({ json: forNew
      ? [{ player_id: 'p9', username: 'newcomer', full_name: null, club: null,
           club_crest: null, points: 0, exact_scores: 0, correct_outcomes: 0,
           joker_points: 0, wildcard_saves: 0, picks_made: 0, rank: 1, ordering: 1 }]
      : STUBS['standings'] })
  }
  const key = Object.keys(STUBS).find(k => path === k)
  return route.fulfill({ json: key ? STUBS[key] : [] })
})
const op = await octx.newPage()
await op.goto('http://localhost:4190/leaderboard', { waitUntil: 'networkidle' })
await op.waitForFunction(
  () => /Finding Feet/.test(document.body.innerText ?? ''), null, { timeout: 15000 },
).catch(() => {})
await op.waitForTimeout(400)
const openText = (await op.textContent('body') ?? '')

const openChecks = [
  ['an open season is shown, not last one', /newcomer/.test(openText)],
  ['and last season is still offered',      /Early Doors/.test(openText)],
  ['no payouts card on an unfinished one', !/Final payouts/i.test(openText)],
]
for (const [what, okv] of openChecks) {
  if (!okv) bad++
  console.log(`  ${okv ? 'OK  ' : 'FAIL'} open season: ${what}`)
}

// ── PIN reset: the new PIN must be where the admin is looking ────────────────
//
// The bug: the PIN opened in a card below the whole roster. With thirty
// players, the admin pressed reset on someone halfway down, saw a green
// "PIN was reset" banner at the top, saw no PIN, and concluded it had failed —
// while the player's old PIN was already dead. So this builds a long roster,
// resets someone near the bottom, and asserts the PIN is ON SCREEN.
const actx = await b.newContext({ viewport: { width: 390, height: 844 } })
await actx.addInitScript(([key, value]) => {
  try { window.localStorage.setItem(key, value) } catch { /* private mode */ }
}, ['sb-placeholder-auth-token', JSON.stringify(session)])
const ROSTER = Array.from({ length: 30 }, (_, i) => ({
  player_id: `00000000-0000-0000-0000-${String(100 + i).padStart(12, '0')}`,
  username: `player${String(i).padStart(2, '0')}`, full_name: '', is_admin: false,
  entry_id: i + 1, joined: true, paid: true, joined_at: '2026-10-01T00:00:00Z',
  created_at: '2026-08-01T00:00:00Z', picks_made: 0, points: 0, pending_delete_at: null,
}))
const resetCalls = []
await actx.route('**/api/admin-reset-pin', async route => {
  resetCalls.push(JSON.parse(route.request().postData() ?? '{}'))
  return route.fulfill({ json: { ok: true, username: 'player25', pin: '482913' } })
})
await actx.route('**/placeholder.supabase.co/**', async route => {
  const path = new URL(route.request().url()).pathname.replace('/rest/v1/', '')
  if (path.startsWith('/auth/v1/user')) {
    return route.fulfill({ json: { id: '00000000-0000-0000-0000-000000000001',
                                   aud: 'authenticated', role: 'authenticated' } })
  }
  if (path === 'rpc/admin_roster') return route.fulfill({ json: ROSTER })
  const key = Object.keys(STUBS).find(k => path === k)
  return route.fulfill({ json: key ? STUBS[key] : [] })
})
const ap = await actx.newPage()
const aerr = []
ap.on('pageerror', e => aerr.push(e.message))
await ap.goto('http://localhost:4190/admin', { waitUntil: 'networkidle' })
await ap.getByText('player25', { exact: true }).first().waitFor({ timeout: 15000 }).catch(() => {})
// One PIN button per player, in roster order.
await ap.getByRole('button', { name: 'PIN', exact: true }).nth(25).click().catch(() => {})
await ap.getByRole('button', { name: /Reset player25.s PIN/ }).click().catch(() => {})
await ap.waitForTimeout(1200)   // the smooth scroll
const pinBox = await ap.getByText('482913', { exact: true }).boundingBox().catch(() => null)
const pinChecks = [
  ['the reset was requested',          resetCalls.length === 1],
  ['for the right player',             resetCalls[0]?.playerId === ROSTER[25].player_id],
  ['the PIN is rendered',              pinBox !== null],
  ['and it is on screen, not below',   !!pinBox && pinBox.y >= 0 && pinBox.y + pinBox.height <= 844],
  ['no uncaught errors',               aerr.length === 0],
]
for (const [what, okv] of pinChecks) {
  if (!okv) bad++
  console.log(`  ${okv ? 'OK  ' : 'FAIL'} PIN reset: ${what}${okv ? '' : '  ' + (aerr[0] ?? '')}`)
}

await b.close()
console.log(bad === 0 ? '\n  every route renders, zero uncaught errors' : `\n  ${bad} check(s) failed`)
if (bad > 0) process.exitCode = 1

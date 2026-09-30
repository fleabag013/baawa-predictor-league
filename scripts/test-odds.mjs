/**
 * The odds maths, on its own.
 *
 * Worth its own runner because the failure mode is silent: a percentage that is
 * one point out, or three that sum to 99, is not an exception — it is a number
 * on the page that a hundred people read as fact.
 */
import { impliedPercents, oddsAge } from '../src/utils/odds.js'
import { median, toOddsRows, creditsFrom } from '../api/_odds.js'

let bad = 0
const ok = (what, cond) => { if (!cond) bad++; console.log(`  ${cond ? 'OK  ' : 'FAIL'} ${what}`) }

// A real Premier League price, margin and all.
const p = impliedPercents(1.80, 3.75, 4.20)
ok('three prices give three percentages', p && [p.home, p.draw, p.away].every(Number.isInteger))
ok('they sum to exactly 100', p.home + p.draw + p.away === 100)
ok('the favourite reads highest', p.home > p.draw && p.home > p.away)

// The margin must actually be removed. Raw 1/price here sums to ~106%, so a
// home reading of 55 would mean it was left in.
ok('the bookmaker margin is stripped out', p.home === 52, `home=${p.home}`)

// Sums to 100 across a wide spread of shapes, including ones that land on
// awkward thirds. This is the assertion that catches a naive Math.round.
let worst = null
for (const [h, d, a] of [
  [1.10, 12.0, 26.0], [2.00, 3.40, 3.60], [3.00, 3.00, 3.00],
  [1.33, 5.00, 9.00], [4.50, 3.60, 1.85], [1.001, 500, 500],
  [2.87, 3.31, 2.59], [1.44, 4.60, 7.00], [6.50, 4.20, 1.53],
]) {
  const r = impliedPercents(h, d, a)
  if (!r || r.home + r.draw + r.away !== 100) worst = [h, d, a, r]
}
ok('every shape sums to 100', worst === null, JSON.stringify(worst))

// Rounding must never reorder them. Largest-remainder is used precisely so the
// second favourite cannot be shown above the favourite.
const near = impliedPercents(2.50, 2.51, 2.52)
ok('near-identical prices keep their order', near.home >= near.draw && near.draw >= near.away)

// Refusals. Anything that is not a usable price returns null so the bar simply
// does not render — no zeros, no NaN%, no dashes.
ok('a missing price -> nothing to draw',  impliedPercents(1.8, null, 4.2) === null)
ok('a 1.00 price -> nothing to draw',     impliedPercents(1.0, 3.75, 4.2) === null)
ok('a negative price -> nothing to draw', impliedPercents(-2, 3.75, 4.2) === null)
ok('a string -> nothing to draw',         impliedPercents('n/a', 3.75, 4.2) === null)
ok('all null -> nothing to draw',         impliedPercents(null, null, null) === null)

// Age labels.
const t = ms => new Date(Date.now() - ms).toISOString()
ok('minutes',       oddsAge(t(25 * 60_000)) === '25m ago')
ok('hours',         oddsAge(t(3 * 3600_000)) === '3h ago')
ok('days',          oddsAge(t(50 * 3600_000)) === '2d ago')
ok('no timestamp',  oddsAge(null) === '')
ok('a future stamp reads as nothing rather than a negative age',
   oddsAge(new Date(Date.now() + 60_000).toISOString()) === '')

// ── the feed mapper ─────────────────────────────────────────────────────────

ok('median of an odd count',  median([1.5, 2.0, 9.9]) === 2.0)
ok('median of an even count', median([2.0, 3.0]) === 2.5)
ok('median of nothing',       median([]) === null)

const evt = (bookmakers) => ({
  home_team: 'Arsenal', away_team: 'Chelsea',
  commence_time: '2026-08-22T14:00:00Z', bookmakers,
})
const book = (key, h, d, a) => ({
  key, markets: [{ key: 'h2h', outcomes: [
    { name: 'Arsenal', price: h }, { name: 'Draw', price: d }, { name: 'Chelsea', price: a },
  ] }],
})

const rows = toOddsRows([evt([book('a', 1.90, 3.60, 4.00),
                              book('b', 1.80, 3.75, 4.20),
                              book('c', 2.00, 3.50, 3.90)])])
ok('one row per event', rows.length === 1)
ok('the median price is taken, not the first', rows[0].home_price === 1.90)
ok('the book count is carried', rows[0].books === 3)
ok('outcomes are read by team name, not by position',
   rows[0].home_price < rows[0].away_price)

// The failure this guards against: a book missing the draw contributing its
// home and away prices anyway, dragging the median toward a price nobody
// actually offered.
const partial = { key: 'd', markets: [{ key: 'h2h', outcomes: [
  { name: 'Arsenal', price: 1.01 }, { name: 'Chelsea', price: 50 },
] }] }
const guarded = toOddsRows([evt([book('a', 1.90, 3.60, 4.00),
                                 book('b', 1.80, 3.75, 4.20),
                                 book('c', 2.00, 3.50, 3.90), partial])])
ok('a book with an incomplete market is ignored entirely',
   guarded[0].books === 3 && guarded[0].home_price === 1.90)

ok('an event no bookmaker has priced is dropped', toOddsRows([evt([])]).length === 0)
ok('an event with no kickoff is dropped',
   toOddsRows([{ home_team: 'A', away_team: 'B', bookmakers: [book('a', 2, 3, 4)] }]).length === 0)
// The feed answers quota problems with a JSON object, not a list. Throwing puts
// it in the logs; returning [] would look like a quiet, successful no-op.
ok('a non-array from the feed throws rather than passing silently', (() => {
  try { toOddsRows({ message: 'Usage quota exceeded' }); return false } catch { return true }
})())

// ── the allowance ───────────────────────────────────────────────────────────
// What the sync records decides whether the next tick spends a credit (0037).
// A wrong number here either burns the allowance or switches odds off.
ok('credits read from the header',            creditsFrom('487', '') === 487)
ok('a header of 0 is 0, not "unknown"',        creditsFrom('0', '') === 0)
ok('an exhausted key with no header reads 0',
   creditsFrom(null, '{"message":"Usage quota has been reached","error_code":"OUT_OF_USAGE_CREDITS"}') === 0)
ok('no header and no clue is unknown, not 0',  creditsFrom(null, 'Bad Gateway') === null)
ok('a garbage header is unknown',              creditsFrom('abc', '') === null)
ok('an empty header is unknown',               creditsFrom('', '') === null)

console.log(bad === 0 ? '\n  odds maths: percentages are honest and always sum to 100'
                      : `\n  ${bad} check(s) failed`)
if (bad > 0) process.exitCode = 1

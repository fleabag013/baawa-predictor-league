/**
 * What the bot actually sends.
 *
 * Written after ten "Fixture moved — check whether it belongs there" messages
 * landed in one minute for a round whose kickoff times had simply been
 * announced. The bug was upstream, in the database, but the second half of the
 * problem was here: the bot had one message for three different situations and
 * no idea how to shut up.
 *
 * fetch is stubbed, so nothing leaves the machine.
 */
process.env.TELEGRAM_BOT_TOKEN = 'test-token'
process.env.TELEGRAM_CHAT_ID   = '-100'

const sent = []
globalThis.fetch = async (url, opts) => {
  sent.push(JSON.parse(opts.body).text)
  return { ok: true, status: 200, text: async () => '' }
}

const { sendAnnouncements } = await import('../api/_telegram.js')

let bad = 0
const ok = (what, cond, extra = '') => {
  if (!cond) bad++
  console.log(`  ${cond ? 'OK  ' : 'FAIL'} ${what}${cond ? '' : `  ${extra}`}`)
}

const move = (n, over = {}) => ({
  match: `Home ${n} v Away ${n}`,
  old_kickoff: '2026-10-31T00:00:00Z',
  new_kickoff: '2026-10-31T15:00:00Z',
  old_gameweek: 9, new_gameweek: 9, league: 'Finding Feet',
  gameweek_changed: false, outlier: false,
  ...over,
})

// ── the flood ───────────────────────────────────────────────────────────────
sent.length = 0
let res = await sendAnnouncements({ schedule: Array.from({ length: 10 }, (_, i) => move(i)) })
ok('ten routine time changes -> one message', sent.length === 1, `got ${sent.length}`)
ok('the digest counts them', /10 kickoff times changed/.test(sent[0] ?? ''))
ok('the digest names every fixture', (sent[0]?.match(/•/g) ?? []).length === 10)
ok('and says nothing needs doing', /no picks were affected/i.test(sent[0] ?? ''))
ok('the summary reports one send', res.sent === 1 && res.failed === 0)

// A couple on their own are still worth reading individually.
sent.length = 0
await sendAnnouncements({ schedule: [move(1), move(2)] })
ok('two changes -> two plain messages', sent.length === 2, `got ${sent.length}`)
ok('neither asks the admin to check anything', !sent.some(t => /check whether/i.test(t)))
ok('each says picks are unaffected', sent.every(t => /picks are unaffected/i.test(t)))

// ── the one that matters ────────────────────────────────────────────────────
sent.length = 0
await sendAnnouncements({
  schedule: [
    ...Array.from({ length: 8 }, (_, i) => move(i)),
    move(99, { gameweek_changed: true, old_gameweek: 9, new_gameweek: 12 }),
  ],
})
ok('a gameweek change is never buried in a digest', sent.length === 2, `got ${sent.length}`)
const gwMsg = sent.find(t => /GW9 → /.test(t))
ok('it is sent on its own', Boolean(gwMsg))
ok('and it says the picks were cleared', /cleared/i.test(gwMsg ?? ''))

// ── out of step ─────────────────────────────────────────────────────────────
sent.length = 0
await sendAnnouncements({
  schedule: [...Array.from({ length: 5 }, (_, i) => move(i)), move(50, { outlier: true })],
})
ok('an out-of-place date is pulled out of the digest', sent.length === 2, `got ${sent.length}`)
const odd = sent.find(t => /well outside/.test(t))
ok('it explains what is odd about it', Boolean(odd))
ok('only that one asks the admin to check', sent.filter(t => /check whether/i.test(t)).length === 1)

// A null outlier means "it is the only match in that gameweek, so there is
// nothing to compare against" — it must not be treated as suspicious.
sent.length = 0
await sendAnnouncements({ schedule: [move(1, { outlier: null })] })
ok('an unknown outlier reads as ordinary', /picks are unaffected/i.test(sent[0] ?? ''))

// ── nothing at all ──────────────────────────────────────────────────────────
sent.length = 0
res = await sendAnnouncements({ signups: [], payments: [], schedule: [] })
ok('an empty claim sends nothing', sent.length === 0 && res.sent === 0)

console.log(bad === 0 ? '\n  telegram: one message per thing that matters, and no more'
                      : `\n  ${bad} check(s) failed`)
if (bad > 0) process.exitCode = 1

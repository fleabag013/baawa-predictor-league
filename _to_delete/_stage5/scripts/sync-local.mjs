/**
 * Run the fixture sync from your own machine, without deploying anything.
 *
 *   node --env-file=.env scripts/sync-local.mjs
 *
 * Needs these in .env (NO VITE_ prefix — that matters, see below):
 *   SUPABASE_URL
 *   SUPABASE_SERVICE_ROLE_KEY
 *   FOOTBALL_DATA_KEY
 *
 * Why no VITE_ prefix: Vite bundles every VITE_-prefixed variable into the
 * browser build. The service role key bypasses every RLS policy in the schema —
 * the lock window, the rule hiding picks before kickoff, the column grants that
 * stop a player writing their own points. Prefixed with VITE_ it would ship to
 * every visitor and all of that protection would be void. Unprefixed, Vite
 * ignores it and only Node can see it.
 *
 * Does exactly what the Vercel cron route does, so it is safe to run repeatedly:
 * upsert fixtures, refresh league windows, rescore, publish any locked pick
 * sheets, advance league statuses.
 */

import { createClient } from '@supabase/supabase-js'
import { fetchFixtures, toRows } from '../api/_fixtures.js'

function need(name) {
  const v = process.env[name]
  if (!v) {
    console.error(`\n  ✗ ${name} is not set.`)
    console.error(`    Add it to .env (no VITE_ prefix), then run:`)
    console.error(`    node --env-file=.env scripts/sync-local.mjs\n`)
    process.exit(1)
  }
  return v
}

const SUPABASE_URL = need('SUPABASE_URL')
const SERVICE_KEY  = need('SUPABASE_SERVICE_ROLE_KEY')
const FD_KEY       = need('FOOTBALL_DATA_KEY')

const supabase = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { persistSession: false },
})

console.log('\n  fetching the 2026-27 Premier League fixture list…')
const fixtures = await fetchFixtures(FD_KEY)
const rows     = toRows(fixtures)
console.log(`  got ${fixtures.length} fixtures, ${rows.length} usable`)

if (rows.length === 0) {
  console.error('  ✗ nothing usable came back — check the season and competition code')
  process.exit(1)
}

console.log('  handing them to sync_all()…')
const { data, error } = await supabase.rpc('sync_all', { p_matches: rows })

if (error) {
  console.error('\n  ✗ sync_all failed:', error.message)
  process.exit(1)
}

console.log('\n  ── result ─────────────────────────────')
for (const [k, v] of Object.entries(data)) {
  console.log(`  ${k.padEnd(26)} ${v}`)
}

if (data.unmatched_gameweek > 0) {
  console.warn(
    `\n  ⚠ ${data.unmatched_gameweek} fixtures fell outside every league's gameweek range.` +
    `\n    Some matches belong to no league, which makes them silently unpredictable.` +
    `\n    Check first_gw / last_gw on the leagues table.`
  )
}

// Show what actually landed, per league.
const { data: leagues } = await supabase
  .from('leagues')
  .select('sequence, name, first_gw, last_gw, status, starts_at, ends_at')
  .order('sequence')

const { data: counts } = await supabase
  .from('matches')
  .select('league_id, gameweek')

console.log('\n  ── leagues ────────────────────────────')
for (const l of leagues ?? []) {
  const start = l.starts_at ? new Date(l.starts_at).toISOString().slice(0, 10) : '—'
  const end   = l.ends_at   ? new Date(l.ends_at).toISOString().slice(0, 10)   : '—'
  console.log(
    `  ${String(l.sequence)}. ${l.name.padEnd(12)} GW${String(l.first_gw).padStart(2)}-${String(l.last_gw).padEnd(2)}` +
    `  ${start} → ${end}  ${l.status}`
  )
}
console.log(`\n  ${counts?.length ?? 0} matches in the database.\n`)

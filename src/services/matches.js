import {
  collection, query, orderBy, onSnapshot,
  doc, getDocs, setDoc, updateDoc,
  where, Timestamp, serverTimestamp,
} from 'firebase/firestore'
import { db } from '../firebase'
import { fetchFixtures, fetchResult } from './apiFootball'

// ── Firestore subscription ────────────────────────────────────────────────────

export function subscribeToMatches(callback) {
  const q = query(collection(db, 'matches'), orderBy('kickoff', 'asc'))
  return onSnapshot(q, snap => {
    callback(snap.docs.map(d => ({ id: d.id, ...d.data() })))
  })
}

// ── Matchday window logic ─────────────────────────────────────────────────────
// Returns the matchday string that is currently open for predictions.
// Group stage: MD1 → MD2 opens when last MD1 kicks off → MD3 same logic.
// Knockout: each round opens when its match data appears in Firestore.

export function getActiveMatchday(matches) {
  if (!matches.length) return null
  const now = Date.now()

  function lastKickoff(ms) {
    return Math.max(...ms.map(m => m.kickoff.toMillis()))
  }

  function byMd(md) {
    return matches.filter(m => m.matchday === md)
  }

  // Group stage
  const md1 = byMd('MD1')
  if (md1.length === 0) return null
  if (now < lastKickoff(md1)) return 'MD1'

  const md2 = byMd('MD2')
  if (md2.length === 0) return 'MD1'
  if (now < lastKickoff(md2)) return 'MD2'

  const md3 = byMd('MD3')
  if (md3.length === 0) return 'MD2'
  if (now < lastKickoff(md3)) return 'MD3'

  // Knockout — return first round that still has future matches
  for (const round of ['R16', 'QF', 'SF', '3RD', 'Final']) {
    const ms = byMd(round)
    if (ms.length > 0 && now < lastKickoff(ms)) return round
  }

  return 'Final' // tournament ended
}

// ── Grouping helpers ──────────────────────────────────────────────────────────

export function groupByMatchday(matches) {
  const groups = {}
  for (const m of matches) {
    if (!groups[m.matchday]) groups[m.matchday] = []
    groups[m.matchday].push(m)
  }
  return groups
}

export const MATCHDAY_ORDER = ['MD1', 'MD2', 'MD3', 'R16', 'QF', 'SF', '3RD', 'Final']

export const MATCHDAY_LABELS = {
  MD1:   'Matchday 1',
  MD2:   'Matchday 2',
  MD3:   'Matchday 3',
  R16:   'Round of 16',
  QF:    'Quarter-Finals',
  SF:    'Semi-Finals',
  '3RD': '3rd Place Final',
  Final: 'Final',
}

// ── Status helpers ────────────────────────────────────────────────────────────

export function statusLabel(status) {
  const map = {
    NS:   'Upcoming',
    '1H': 'Live',
    HT:   'Half Time',
    '2H': 'Live',
    ET:   'Extra Time',
    BT:   'Break',
    P:    'Penalties',
    FT:   'Full Time',
    AET:  'After Extra Time',
    PEN:  'Penalties',
    PST:  'Postponed',
    CANC: 'Cancelled',
    ABD:  'Abandoned',
    AWD:  'Awarded',
    WO:   'Walkover',
  }
  return map[status] ?? status
}

export function isLive(status) {
  return ['1H', '2H', 'ET', 'BT', 'P', 'HT'].includes(status)
}

export function isFinished(status) {
  return ['FT', 'AET', 'PEN', 'AWD', 'WO'].includes(status)
}

// ── Kickoff formatting ────────────────────────────────────────────────────────

export function formatKickoff(ts) {
  if (!ts) return ''
  const d = ts.toDate ? ts.toDate() : new Date(ts)
  return d.toLocaleString('en-IN', {
    weekday: 'short',
    month:   'short',
    day:     'numeric',
    hour:    '2-digit',
    minute:  '2-digit',
    timeZoneName: 'short',
  })
}

// ── Round → matchday mapping ──────────────────────────────────────────────────

function mapRound(round) {
  if (!round) return { matchday: 'Unknown', stage: 'group' }
  const r = round.toLowerCase()
  if (r.includes('group stage - 1'))  return { matchday: 'MD1',   stage: 'group' }
  if (r.includes('group stage - 2'))  return { matchday: 'MD2',   stage: 'group' }
  if (r.includes('group stage - 3'))  return { matchday: 'MD3',   stage: 'group' }
  if (r.includes('round of 16'))      return { matchday: 'R16',   stage: 'knockout' }
  if (r.includes('quarter'))          return { matchday: 'QF',    stage: 'knockout' }
  if (r.includes('semi'))             return { matchday: 'SF',    stage: 'knockout' }
  if (r.includes('3rd'))              return { matchday: '3RD',   stage: 'knockout' }
  if (r.includes('final'))            return { matchday: 'Final', stage: 'knockout' }
  return { matchday: round, stage: 'group' }
}

function fixtureToDoc(f) {
  const { matchday, stage } = mapRound(f.league?.round)
  return {
    fixtureId:  f.fixture.id,
    home:       f.teams.home.name,
    away:       f.teams.away.name,
    homeLogo:   f.teams.home.logo,
    awayLogo:   f.teams.away.logo,
    group:      f.league?.group  ?? null,
    venue:      f.fixture.venue?.name ?? null,
    stage,
    matchday,
    kickoff:    Timestamp.fromDate(new Date(f.fixture.date)),
    status:     f.fixture.status.short,
    homeScore:  f.goals.home  ?? null,
    awayScore:  f.goals.away  ?? null,
    lastSynced: serverTimestamp(),
  }
}

// ── Admin sync functions ──────────────────────────────────────────────────────
// These are called ONLY from the admin panel — never on regular page loads.

/**
 * Fetches all World Cup 2026 fixtures from API-Football and writes any new
 * ones to the `matches` collection.  Already-synced fixtures are skipped so
 * we don't burn API quota re-fetching fixtures we already have.
 * Returns { added, total }.
 */
export async function syncFixtures() {
  const fixtures = await fetchFixtures()
  if (!fixtures.length) return { added: 0, total: 0 }

  // Build a set of fixtureIds already in Firestore so we can skip them
  const existing = await getDocs(collection(db, 'matches'))
  const existingIds = new Set(existing.docs.map(d => d.data().fixtureId))

  let added = 0
  for (const f of fixtures) {
    if (existingIds.has(f.fixture.id)) continue
    // Use the API fixture id as the Firestore doc id for easy lookup
    await setDoc(doc(db, 'matches', String(f.fixture.id)), fixtureToDoc(f))
    added++
  }

  // Update the cache document so the admin panel can show last-sync info
  await setDoc(doc(db, 'cache', 'fixtures_2026'), {
    count:       fixtures.length,
    added,
    lastFetched: serverTimestamp(),
  })

  return { added, total: fixtures.length }
}

/**
 * Checks all matches whose kickoff + 105 min has passed and that aren't
 * yet marked as finished.  Fetches the current result from the API for each
 * and updates the Firestore doc.
 * Returns { updated, checked }.
 */
export async function syncResults() {
  const cutoffMs = Date.now() - 105 * 60 * 1000 // 105 min after kickoff
  const snap     = await getDocs(collection(db, 'matches'))

  const toUpdate = snap.docs.filter(d => {
    const data       = d.data()
    const kickoffMs  = data.kickoff?.toMillis?.() ?? 0
    return kickoffMs < cutoffMs && !isFinished(data.status)
  })

  let updated = 0
  for (const d of toUpdate) {
    const data = d.data()
    const f    = await fetchResult(data.fixtureId)
    if (!f) continue
    await updateDoc(doc(db, 'matches', d.id), {
      status:     f.fixture.status.short,
      homeScore:  f.goals.home  ?? null,
      awayScore:  f.goals.away  ?? null,
      lastSynced: serverTimestamp(),
    })
    updated++
  }

  // Update results cache doc
  await setDoc(doc(db, 'cache', 'results_2026'), {
    lastFetched: serverTimestamp(),
    updated,
    checked:     toUpdate.length,
  }, { merge: true })

  return { updated, checked: toUpdate.length }
}

// ── One-time Firestore query helpers ─────────────────────────────────────────

/** Returns all group-stage matches for a given matchday (MD1 | MD2 | MD3). */
export async function getMatchesByMatchday(matchday) {
  const q    = query(
    collection(db, 'matches'),
    where('matchday', '==', matchday),
    orderBy('kickoff', 'asc'),
  )
  const snap = await getDocs(q)
  return snap.docs.map(d => ({ id: d.id, ...d.data() }))
}

/** Returns all matches for a given stage ('group' | 'knockout'). */
export async function getMatchesByStage(stage) {
  const q    = query(
    collection(db, 'matches'),
    where('stage', '==', stage),
    orderBy('kickoff', 'asc'),
  )
  const snap = await getDocs(q)
  return snap.docs.map(d => ({ id: d.id, ...d.data() }))
}

/**
 * Manually overrides the result of a match in Firestore.
 * Used by the admin panel when API data is wrong or delayed.
 */
export async function updateMatchResult(matchId, homeScore, awayScore) {
  await updateDoc(doc(db, 'matches', matchId), {
    homeScore,
    awayScore,
    status:     'FT',
    lastSynced: serverTimestamp(),
  })
}

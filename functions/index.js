const { onCall, HttpsError } = require('firebase-functions/v2/https')
const { defineSecret } = require('firebase-functions/params')
const { initializeApp } = require('firebase-admin/app')
const { getFirestore, Timestamp } = require('firebase-admin/firestore')
const { logger } = require('firebase-functions')

initializeApp()

const apiFootballKey = defineSecret('API_FOOTBALL_KEY')

// ── Round string parsers ──────────────────────────────────────────────────────

function parseMatchday(round) {
  if (!round) return 'Unknown'
  const gsMatch = round.match(/Group Stage - (\d+)/)
  if (gsMatch) return `MD${gsMatch[1]}`
  if (/Round of 16/i.test(round))    return 'R16'
  if (/Quarter-final/i.test(round))  return 'QF'
  if (/Semi-final/i.test(round))     return 'SF'
  if (/3rd Place/i.test(round))      return '3RD'
  if (/^Final$/i.test(round))        return 'Final'
  return round
}

function parseStage(round) {
  if (!round) return 'Unknown'
  if (/Group Stage/i.test(round))    return 'Group Stage'
  if (/Round of 16/i.test(round))    return 'Round of 16'
  if (/Quarter/i.test(round))        return 'Quarter-Final'
  if (/Semi/i.test(round))           return 'Semi-Final'
  if (/3rd Place/i.test(round))      return '3rd Place Final'
  if (/^Final$/i.test(round))        return 'Final'
  return 'Unknown'
}

// ── syncFixtures ─────────────────────────────────────────────────────────────
// Fetches all World Cup 2026 fixtures from API-Football and writes to Firestore.
// Callable by the admin panel. Uses Secret Manager for the API key.
// Cached: won't re-fetch within MIN_INTERVAL_MS of the last successful sync.

exports.syncFixtures = onCall({ secrets: [apiFootballKey] }, async (_request) => {
  const db  = getFirestore()
  const key = apiFootballKey.value()

  if (!key) {
    throw new HttpsError('failed-precondition', 'API_FOOTBALL_KEY secret is not set.')
  }

  // ── Cache check ──
  const MIN_INTERVAL_MS = 60 * 60 * 1000 // 1 hour
  const cacheRef  = db.collection('cache').doc('fixtures_2026')
  const cacheSnap = await cacheRef.get()

  if (cacheSnap.exists) {
    const { lastFetched } = cacheSnap.data()
    const msSince = Date.now() - lastFetched.toMillis()
    if (msSince < MIN_INTERVAL_MS) {
      const minsAgo   = Math.floor(msSince / 60_000)
      const minsLeft  = 60 - minsAgo
      return {
        cached: true,
        message: `Already synced ${minsAgo} min ago. Next sync available in ${minsLeft} min.`,
      }
    }
  }

  // ── Fetch from API-Football ──
  logger.info('Fetching World Cup 2026 fixtures from API-Football…')

  let json
  try {
    const res = await fetch(
      'https://v3.football.api-sports.io/fixtures?league=1&season=2026',
      { headers: { 'x-apisports-key': key } }
    )
    if (!res.ok) {
      throw new HttpsError('unavailable', `API-Football HTTP error: ${res.status} ${res.statusText}`)
    }
    json = await res.json()
  } catch (err) {
    if (err instanceof HttpsError) throw err
    throw new HttpsError('unavailable', `Network error: ${err.message}`)
  }

  if (json.errors && Object.keys(json.errors).length > 0) {
    const msg = Object.values(json.errors).join(', ')
    throw new HttpsError('permission-denied', `API-Football error: ${msg}`)
  }

  const fixtures = json.response ?? []
  if (fixtures.length === 0) {
    throw new HttpsError('not-found', 'API-Football returned 0 fixtures for league=1 season=2026.')
  }

  logger.info(`Received ${fixtures.length} fixtures. Writing to Firestore…`)

  // ── Write to Firestore in batches ──
  const BATCH_SIZE = 400
  let written = 0

  for (let i = 0; i < fixtures.length; i += BATCH_SIZE) {
    const batch = db.batch()

    for (const f of fixtures.slice(i, i + BATCH_SIZE)) {
      const ref      = db.collection('matches').doc(String(f.fixture.id))
      const matchday = parseMatchday(f.league.round)
      const stage    = parseStage(f.league.round)

      batch.set(ref, {
        matchId:    f.fixture.id,
        home:       f.teams.home.name,
        homeLogo:   f.teams.home.logo,
        homeId:     f.teams.home.id,
        away:       f.teams.away.name,
        awayLogo:   f.teams.away.logo,
        awayId:     f.teams.away.id,
        stage,
        matchday,
        round:      f.league.round,
        group:      f.league.group ?? null,
        kickoff:    Timestamp.fromDate(new Date(f.fixture.date)),
        status:     f.fixture.status.short,   // NS / 1H / HT / 2H / ET / FT / AET / PEN / PST / CANC
        homeScore:  f.goals.home,             // null until match played
        awayScore:  f.goals.away,
        venue:      f.fixture.venue?.name ?? null,
        lastSynced: Timestamp.now(),
      }, { merge: true })  // merge keeps any existing prediction counts etc.

      written++
    }

    await batch.commit()
  }

  // ── Update cache ──
  await cacheRef.set({
    lastFetched:      Timestamp.now(),
    count:            written,
    apiResultCount:   json.results ?? fixtures.length,
  })

  logger.info(`syncFixtures complete — wrote ${written} documents.`)

  return {
    success: true,
    count:   written,
    message: `Synced ${written} fixtures successfully.`,
  }
})


// ── syncResults ───────────────────────────────────────────────────────────────
// Part 2B: called after kickoff+105min to write final scores.
// Scaffolded here so the function is deployable; wired up in Part 2B.

exports.syncResults = onCall({ secrets: [apiFootballKey] }, async (request) => {
  const { matchId } = request.data ?? {}
  if (!matchId) throw new HttpsError('invalid-argument', 'matchId is required.')

  const db  = getFirestore()
  const key = apiFootballKey.value()

  const res  = await fetch(
    `https://v3.football.api-sports.io/fixtures?id=${matchId}`,
    { headers: { 'x-apisports-key': key } }
  )
  const json = await res.json()
  const f    = json.response?.[0]

  if (!f) throw new HttpsError('not-found', `No fixture found for id=${matchId}`)

  await db.collection('matches').doc(String(matchId)).update({
    status:     f.fixture.status.short,
    homeScore:  f.goals.home,
    awayScore:  f.goals.away,
    lastSynced: Timestamp.now(),
  })

  return { success: true, status: f.fixture.status.short }
})

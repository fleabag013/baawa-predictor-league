// ── API-Football client ───────────────────────────────────────────────────────
// Used ONLY from the admin panel — never called on regular page loads.
// Free tier = 100 requests/day.  Be deliberate.
// Base URL: https://v3.football.api-sports.io
// Auth header: x-apisports-key

const BASE_URL = 'https://v3.football.api-sports.io'

async function apiFetch(endpoint, params = {}) {
  const key = import.meta.env.VITE_FOOTBALL_API_KEY
  if (!key || key === 'your_key_here') {
    throw new Error('VITE_FOOTBALL_API_KEY is not set in .env')
  }

  const url = new URL(`${BASE_URL}${endpoint}`)
  Object.entries(params).forEach(([k, v]) => url.searchParams.append(k, v))

  const res = await fetch(url.toString(), {
    headers: { 'x-apisports-key': key },
  })

  if (!res.ok) throw new Error(`API-Football HTTP ${res.status}`)

  const json = await res.json()

  // API returns errors as an object even on 200
  if (json.errors && Object.keys(json.errors).length > 0) {
    const msg = Object.values(json.errors)[0]
    throw new Error(typeof msg === 'string' ? msg : JSON.stringify(msg))
  }

  return json.response // array of results
}

// Fetch all World Cup 2026 fixtures (league=1, season=2026).
// Returns the raw API response array.
export async function fetchFixtures() {
  return apiFetch('/fixtures', { league: 1, season: 2026 })
}

// Fetch the current result for a single fixture by its API id.
// Returns the first element of the response, or null if not found.
export async function fetchResult(fixtureId) {
  const results = await apiFetch('/fixtures', { id: fixtureId })
  return results[0] ?? null
}

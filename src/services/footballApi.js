// ── football-data.org client ──────────────────────────────────────────────────
// All requests go through the Vite dev-server proxy at /football-api,
// which forwards them to https://api.football-data.org/v4 and injects the
// X-Auth-Token header server-side.  The key never reaches the browser bundle.
//
// Used ONLY from the admin panel — never called on regular page loads.
// World Cup competition code: WC, season: 2026

// Requests to /football-api are proxied by Vite → api.football-data.org/v4
const BASE_URL = '/football-api'

async function apiFetch(endpoint) {
  // Warn early if the key wasn't set in .env (proxy would send an empty header)
  if (!import.meta.env.VITE_FOOTBALL_API_KEY ||
       import.meta.env.VITE_FOOTBALL_API_KEY === 'your_football_data_org_key') {
    throw new Error('VITE_FOOTBALL_API_KEY is not set in .env — restart Vite after adding it.')
  }

  const res = await fetch(`${BASE_URL}${endpoint}`)
  // Auth header is added by the Vite proxy, not here.

  if (!res.ok) {
    let msg = `football-data.org HTTP ${res.status}`
    try {
      const j = await res.json()
      if (j.message) msg = j.message
    } catch { /* ignore parse errors */ }
    throw new Error(msg)
  }

  return res.json()
}

// Fetch all World Cup 2026 matches.
// Returns the matches array from the response.
export async function fetchFixtures() {
  const data = await apiFetch('/competitions/WC/matches?season=2026')
  return data.matches ?? []
}

// Fetch a single match by its football-data.org match id.
// Returns the match object directly.
export async function fetchResult(matchId) {
  return apiFetch(`/matches/${matchId}`)
}

// Fetch all WC 2026 teams including their full squads.
// Returns the teams array from the response.
export async function fetchSquads() {
  const data = await apiFetch('/competitions/WC/teams?season=2026')
  return data.teams ?? []
}

// Fetch today's Premier League matches (TEST USE ONLY).
// Date is computed at call-time so it's always "today".
export async function fetchTodayPLMatches() {
  const today = new Date().toISOString().slice(0, 10) // 'YYYY-MM-DD'
  const data  = await apiFetch(`/competitions/PL/matches?dateFrom=${today}&dateTo=${today}`)
  return data.matches ?? []
}

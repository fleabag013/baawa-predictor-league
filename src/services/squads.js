import {
  collection, doc, setDoc, getDocs, getDoc,
  writeBatch, serverTimestamp,
} from 'firebase/firestore'
import { db } from '../firebase'
import { fetchSquads as apiFetchSquads } from './footballApi'

// ── Country → ISO alpha-2 → flag emoji ───────────────────────────────────────
// Covers all likely WC 2026 participant nations.

const COUNTRY_ISO = {
  Algeria:                    'DZ',
  Argentina:                  'AR',
  Australia:                  'AU',
  Austria:                    'AT',
  Belgium:                    'BE',
  'Bosnia and Herzegovina':   'BA',
  'Bosnia-Herzegovina':       'BA',
  Brazil:                     'BR',
  Cameroon:                   'CM',
  Canada:                     'CA',
  'Cape Verde':               'CV',
  'Cape Verde Islands':       'CV',
  Chile:                      'CL',
  Colombia:                   'CO',
  Congo:                      'CG',
  'Costa Rica':               'CR',
  Croatia:                    'HR',
  Czechia:                    'CZ',
  'Czech Republic':           'CZ',
  'Curaçao':                  'CW',
  'Democratic Republic of Congo': 'CD',
  'DR Congo':                 'CD',
  Denmark:                    'DK',
  Ecuador:                    'EC',
  Egypt:                      'EG',
  England:                    'GB',   // no subdivision flag available in basic emoji
  France:                     'FR',
  Germany:                    'DE',
  Ghana:                      'GH',
  Greece:                     'GR',
  Haiti:                      'HT',
  Honduras:                   'HN',
  Hungary:                    'HU',
  Iran:                       'IR',
  Italy:                      'IT',
  'Ivory Coast':              'CI',
  "Côte d'Ivoire":            'CI',
  Japan:                      'JP',
  Kenya:                      'KE',
  Malaysia:                   'MY',
  Mexico:                     'MX',
  Morocco:                    'MA',
  Netherlands:                'NL',
  'New Zealand':              'NZ',
  Nigeria:                    'NG',
  Norway:                     'NO',
  Panama:                     'PA',
  Paraguay:                   'PY',
  Peru:                       'PE',
  Poland:                     'PL',
  Portugal:                   'PT',
  Qatar:                      'QA',
  Romania:                    'RO',
  'Saudi Arabia':             'SA',
  Scotland:                   'GB',
  Senegal:                    'SN',
  Serbia:                     'RS',
  Slovakia:                   'SK',
  Slovenia:                   'SI',
  'South Africa':             'ZA',
  'South Korea':              'KR',
  Spain:                      'ES',
  Switzerland:                'CH',
  Turkey:                     'TR',
  'Türkiye':                  'TR',
  Tunisia:                    'TN',
  'United States':            'US',
  USA:                        'US',
  Uruguay:                    'UY',
  Venezuela:                  'VE',
  Wales:                      'GB',
  Zambia:                     'ZM',
  'New Caledonia':            'NC',
}

/** Convert a country name to its flag emoji. Falls back to 🌍. */
export function countryToFlag(country) {
  const iso = COUNTRY_ISO[country]
  if (!iso) return '🌍'
  // Build flag emoji from two regional indicator letters (A=0x1F1E6)
  return [...iso].map(c => String.fromCodePoint(0x1F1E6 + c.charCodeAt(0) - 65)).join('')
}

// ── Admin sync ────────────────────────────────────────────────────────────────

/**
 * Fetch all WC 2026 squads from football-data.org and write every player as
 * an individual document to the `players` Firestore collection.
 * Documents are keyed by the player's API id (string), so re-syncing is
 * idempotent — existing docs are overwritten in place.
 *
 * Also updates `cache/squads_2026` with metadata for the admin panel.
 *
 * Returns { added, total }.
 */
export async function syncSquads() {
  const teams = await apiFetchSquads()
  if (!teams.length) return { added: 0, total: 0 }

  // Build a flat list of all players across all 48 squads
  const players = []
  for (const team of teams) {
    const country = team.name
    const flag    = countryToFlag(country)
    for (const player of (team.squad ?? [])) {
      players.push({
        playerId: String(player.id),
        name:     player.name,
        country,
        flag,
        position: player.position ?? null,
        teamId:   String(team.id),
      })
    }
  }

  // Write players in batches of 500 (Firestore limit)
  const BATCH_SIZE = 500
  for (let i = 0; i < players.length; i += BATCH_SIZE) {
    const batch = writeBatch(db)
    for (const p of players.slice(i, i + BATCH_SIZE)) {
      batch.set(doc(db, 'players', p.playerId), p)
    }
    await batch.commit()
  }

  // Update admin metadata cache
  await setDoc(doc(db, 'cache', 'squads_2026'), {
    total:       players.length,
    teamCount:   teams.length,
    lastFetched: serverTimestamp(),
  })

  return { added: players.length, total: players.length }
}

// ── Client read ───────────────────────────────────────────────────────────────

/**
 * Read all cached players from the `players` Firestore collection.
 * Returns an array sorted by name.
 * Returns [] if squads haven't been synced yet.
 */
export async function getPlayers() {
  const snap = await getDocs(collection(db, 'players'))
  if (snap.empty) return []
  return snap.docs
    .map(d => d.data())
    .sort((a, b) => a.name.localeCompare(b.name))
}

/**
 * Read squad metadata (for admin panel display).
 * Returns the cache doc data, or null if not synced.
 */
export async function getSquadsCache() {
  const snap = await getDoc(doc(db, 'cache', 'squads_2026'))
  return snap.exists() ? snap.data() : null
}

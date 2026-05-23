import {
  collection, doc, setDoc, getDoc, getDocs, updateDoc, deleteDoc,
  query, where, writeBatch, serverTimestamp,
} from 'firebase/firestore'
import { db } from '../firebase'

// ── Scoring table — points for a correct outcome by internal matchday key ─────

export const STAGE_POINTS = {
  MD1: 3, MD2: 3, MD3: 3,
  R32: 4,
  R16: 5, QF: 7, SF: 10, '3RD': 10, Final: 15,
}

export const BONUS_WINNER_PTS      = 15
export const BONUS_TOP_SCORER_PTS  = 10

// Bonus deadline: first WC 2026 kick-off (June 11 2026, 19:00 UTC)
export const BONUS_DEADLINE_MS = new Date('2026-06-11T19:00:00Z').getTime()

// ── Lock helpers ───────────────────────────────────────────────────────────────

/** True when a match is within 60 minutes of kickoff (or has already started). */
export function isMatchLocked(kickoff) {
  if (!kickoff) return false
  const ms = kickoff?.toMillis ? kickoff.toMillis() : new Date(kickoff).getTime()
  return Date.now() >= ms - 60 * 60 * 1000
}

/** True when the bonus prediction window has closed. */
export function isBonusLocked() {
  return Date.now() >= BONUS_DEADLINE_MS
}

/** Milliseconds remaining until kickoff (negative if past). */
export function msToKickoff(kickoff) {
  if (!kickoff) return -1
  const ms = kickoff?.toMillis ? kickoff.toMillis() : new Date(kickoff).getTime()
  return ms - Date.now()
}

// ── Convenience ID builders ────────────────────────────────────────────────────

const predDocId  = (userId, matchId) => `${userId}_${matchId}`
const jokerDocId = (userId, round)   => `${userId}_${round}`

// ── Match predictions ──────────────────────────────────────────────────────────

/**
 * Save (or overwrite) a score prediction for a single match.
 * Uses setDoc with merge so that isJoker and points fields written by
 * toggleJoker / calculateAllScores are never clobbered by an edit.
 * Document ID format ${userId}_${matchId} guarantees one doc per player+match.
 * Throws if the match is within 60 minutes of kickoff.
 */
export async function submitPrediction(userId, matchId, homeScore, awayScore, kickoff) {
  if (isMatchLocked(kickoff)) throw new Error('Match is locked for predictions.')

  await setDoc(
    doc(db, 'predictions', predDocId(userId, matchId)),
    {
      userId,
      matchId,
      homeScore:   Number(homeScore),
      awayScore:   Number(awayScore),
      submittedAt: serverTimestamp(),
    },
    { merge: true },   // preserves isJoker and points set by other operations
  )
}

/** All predictions for a user, as an array. */
export async function getPredictionsByUser(userId) {
  const snap = await getDocs(
    query(collection(db, 'predictions'), where('userId', '==', userId))
  )
  return snap.docs.map(d => ({ id: d.id, ...d.data() }))
}

/** All predictions for a specific match. */
export async function getPredictionsByMatch(matchId) {
  const snap = await getDocs(
    query(collection(db, 'predictions'), where('matchId', '==', matchId))
  )
  return snap.docs.map(d => ({ id: d.id, ...d.data() }))
}

/** Single prediction. Returns null if the user hasn't predicted this match. */
export async function getPrediction(userId, matchId) {
  const snap = await getDoc(doc(db, 'predictions', predDocId(userId, matchId)))
  return snap.exists() ? { id: snap.id, ...snap.data() } : null
}

// ── Jokers ─────────────────────────────────────────────────────────────────────

/**
 * Toggle the joker for a match inside a given round.
 *
 * • If this match already has the joker  → remove it.
 * • If another match in the round has it → move it here.
 * • If no joker is placed yet            → place it here.
 *
 * Throws if the target match is locked.
 */
export async function toggleJoker(userId, round, matchId, kickoff) {
  if (isMatchLocked(kickoff)) throw new Error('Cannot change joker — match is locked.')

  const jRef  = doc(db, 'jokers', jokerDocId(userId, round))
  const jSnap = await getDoc(jRef)
  const cur   = jSnap.exists() ? jSnap.data() : null

  if (cur?.matchId === matchId) {
    // ── Remove joker from this match ────────────────────────────────────────
    await deleteDoc(jRef)
    const pRef = doc(db, 'predictions', predDocId(userId, matchId))
    if ((await getDoc(pRef)).exists()) await updateDoc(pRef, { isJoker: false })

  } else {
    // ── Place (possibly moving from a different match) ───────────────────────
    if (cur) {
      // Clear isJoker on the previous prediction
      const oldRef = doc(db, 'predictions', predDocId(userId, cur.matchId))
      if ((await getDoc(oldRef)).exists()) await updateDoc(oldRef, { isJoker: false })
    }
    await setDoc(jRef, { userId, round, matchId, placedAt: serverTimestamp() })
    // Mark the prediction as a joker (it's fine if it doesn't exist yet)
    const newRef = doc(db, 'predictions', predDocId(userId, matchId))
    if ((await getDoc(newRef)).exists()) await updateDoc(newRef, { isJoker: true })
  }
}

/**
 * All jokers for a user, keyed by round.
 * Returns { MD1: { matchId, ... }, R16: { matchId, ... }, ... }
 */
export async function getJokersByUser(userId) {
  const snap = await getDocs(
    query(collection(db, 'jokers'), where('userId', '==', userId))
  )
  const result = {}
  for (const d of snap.docs) {
    const data = d.data()
    result[data.round] = { id: d.id, ...data }
  }
  return result
}

// ── Bonus predictions ──────────────────────────────────────────────────────────

/** Submit or update a bonus prediction. Throws if deadline has passed. */
export async function submitBonusPrediction(userId, worldCupWinner, topScorer) {
  if (isBonusLocked()) throw new Error('Bonus predictions are now locked.')
  const ref  = doc(db, 'bonusPredictions', userId)
  const prev = (await getDoc(ref)).data() ?? {}
  await setDoc(ref, {
    userId,
    worldCupWinner,
    topScorer,
    submittedAt:     serverTimestamp(),
    winnerPoints:    prev.winnerPoints    ?? null,
    topScorerPoints: prev.topScorerPoints ?? null,
  })
}

/** Get a user's bonus prediction. Returns null if not submitted. */
export async function getBonusPrediction(userId) {
  const snap = await getDoc(doc(db, 'bonusPredictions', userId))
  return snap.exists() ? { id: snap.id, ...snap.data() } : null
}

/** All bonus predictions (for admin / view pages). */
export async function getAllBonusPredictions() {
  const snap = await getDocs(collection(db, 'bonusPredictions'))
  return snap.docs.map(d => ({ id: d.id, ...d.data() }))
}

// ── Scoring ────────────────────────────────────────────────────────────────────

function outcome(h, a) {
  if (h > a) return 'home'
  if (a > h) return 'away'
  return 'draw'
}

/**
 * Recalculate points for every prediction on a finished match and write them
 * back to Firestore in batches of 500.
 * Returns { updated, skipped }.
 */
export async function calculateAllScores() {
  // ── 1. Fetch finished matches ──────────────────────────────────────────────
  const matchSnap = await getDocs(
    query(collection(db, 'matches'), where('status', 'in', ['FINISHED', 'AWARDED']))
  )

  // ── 2. Fetch ALL predictions at once and group by matchId ─────────────────
  const allPreds = await getDocs(collection(db, 'predictions'))
  const byMatch  = {}
  for (const d of allPreds.docs) {
    const { matchId } = d.data()
    if (!byMatch[matchId]) byMatch[matchId] = []
    byMatch[matchId].push({ id: d.id, ...d.data() })
  }

  // ── 3. Calculate and collect all updates ──────────────────────────────────
  const updates = [] // [{ predId, points }]
  let skipped = 0

  for (const mDoc of matchSnap.docs) {
    const m = mDoc.data()
    if (m.homeScore === null || m.awayScore === null) { skipped++; continue }

    const actual  = outcome(m.homeScore, m.awayScore)
    // Handle both internal key ('R32') and any raw API string stored before fix
    const basePts = STAGE_POINTS[m.matchday]
      ?? STAGE_POINTS['R32']  // fallback for unmapped knockout rounds
      ?? 3

    for (const pred of (byMatch[mDoc.id] ?? [])) {
      const predicted = outcome(pred.homeScore, pred.awayScore)
      let pts = 0
      if (predicted === actual) {
        pts = basePts
        if (pred.homeScore === m.homeScore && pred.awayScore === m.awayScore) pts += 2
        if (pred.isJoker) pts *= 2
      }
      updates.push({ predId: pred.id, pts })
    }
  }

  // ── 4. Write in Firestore batches of 500 ──────────────────────────────────
  for (let i = 0; i < updates.length; i += 500) {
    const batch = writeBatch(db)
    for (const { predId, pts } of updates.slice(i, i + 500)) {
      batch.update(doc(db, 'predictions', predId), { points: pts })
    }
    await batch.commit()
  }

  return { updated: updates.length, skipped }
}

/**
 * Award bonus points.
 * actualTopScorers: string[] — names of golden boot winners (handles ties).
 */
export async function calculateBonusScores(actualWinner, actualTopScorers = []) {
  const snap       = await getDocs(collection(db, 'bonusPredictions'))
  const normalised = actualTopScorers.map(n => n.trim().toLowerCase())
  const batch      = writeBatch(db)
  let updated = 0

  for (const d of snap.docs) {
    const p             = d.data()
    const winnerPoints  = p.worldCupWinner === actualWinner ? BONUS_WINNER_PTS : 0
    const topScorerPts  = normalised.includes((p.topScorer ?? '').trim().toLowerCase())
      ? BONUS_TOP_SCORER_PTS : 0

    batch.update(doc(db, 'bonusPredictions', d.id), {
      winnerPoints:    winnerPoints,
      topScorerPoints: topScorerPts,
    })
    updated++
  }

  if (updated) await batch.commit()
  return { updated }
}

/** Count of total predictions submitted (for admin stats). */
export async function countPredictions() {
  const snap = await getDocs(collection(db, 'predictions'))
  return snap.size
}

import { Link } from 'react-router-dom'
import { useState, useEffect } from 'react'
import { getCurrentLeague, prizePlaces, ordinal } from '../services/predictions'
import { leagueTitle } from '../utils/league'
import BaawaHeader from '../components/BaawaHeader'

/** Single source of truth for the player-facing rules. Every number here is
 *  enforced in the database — see db/migrations. */
export default function Rules() {
  // Reachable before signing in, so the split is exposed on public_leagues
  // (0035). It is the current league's split: each league keeps its own, so
  // league 1's three places and league 2's five can both be right. A failure
  // leaves the percentages as dashes rather than showing a number that might
  // be wrong.
  const [league, setLeague] = useState(null)
  useEffect(() => {
    let active = true
    getCurrentLeague()
      .then(l => { if (active) setLeague(l) })
      .catch(err => console.warn('[rules] prize split unavailable:', err.message))
    return () => { active = false }
  }, [])
  const places = prizePlaces(league)

  return (
    <div className="page fade-in" style={{ justifyContent: 'flex-start', paddingBottom: 88 }}>
      <div style={{ width: '100%', maxWidth: 560, margin: '0 auto' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 24 }}>
          <BaawaHeader page="rules" />
          <div style={{ display: 'flex', gap: 8 }}>
            <Link className="nav-btn" to="/leaderboard">📊 Leaderboard</Link>
            <Link className="nav-btn" to="/dashboard">← Dashboard</Link>
          </div>
        </div>

        <Section title="Scoring">
          <Row left="Correct outcome" right="3 pts" />
          <Row left="Exact score" right="5 pts" />
          <Row left="Wrong" right="0 pts" />
        </Section>

        <Section title="Chips — one of each, every gameweek">
          <p style={p}><b style={{ color: 'var(--gold)' }}>⚡ Joker</b> doubles that match: 6 for the outcome,
            10 for an exact score. A wrong pick is still 0.</p>
          <p style={p}><b style={{ color: 'var(--gold)' }}>🛡 Wildcard</b> is insurance: if the pick is
            <b> wrong</b> it scores 2 instead of 0. If you get it right the wildcard does nothing — so
            playing it on a match you nail is wasted.</p>
          <p style={p}>They cannot go on the same match. Both reset every gameweek.</p>
        </Section>

        <Section title="The odds bar">
          <p style={p}>Each unplayed fixture carries a thin bar showing what the bookmakers
            make of it — the three percentages are their chances for a home win, a draw and an
            away win, with the margin stripped out.</p>
          <p style={p}>It is there for interest only. <b>Points do not change with the odds:</b> calling
            a 4% shock is worth exactly what calling the favourite is worth. Prices refresh a
            few times a day and stop at kickoff.</p>
        </Section>

        <Section title="Locking">
          <p style={p}>Picks and chips freeze <b>60 minutes before kickoff</b>. At that moment
            everyone's picks for that match become visible, and they are posted to the Sideline.
            Nothing can be changed after the lock — that is what makes showing them safe.</p>
        </Section>

        {/* Read from the league row, never restated. These numbers decide who
            gets paid what, and a rules page quoting a percentage the payout
            function does not use is worse than no rules page. */}
        <Section title={league ? `Prizes · ${leagueTitle(league.sequence, league.name)} · % of the total pot` : 'Prizes — % of the total pot'}>
          {places.length === 0
            ? <Row left="1st" right="—" />
            : places.map((pc, i) => <Row key={i} left={ordinal(i + 1)} right={`${pc}%`} />)}
          <Row left="Admin" right={league?.admin_pc != null ? `${league.admin_pc}%` : '—'} />
          <p style={p}>Each league sets its own split before it starts, and it cannot change once
            the first match locks. Tied places pool the prizes they occupy and split them equally.
            {places.length >= 3 && ` Two tied for 1st take ${((places[0] + places[1]) / 2)
              .toFixed(1).replace(/\.0$/, '')}% each and the next player is 3rd on ${places[2]}%.`}</p>
        </Section>

        <Section title="Tiebreak">
          <p style={p}>Points → most exact scores → most correct outcomes → most joker points.
            A wildcard-saved pick scores 2 but was wrong, so it does not count as a correct outcome.</p>
        </Section>

        <Section title="The admin plays">
          <p style={p}>The admin takes {league?.admin_pc != null ? `${league.admin_pc}%` : 'a fixed share'} of the pot
            and also competes for the prizes. Stated plainly so nobody is surprised.</p>
        </Section>

        <p style={{ textAlign: 'center', marginTop: 24 }}>
          <Link to="/leaderboard" style={{ fontSize: 13, color: 'var(--accent)' }}>
            📊 View current standings →
          </Link>
        </p>
        <p style={{ ...p, textAlign: 'center', fontStyle: 'italic', fontFamily: "'Instrument Serif', serif", fontSize: 16, marginTop: 24 }}>
          See you at the summit.
        </p>
      </div>
    </div>
  )
}

const p = { fontSize: 13, color: 'var(--text-muted)', lineHeight: 1.6, margin: '0 0 10px' }

function Section({ title, children }) {
  return (
    <div style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 12, padding: '16px 18px', marginBottom: 12 }}>
      <h2 style={{ fontSize: 13, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--accent)', margin: '0 0 12px' }}>{title}</h2>
      {children}
    </div>
  )
}
function Row({ left, right }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', fontSize: 13 }}>
      <span style={{ color: 'var(--text)' }}>{left}</span>
      <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--gold)' }}>{right}</span>
    </div>
  )
}

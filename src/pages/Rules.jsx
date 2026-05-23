import { useNavigate, Link } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'

// ── Shared section card ───────────────────────────────────────────────────────

function Section({ icon, title, children }) {
  return (
    <div style={{
      background: 'var(--card)',
      border: '1px solid var(--border)',
      borderRadius: 16,
      padding: '20px 24px',
      marginBottom: 16,
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
        <span style={{ fontSize: 22 }}>{icon}</span>
        <h2 style={{ fontFamily: 'var(--font-heading)', fontSize: 22, color: 'var(--text)' }}>
          {title}
        </h2>
      </div>
      {children}
    </div>
  )
}

// ── Bullet point ──────────────────────────────────────────────────────────────

function Bullet({ children, accent }) {
  return (
    <div style={{ display: 'flex', gap: 10, marginBottom: 8, alignItems: 'flex-start' }}>
      <span style={{
        minWidth: 6, height: 6, borderRadius: '50%', marginTop: 7,
        background: accent ? 'var(--accent)' : 'var(--text-muted)',
        flexShrink: 0,
      }} />
      <span style={{ fontSize: 13, color: 'var(--text-muted)', lineHeight: 1.6 }}>{children}</span>
    </div>
  )
}

// ── Scoring row ───────────────────────────────────────────────────────────────

function ScoreRow({ label, pts, sub, highlight }) {
  return (
    <div style={{
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
      padding: '9px 12px',
      borderRadius: 8,
      background: highlight ? 'rgba(196,122,58,0.05)' : 'var(--bg)',
      border: `1px solid ${highlight ? 'rgba(196,122,58,0.2)' : 'var(--border)'}`,
      marginBottom: 6,
    }}>
      <div>
        <span style={{ fontSize: 13, color: 'var(--text)' }}>{label}</span>
        {sub && <span style={{ fontSize: 11, color: 'var(--text-muted)', marginLeft: 8 }}>{sub}</span>}
      </div>
      <span style={{
        fontFamily: 'var(--font-heading)', fontSize: 18,
        color: highlight ? 'var(--accent)' : 'var(--gold)',
      }}>
        {pts}
      </span>
    </div>
  )
}

// ── Example card ─────────────────────────────────────────────────────────────

function Example({ scenario, points, note }) {
  return (
    <div style={{
      background: 'rgba(196,122,58,0.04)',
      border: '1px solid rgba(196,122,58,0.15)',
      borderRadius: 10,
      padding: '12px 14px',
      marginBottom: 8,
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: 12,
    }}>
      <div>
        <p style={{ fontSize: 13, color: 'var(--text)', fontWeight: 500 }}>{scenario}</p>
        {note && <p style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>{note}</p>}
      </div>
      <span style={{ fontFamily: 'var(--font-heading)', fontSize: 20, color: 'var(--accent)', whiteSpace: 'nowrap' }}>
        {points}
      </span>
    </div>
  )
}

// ── Main page ─────────────────────────────────────────────────────────────────

export default function Rules() {
  const nav      = useNavigate()
  const { user } = useAuth()

  return (
    <div
      className="page fade-in"
      style={{ justifyContent: 'flex-start', paddingTop: 32, paddingBottom: 48, alignItems: 'stretch' }}
    >
      <div style={{ width: '100%', maxWidth: 600, margin: '0 auto' }}>

        {/* ── Header ── */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 24 }}>
          <div>
            <p style={{ fontFamily: 'var(--font-heading)', fontSize: 11, letterSpacing: '0.25em', color: 'var(--accent)', marginBottom: 2 }}>
              BPL 2026
            </p>
            <h1 style={{ fontFamily: 'var(--font-heading)', fontSize: 32, color: 'var(--text)' }}>
              Rules
            </h1>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <Link
              to="/leaderboard"
              style={{ fontSize: 13, color: 'var(--text-muted)', textDecoration: 'none', padding: '8px 14px', display: 'inline-flex', alignItems: 'center' }}
            >
              📊 Leaderboard
            </Link>
            <button
              className="btn btn-ghost"
              style={{ width: 'auto', padding: '8px 14px' }}
              onClick={() => nav(user ? '/dashboard' : '/')}
            >
              {user ? '← Dashboard' : '← Home'}
            </button>
          </div>
        </div>

        {/* ── 1. How It Works ── */}
        <Section icon="⚽" title="How It Works">
          <Bullet accent>Predict the exact scoreline of every match before kickoff.</Bullet>
          <Bullet accent>Win / draw / loss is determined automatically from your scoreline.</Bullet>
          <Bullet accent>Predictions lock <strong style={{ color: 'var(--text)' }}>60 minutes</strong> before each match kicks off.</Bullet>
          <Bullet accent>You can edit your prediction anytime before the 60-minute lock.</Bullet>
          <Bullet>Only paid players' predictions count towards the leaderboard.</Bullet>
          <Bullet>Other players' predictions are hidden until their match is finished.</Bullet>
        </Section>

        {/* ── 2. Scoring System ── */}
        <Section icon="🧮" title="Scoring System">
          <ScoreRow label="Correct outcome (Group Stage MD1/2/3)"  pts="3 pts" />
          <ScoreRow label="Correct outcome (Round of 32)"          pts="4 pts" />
          <ScoreRow label="Correct outcome (Round of 16)"          pts="5 pts" />
          <ScoreRow label="Correct outcome (Quarter-Final)"        pts="7 pts" />
          <ScoreRow label="Correct outcome (Semi-Final)"           pts="10 pts" />
          <ScoreRow label="Correct outcome (3rd Place Play-off)"   pts="10 pts" />
          <ScoreRow label="Correct outcome (Final)"                pts="15 pts" />
          <ScoreRow label="Exact scoreline bonus" sub="added on top of outcome points, all rounds" pts="+2 pts" highlight />

          <div style={{ marginTop: 16, marginBottom: 4 }}>
            <p style={{ fontSize: 12, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 10 }}>
              Examples
            </p>
            <Example
              scenario="Predict England win, England wins — Group Stage"
              points="3 pts"
              note="Correct outcome only"
            />
            <Example
              scenario="Predict England 2–1 Germany, ends 2–1 — Group Stage"
              points="5 pts"
              note="3 pts (correct outcome) + 2 pts (exact score)"
            />
            <Example
              scenario="Same as above, with Joker applied"
              points="10 pts"
              note="(3 + 2) × 2 — Joker doubles the total"
            />
            <Example
              scenario="Predict Spain 2–0, ends Spain 3–0 — Final"
              points="15 pts"
              note="Correct outcome in the Final — no exact score bonus"
            />
            <Example
              scenario="Correct Final prediction with Joker"
              points="30 pts"
              note="15 pts × 2 — maximum possible for a single match"
            />
          </div>
        </Section>

        {/* ── 3. Prediction Windows ── */}
        <Section icon="🗓️" title="Prediction Windows">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {[
              {
                round: 'Group Stage — Matchday 1',
                detail: 'Open immediately. Each match locks 60 minutes before its own kickoff.',
              },
              {
                round: 'Group Stage — Matchday 2',
                detail: 'Opens when the last Matchday 1 match kicks off. Locks 60 min before each match.',
              },
              {
                round: 'Group Stage — Matchday 3',
                detail: 'Opens when the last Matchday 2 match kicks off. Locks 60 min before each match.',
              },
              {
                round: 'Knockout Rounds (R32 → Final)',
                detail: 'Opens once teams are confirmed. Locks 60 minutes before each match.',
              },
              {
                round: 'Bonus Predictions',
                detail: 'World Cup Winner & Top Scorer — lock at the kickoff of Match 1 on June 11.',
                gold: true,
              },
            ].map(w => (
              <div key={w.round} style={{
                display: 'flex', gap: 12,
                padding: '10px 14px',
                background: w.gold ? 'rgba(212,147,74,0.05)' : 'var(--bg)',
                border: `1px solid ${w.gold ? 'rgba(212,147,74,0.2)' : 'var(--border)'}`,
                borderRadius: 10,
              }}>
                <div>
                  <p style={{ fontSize: 13, fontWeight: 600, color: w.gold ? 'var(--gold)' : 'var(--text)', marginBottom: 2 }}>
                    {w.round}
                  </p>
                  <p style={{ fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.5 }}>{w.detail}</p>
                </div>
              </div>
            ))}
          </div>
        </Section>

        {/* ── 4. Joker Rules ── */}
        <Section icon="⚡" title="Joker Rules">
          <div style={{
            background: 'rgba(212,147,74,0.06)',
            border: '1px solid rgba(212,147,74,0.2)',
            borderRadius: 10,
            padding: '12px 14px',
            marginBottom: 14,
          }}>
            <p style={{ fontSize: 13, color: 'var(--gold)', fontWeight: 700, marginBottom: 6 }}>
              7 Jokers total — one per round
            </p>
            <p style={{ fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.6 }}>
              MD1 · MD2 · MD3 · Round of 32 · Round of 16 · Quarter-Final · Semi-Final · Final
            </p>
          </div>
          <Bullet accent><strong style={{ color: 'var(--text)' }}>Doubles</strong> your total points for that match (correct outcome + exact score bonus × 2).</Bullet>
          <Bullet accent>Must be placed before the match locks (60 min before kickoff).</Bullet>
          <Bullet accent>Can be moved to a different match in the same round while still unlocked.</Bullet>
          <Bullet>An unused Joker is <strong style={{ color: 'var(--text)' }}>lost</strong> — it does not carry over or auto-apply.</Bullet>
          <Bullet>You can only place one Joker per round — placing it on a new match removes the old one.</Bullet>

          <div style={{ marginTop: 14, marginBottom: 4 }}>
            <p style={{ fontSize: 12, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 10 }}>
              Example
            </p>
            <Example
              scenario="Correct Group Stage pick with Joker (exact score)"
              points="10 pts"
              note="(3 + 2) × 2"
            />
            <Example
              scenario="Correct Final pick with Joker (outcome only)"
              points="30 pts"
              note="15 × 2 — maximum possible single-match score"
            />
          </div>
        </Section>

        {/* ── 5. Bonus Predictions ── */}
        <Section icon="🏆" title="Bonus Predictions">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 14 }}>
            <div style={{
              display: 'flex', justifyContent: 'space-between', alignItems: 'center',
              padding: '12px 14px',
              background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 10,
            }}>
              <div>
                <p style={{ fontSize: 13, fontWeight: 600 }}>🏆 World Cup Winner</p>
                <p style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>Pick the tournament winner before June 11</p>
              </div>
              <span style={{ fontFamily: 'var(--font-heading)', fontSize: 22, color: 'var(--gold)' }}>15 pts</span>
            </div>
            <div style={{
              display: 'flex', justifyContent: 'space-between', alignItems: 'center',
              padding: '12px 14px',
              background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 10,
            }}>
              <div>
                <p style={{ fontSize: 13, fontWeight: 600 }}>👟 Top Scorer (Golden Boot)</p>
                <p style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>Pick the top scorer before June 11</p>
              </div>
              <span style={{ fontFamily: 'var(--font-heading)', fontSize: 22, color: 'var(--gold)' }}>10 pts</span>
            </div>
          </div>
          <Bullet accent>Both predictions lock at the kickoff of Match 1 — <strong style={{ color: 'var(--text)' }}>June 11, 2026</strong>.</Bullet>
          <Bullet accent>If the Golden Boot is shared, anyone who predicted any of the tied players earns the full <strong style={{ color: 'var(--text)' }}>10 pts</strong>.</Bullet>
          <Bullet>You can update your picks anytime before the June 11 deadline.</Bullet>
        </Section>

        {/* ── 6. Prize Pool ── */}
        <Section icon="💰" title="Prize Pool">
          <div style={{
            background: 'var(--bg)', border: '1px solid var(--border)',
            borderRadius: 10, padding: '12px 14px', marginBottom: 14,
            display: 'flex', justifyContent: 'space-between', alignItems: 'center',
          }}>
            <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>Entry fee</span>
            <span style={{ fontFamily: 'var(--font-heading)', fontSize: 22, color: 'var(--gold)' }}>₹500 per player</span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 14 }}>
            {[
              { label: '🥇 1st Place',  pct: '50%', color: '#D4934A' },
              { label: '🥈 2nd Place',  pct: '25%', color: '#c0c7d0' },
              { label: '🥉 3rd Place',  pct: '15%', color: '#cd7f32' },
              { label: '🎭 ???',        pct: '10%', color: 'var(--text-muted)', mystery: true },
            ].map(p => (
              <div key={p.label} style={{
                display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                padding: '10px 14px',
                background: 'var(--bg)',
                border: `1px solid ${p.mystery ? 'rgba(212,147,74,0.12)' : 'var(--border)'}`,
                borderRadius: 8,
              }}>
                <span style={{ fontSize: 14 }}>{p.label}</span>
                <span style={{ fontFamily: 'var(--font-heading)', fontSize: 20, color: p.color }}>
                  {p.pct} of prize pool
                </span>
              </div>
            ))}
          </div>
          <Bullet>A 10% admin fee is deducted. Prize amounts shown on the Leaderboard are based on the remaining 90%.</Bullet>
          <Bullet>Prize pool grows as more players join — check the <Link to="/leaderboard" style={{ color: 'var(--accent)', textDecoration: 'none' }}>Leaderboard</Link> for the current total.</Bullet>
        </Section>

        {/* ── 7. Important Rules ── */}
        <Section icon="⚠️" title="Important Rules">
          <Bullet accent>Predictions must be submitted before the 60-minute kickoff lock.</Bullet>
          <Bullet accent>No edits are possible once a match has started.</Bullet>
          <Bullet accent>Late or missing predictions score <strong style={{ color: 'var(--text)' }}>0 points</strong> for that match.</Bullet>
          <Bullet accent>Other players' predictions are hidden until the match is finished.</Bullet>
          <Bullet>An unused Joker for a round is permanently lost — no auto-application.</Bullet>
          <Bullet>Points are calculated by the admin after each round completes.</Bullet>
          <Bullet>Tiebreakers: most exact scorelines → most correct outcomes.</Bullet>
          <Bullet>All decisions by the league admin are final.</Bullet>
        </Section>

        {/* Leaderboard link */}
        <div style={{ textAlign: 'center', marginTop: 8 }}>
          <Link to="/leaderboard" style={{ fontSize: 13, color: 'var(--text-muted)', textDecoration: 'none' }}>
            📊 View current standings →
          </Link>
        </div>

      </div>
    </div>
  )
}

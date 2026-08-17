import { createContext, useContext, useState, useEffect, useRef } from 'react'
import { supabase } from '../lib/supabase'

/**
 * Auth state, backed by the Supabase session.
 *
 * ── What changed from the World Cup version, and why ─────────────────────────
 *
 * The old AuthContext hand-rolled a session in localStorage and then held an
 * onSnapshot listener on users/{id} whose job was, in part, to detect deletion
 * and kick the player out. That listener caused the "your account has been
 * removed" false-eviction bug, and the fix — ignore snapshots where
 * `snap.metadata.fromCache`, then re-confirm with a one-off getDoc before
 * kicking — was careful, and is not portable: Supabase has no `fromCache`
 * metadata to check.
 *
 * It is also no longer needed. The session is a Supabase JWT now, and Supabase
 * tells us about real auth events through onAuthStateChange. So:
 *
 *   THE PROFILE QUERY CANNOT END A SESSION. A missing or unreadable `players`
 *   row is a data problem to surface, never a reason to destroy a login. The
 *   only things that sign a player out are an explicit signOut() and a
 *   SIGNED_OUT event from Supabase.
 *
 * That is the whole landmine defused — not by more careful checking, but by
 * removing the code path that could get it wrong.
 */

const AuthContext = createContext(null)

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null)
  const [profile, setProfile] = useState(null)
  const [loading, setLoading] = useState(true)
  const [profileError, setProfileError] = useState(null)
  // Whether this player has a PAID entry anywhere. The database enforces the
  // same rule on every write; this only decides what to show.
  const [hasPaid, setHasPaid] = useState(null)   // null = not yet known

  // Guards against a slow in-flight profile fetch resolving after a newer one
  // and overwriting it with stale data.
  const fetchIdRef = useRef(0)

  useEffect(() => {
    let active = true

    supabase.auth.getSession().then(({ data }) => {
      if (!active) return
      setSession(data.session ?? null)
      setLoading(false)
    })

    const { data: sub } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next ?? null)
      if (!next) setProfile(null)
    })

    return () => { active = false; sub.subscription.unsubscribe() }
  }, [])

  // Load the player profile whenever the signed-in user changes.
  useEffect(() => {
    const userId = session?.user?.id
    if (!userId) { setProfile(null); setProfileError(null); setHasPaid(null); return }

    const myFetch = ++fetchIdRef.current
    let active = true

    supabase
      .from('players')
      .select('id, username, full_name, tagline, profile_background, is_admin')
      .eq('id', userId)
      .maybeSingle()
      .then(({ data, error }) => {
        if (!active || myFetch !== fetchIdRef.current) return
        if (error) {
          // Surface it, do not act on it. A transient network failure must never
          // look like a deleted account.
          console.warn('[auth] profile fetch failed (session preserved):', error.message)
          setProfileError(error.message)
          return
        }
        setProfileError(data ? null : 'Your player profile is missing — contact the admin.')
        setProfile(data ?? null)
      })

    supabase.rpc('has_paid_entry').then(({ data, error }) => {
      if (!active || myFetch !== fetchIdRef.current) return
      // On error, assume UNPAID. Failing closed is right here: showing the gate
      // to someone who has paid is a moment's annoyance, while letting an unpaid
      // player in is a dispute about the pot.
      setHasPaid(error ? false : data === true)
    })

    return () => { active = false }
  }, [session?.user?.id])

  async function refreshPaid() {
    const { data, error } = await supabase.rpc('has_paid_entry')
    setHasPaid(error ? false : data === true)
  }

  async function refreshProfile() {
    const userId = session?.user?.id
    if (!userId) return
    const { data } = await supabase
      .from('players')
      .select('id, username, full_name, tagline, profile_background, is_admin')
      .eq('id', userId)
      .maybeSingle()
    if (data) setProfile(data)
  }

  const value = {
    session,
    user:     session?.user ?? null,
    profile,
    username: profile?.username ?? null,
    isAdmin:  profile?.is_admin === true,
    hasPaid,
    loading,
    profileError,
    refreshProfile,
    refreshPaid,
  }

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>')
  return ctx
}

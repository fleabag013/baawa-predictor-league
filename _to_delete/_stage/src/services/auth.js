import { supabase } from '../lib/supabase'

/**
 * Username + 6-digit PIN, implemented on top of Supabase Auth.
 *
 * Players see the same login they had in the World Cup app. Underneath it is an
 * ordinary email/password account: the email is synthesised from the username
 * and the PIN is the password.
 *
 * Why not a `pin_hash` column, as the handoff doc proposed? Because a custom PIN
 * table means no `auth.uid()`, and without `auth.uid()` no RLS policy can say
 * "this row is mine". Every write would go back through a service-role Vercel
 * endpoint — exactly the architecture this rebuild exists to delete. This way
 * the casual UX survives and the database can defend itself.
 *
 * What this also fixes: the World Cup stored the six digits in PLAINTEXT on the
 * user document (`addDoc(users, { ..., pin, ... })`), readable by anyone who
 * could read the collection and visible in the admin panel. Here the PIN is
 * bcrypt-hashed inside auth.users and nobody can read it back, admin included.
 *
 * ── Supabase project settings this depends on ────────────────────────────────
 *  * Email confirmation MUST be disabled (Auth → Providers → Email). These
 *    addresses are synthetic and no confirmation mail can ever be delivered.
 *  * Leave rate limiting ON. A 6-digit PIN is only a million combinations; the
 *    rate limiter is what makes that acceptable for a friends' league.
 */

const EMAIL_DOMAIN = 'bpl.internal'

/** Usernames are unique case-insensitively, so lowercasing is lossless here —
 *  and it makes login case-insensitive for free. */
function usernameToEmail(username) {
  return `${username.trim().toLowerCase()}@${EMAIL_DOMAIN}`
}

const PIN_RE      = /^\d{6}$/
const USERNAME_RE = /^[A-Za-z0-9_]{3,20}$/

/**
 * Is this username free? Callable before any session exists.
 * Backed by a SECURITY DEFINER function, because an anonymous visitor cannot
 * read the players table (and should not be able to enumerate it).
 */
export async function isUsernameAvailable(username) {
  const { data, error } = await supabase.rpc('username_available', {
    p_username: username.trim(),
  })
  if (error) throw new Error('Could not check that username — please try again.')
  return data === true
}

export async function signUp({ username, fullName, pin }) {
  const name = username.trim()
  if (!USERNAME_RE.test(name)) {
    throw new Error('Username must be 3-20 letters, numbers or underscores.')
  }
  if (!PIN_RE.test(pin)) throw new Error('Your PIN must be 6 digits.')

  const { data, error } = await supabase.auth.signUp({
    email:    usernameToEmail(name),
    password: pin,
    options: { data: { username: name, full_name: fullName?.trim() ?? null } },
  })

  if (error) {
    // The players trigger raises a friendly message on a duplicate username, and
    // rolls the auth user back with it, so there is never an orphaned login.
    if (/already taken/i.test(error.message)) throw new Error('That username is already taken.')
    if (/already registered/i.test(error.message)) throw new Error('That username is already taken.')
    throw new Error(error.message)
  }
  return data.user
}

export async function signIn({ username, pin }) {
  const { data, error } = await supabase.auth.signInWithPassword({
    email:    usernameToEmail(username),
    password: pin,
  })
  if (error) {
    // Never distinguish "no such username" from "wrong PIN" — that turns the
    // login form into a username oracle for anyone brute-forcing PINs.
    throw new Error('Wrong username or PIN.')
  }
  return data.user
}

export async function signOut() {
  const { error } = await supabase.auth.signOut()
  if (error) throw new Error(error.message)
}

/** Changing your own PIN. The admin cannot read a PIN any more, only reset one
 *  (via a service-role password update in an api/ route). */
export async function changePin({ newPin }) {
  if (!PIN_RE.test(newPin)) throw new Error('Your PIN must be 6 digits.')
  const { error } = await supabase.auth.updateUser({ password: newPin })
  if (error) throw new Error(error.message)
}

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
 *  * CAPTCHA (Turnstile) backs the rate limiter up. Switch it on in Supabase
 *    only once a build with VITE_TURNSTILE_SITE_KEY is live, or every login is
 *    refused. See components/HumanCheck.jsx.
 */

const EMAIL_DOMAIN = 'bpl.internal'

/** The address a NEW account is created with. Only used at signup — sign-in
 *  looks the real address up, so a later rename cannot strand anyone. */
function newAccountEmail(username) {
  return `${username.trim().toLowerCase()}@${EMAIL_DOMAIN}`
}

const PIN_RE      = /^\d{6}$/
const USERNAME_RE = /^[A-Za-z0-9_]{3,20}$/

/**
 * The refusals that have nothing to do with the PIN. Supabase makes both before
 * it looks at the password, so saying so gives nothing away, and "wrong PIN"
 * would send somebody off to have a perfectly good PIN reset.
 */
function notThePin(error) {
  if (error.code === 'captcha_failed' || /captcha/i.test(error.message ?? '')) {
    return 'The human check did not go through. Try again, and if it keeps '
         + 'happening turn off any ad blocker for this site.'
  }
  if (error.status === 429 || error.code === 'over_request_rate_limit') {
    return 'Too many attempts from this connection. Wait a few minutes and try again.'
  }
  return null
}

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

/**
 * Is registration open?
 *
 * Asked before the signup form is drawn, by a visitor with no session — which
 * is why it goes through a SECURITY DEFINER function rather than reading
 * settings directly. Fails OPEN: if the check itself errors, show the form and
 * let the database refuse, because a network blip must not lock out a league
 * that is actually taking entries.
 */
export async function signupsOpen() {
  try {
    const { data, error } = await supabase.rpc('signups_open')
    if (error) return true
    return data !== false
  } catch {
    return true
  }
}

export async function signUp({ username, fullName, pin, captchaToken }) {
  const name = username.trim()
  if (!USERNAME_RE.test(name)) {
    throw new Error('Username must be 3-20 letters, numbers or underscores.')
  }
  if (!PIN_RE.test(pin)) throw new Error('Your PIN must be 6 digits.')

  const { data, error } = await supabase.auth.signUp({
    email:    newAccountEmail(name),
    password: pin,
    options: { data: { username: name, full_name: fullName?.trim() ?? null }, captchaToken },
  })

  if (error) {
    const other = notThePin(error)
    if (other) throw new Error(other)
    // The players trigger raises a friendly message on a duplicate username, and
    // rolls the auth user back with it, so there is never an orphaned login.
    if (/already taken/i.test(error.message)) throw new Error('That username is already taken.')
    if (/already registered/i.test(error.message)) throw new Error('That username is already taken.')
    // Signups turned off in the Supabase dashboard once a league is under way.
    // Without this the player sees "Signups not allowed for this instance",
    // which reads like the app is broken rather than like a door that is shut
    // on purpose — and the difference decides whether they message you or give
    // up.
    if (/signups? not allowed|signup is disabled|sign ?ups are disabled/i.test(error.message)) {
      throw new Error(
        'Entries are closed — this league has already kicked off. '
        + 'Ask the admin to let you know when the next one opens.')
    }
    throw new Error(error.message)
  }
  return data.user
}

export async function signIn({ username, pin, captchaToken }) {
  // Resolve the username to whatever address the account was actually created
  // with, rather than deriving it. Deriving it broke the moment somebody renamed
  // themselves: the players row moved, the auth email did not, and they were
  // locked out with a message blaming their PIN.
  const { data: email, error: lookupError } = await supabase.rpc('login_email', {
    p_username: username,
  })

  // An unknown username and a wrong PIN must be indistinguishable, or the login
  // form becomes an account oracle for anyone brute-forcing six digits.
  if (lookupError || !email) throw new Error('Wrong username or PIN.')

  const { data, error } = await supabase.auth.signInWithPassword({
    email, password: pin, options: { captchaToken },
  })
  if (error) throw new Error(notThePin(error) ?? 'Wrong username or PIN.')
  return data.user
}

/** Change your display handle. Safe now that sign-in resolves the address
 *  instead of deriving it — nothing else has to move with it. */
export async function changeUsername(playerId, next) {
  const name = next.trim()
  if (!USERNAME_RE.test(name)) {
    throw new Error('Username must be 3-20 letters, numbers or underscores.')
  }
  if (!(await isUsernameAvailable(name))) throw new Error('That username is already taken.')
  const { error } = await supabase.from('players').update({ username: name }).eq('id', playerId)
  if (error) {
    if (error.code === '23505') throw new Error('That username is already taken.')
    throw new Error(error.message)
  }
}

export async function setTagline(playerId, tagline) {
  const t = (tagline ?? '').trim().slice(0, 120)
  const { error } = await supabase.from('players').update({ tagline: t || null }).eq('id', playerId)
  if (error) throw new Error(error.message)
}

/** Your club. Cosmetic — nothing scores from it, and it can be changed freely. */
export async function updateClub(playerId, club) {
  const { error } = await supabase
    .from('players').update({ club: club || null }).eq('id', playerId)
  if (error) throw new Error(error.message)
}

export async function signOut() {
  // The dashboard cache outlives the tab now, so signing out has to take it
  // with it — otherwise the next person to open the app on a shared phone
  // gets a flash of the previous player's points before the login screen.
  try { localStorage.removeItem('bpl_dash') } catch { /* ignore */ }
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

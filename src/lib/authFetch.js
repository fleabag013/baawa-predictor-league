/**
 * Retry a request once when the access token has just expired.
 *
 * The bug this fixes: leave a tab open past the token's lifetime, come back,
 * and the first queries fire with the stale token. supabase-js does refresh
 * automatically, but the refresh and those queries race — the queries lose,
 * PostgREST answers 401 with a JWT error, and the page renders as though the
 * data simply was not there. On the profile that meant an empty page until a
 * manual reload, because a failed load and an unknown player look identical.
 *
 * Fixing it at the fetch layer rather than in each page is deliberate: there
 * are dozens of call sites and they would not all remember.
 *
 * Three properties worth keeping:
 *
 *   - ONE refresh, however many requests race into the same expiry, and it is
 *     supabase-js's own refresh rather than a second one competing with it.
 *     A refresh token may be spent once; two refreshes racing means the loser
 *     is told the token was already used, and the client's answer to that is
 *     to sign the player out.
 *   - Never retry /auth/v1/ itself. Retrying a failed refresh with the same
 *     dead token is a loop.
 *   - Retry exactly once. If the second attempt still says 401, the token is
 *     not the problem and the caller should see the error.
 */
export function createAuthAwareFetch(getClient, baseFetch = fetch) {
  let refreshing = null

  return async function authAwareFetch(input, init = {}, retried = false) {
    const res = await baseFetch(input, init)
    if (res.status !== 401 || retried) return res

    const url = typeof input === 'string' ? input : (input?.url ?? '')
    if (url.includes('/auth/v1/')) return res

    const client = getClient()
    if (!client) return res

    try {
      // getSession(), NOT refreshSession().
      //
      // This is the fix for players being silently signed out. Refresh tokens
      // rotate: each one may be spent once. `autoRefreshToken: true` means
      // supabase-js is already running its own refresh loop in the background,
      // and refreshSession() here forced a SECOND, competing refresh. Whichever
      // lost the race got "Invalid Refresh Token: Already Used", and the client
      // responds to that by clearing the stored session — so the next time you
      // opened the app you were at the login screen with no idea why.
      //
      // getSession() returns the current token and refreshes only if it has
      // actually expired, under the same internal lock the background loop
      // uses. One refresh, one winner, no matter who asks.
      //
      // Sharing the promise below still matters for a different reason: it
      // keeps a burst of simultaneous 401s from queueing four separate waits
      // on that lock.
      refreshing ??= client.auth.getSession()
        .finally(() => { refreshing = null })
      const { data, error } = await refreshing
      if (error || !data?.session?.access_token) return res

      const headers = new Headers(init.headers ?? {})
      headers.set('Authorization', `Bearer ${data.session.access_token}`)
      return authAwareFetch(input, { ...init, headers }, true)
    } catch {
      return res
    }
  }
}

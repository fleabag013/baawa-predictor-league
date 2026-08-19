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
 *   - ONE refresh, however many requests race into the same expiry. A page
 *     mount fires four queries; without sharing the promise that is four
 *     refresh calls, and a refresh token can only be spent once — the losers
 *     would get 400s and sign the player out.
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
      // Shared, so simultaneous 401s spend one refresh token between them.
      refreshing ??= client.auth.refreshSession()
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

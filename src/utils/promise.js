/**
 * Settle, one way or the other.
 *
 * A rejected request settles; a request that simply never comes back does not,
 * and neither branch of the caller ever runs. That is the worse failure of the
 * two on a phone, because every screen that reads "still loading" from a null
 * shows a spinner — so a stalled connection is a permanently blank page with
 * nothing on it to explain why.
 *
 * Lived in AuthContext as a private helper; the dashboard needs the same
 * guarantee, and two copies of a timeout is how the two drift apart.
 */
export function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error(`timed out after ${ms}ms`)), ms)),
  ])
}

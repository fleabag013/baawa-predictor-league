import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'

/**
 * Cloudflare Turnstile: the "are you human" check on login and signup.
 *
 * Usernames are public on the guest leaderboard and a PIN is six digits, so
 * without this a script can simply try them all. Supabase verifies the token on
 * its own side (Auth → Bot and Abuse Protection), which is what makes it
 * worth having: calling the API directly does not get round it.
 *
 * Most people never see anything. `interaction-only` keeps the widget hidden
 * unless Cloudflare wants a tick.
 *
 * Two rules keep this from locking the league out:
 *  * No VITE_TURNSTILE_SITE_KEY means no check at all, so the code can ship
 *    before the setting is switched on.
 *  * If the widget cannot load (an ad blocker, Cloudflare down) the sign-in is
 *    still sent, without a token. Supabase decides whether to accept it. The
 *    browser is never the thing enforcing this.
 */
const SITE_KEY   = import.meta.env.VITE_TURNSTILE_SITE_KEY
const SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
const LOAD_MS    = 10_000
const ANSWER_MS  = 60_000

let loading = null
function loadTurnstile() {
  if (window.turnstile) return Promise.resolve(window.turnstile)
  loading ??= new Promise((resolve, reject) => {
    const s = document.createElement('script')
    const fail = () => {
      clearTimeout(timer)
      s.remove()
      loading = null            // so the next visit to the page tries again
      reject(new Error('Turnstile did not load'))
    }
    const timer = setTimeout(fail, LOAD_MS)
    s.src = SCRIPT_URL
    s.async = true
    s.onerror = fail
    s.onload = () => {
      if (!window.turnstile) return fail()
      clearTimeout(timer)
      resolve(window.turnstile)
    }
    document.head.appendChild(s)
  })
  return loading
}

/**
 * ref.getToken()  resolves to a token, waiting for one if need be, or to
 *                 undefined when there is no check to pass. A token works once,
 *                 so taking it uses it up.
 * ref.reset()     fetches a fresh one. Call it after any failed attempt.
 */
const HumanCheck = forwardRef(function HumanCheck(_props, ref) {
  const box     = useRef(null)
  const widget  = useRef(null)
  const token   = useRef(null)
  const broken  = useRef(false)
  const waiting = useRef([])

  useEffect(() => {
    if (!SITE_KEY) return
    let live = true
    broken.current = false

    const answer = value => {
      const queue = waiting.current
      waiting.current = []
      if (queue.length === 0) { token.current = value ?? null; return }
      token.current = null
      queue.forEach(resolve => resolve(value))
    }
    const giveUp = () => { broken.current = true; answer(undefined) }

    loadTurnstile().then(turnstile => {
      if (!live) return
      widget.current = turnstile.render(box.current, {
        sitekey: SITE_KEY,
        appearance: 'interaction-only',
        size: 'flexible',
        theme: document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark',
        callback: t => { broken.current = false; answer(t) },
        // Tokens last five minutes. Turnstile fetches the replacement itself.
        'expired-callback': () => { token.current = null },
        'error-callback': () => { giveUp(); return true },
      })
    }).catch(() => { if (live) giveUp() })

    return () => {
      live = false
      answer(undefined)
      token.current = null
      if (widget.current != null) {
        try { window.turnstile?.remove(widget.current) } catch { /* already gone */ }
        widget.current = null
      }
    }
  }, [])

  useImperativeHandle(ref, () => ({
    getToken() {
      if (!SITE_KEY) return Promise.resolve(undefined)
      if (token.current) {
        const t = token.current
        token.current = null
        return Promise.resolve(t)
      }
      if (broken.current) return Promise.resolve(undefined)
      return new Promise((resolve, reject) => {
        const settle = value => { clearTimeout(timer); resolve(value) }
        const timer = setTimeout(() => {
          waiting.current = waiting.current.filter(w => w !== settle)
          reject(new Error('The human check timed out. Please try again.'))
        }, ANSWER_MS)
        waiting.current.push(settle)
      })
    },
    reset() {
      token.current = null
      if (widget.current == null) return
      broken.current = false
      try { window.turnstile?.reset(widget.current) } catch { broken.current = true }
    },
  }), [])

  return SITE_KEY ? <div ref={box} data-human-check style={{ marginTop: 12 }} /> : null
})

export default HumanCheck

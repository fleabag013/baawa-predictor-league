import { createClient } from '@supabase/supabase-js'
import { createAuthAwareFetch } from './authFetch'

/**
 * The browser Supabase client.
 *
 * VITE_ prefixed vars are bundled into the client, so ONLY the anon key belongs
 * here. The service_role key bypasses every RLS policy in the database — it
 * lives in Vercel environment variables for api/*.js and nowhere else. If it
 * ever appears in a VITE_ var, every anti-cheat policy in the schema is void.
 */
const URL = import.meta.env.VITE_SUPABASE_URL
const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY

// Without these, createClient throws "supabaseUrl is required" and React never
// mounts — a blank white page and a console message nobody sees on a phone. The
// most likely cause is a deploy where the environment variables were never set,
// so say that on the page itself rather than in the console.
if (!URL || !KEY) {
  const missing = [!URL && 'VITE_SUPABASE_URL', !KEY && 'VITE_SUPABASE_ANON_KEY']
    .filter(Boolean).join(' and ')
  document.body.innerHTML = `
    <div style="font-family:system-ui;max-width:34rem;margin:15vh auto;padding:0 1.5rem;
                color:#E8EEF4;background:#0D1117;line-height:1.6">
      <h1 style="font-size:1.1rem;margin:0 0 .75rem">Configuration missing</h1>
      <p style="color:#6B87A4;margin:0 0 .75rem">
        ${missing} ${!URL && !KEY ? 'are' : 'is'} not set, so the app cannot reach its database.
      </p>
      <p style="color:#6B87A4;margin:0">
        Locally: copy <code style="color:#38BDF8">.env.example</code> to
        <code style="color:#38BDF8">.env</code> and fill it in.
        On Vercel: add them under Settings &rarr; Environment Variables, then redeploy.
      </p>
    </div>`
  throw new Error(`${missing} missing — see the page for details.`)
}

// Assigned below. The custom fetch needs the client in order to refresh, and
// the client needs the custom fetch in order to be built — so it reads the
// client lazily, at the moment a request actually fails.
let client = null

export const supabase = createClient(
  URL,
  KEY,
  {
    auth: {
      persistSession:     true,
      autoRefreshToken:   true,
      detectSessionInUrl: false,   // no magic links or OAuth redirects in this app
    },
    // A token that expired while the tab was in the background makes the first
    // query after waking fail with a 401 before autoRefreshToken has finished.
    // This retries that one request rather than letting the page decide an
    // empty result means "nothing to show".
    global: { fetch: createAuthAwareFetch(() => client) },
  }
)

client = supabase

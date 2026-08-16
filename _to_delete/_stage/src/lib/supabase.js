import { createClient } from '@supabase/supabase-js'

/**
 * The browser Supabase client.
 *
 * VITE_ prefixed vars are bundled into the client, so ONLY the anon key belongs
 * here. The service_role key bypasses every RLS policy in the database — it
 * lives in Vercel environment variables for api/*.js and nowhere else. If it
 * ever appears in a VITE_ var, every anti-cheat policy in the schema is void.
 */
export const supabase = createClient(
  import.meta.env.VITE_SUPABASE_URL,
  import.meta.env.VITE_SUPABASE_ANON_KEY,
  {
    auth: {
      persistSession:     true,
      autoRefreshToken:   true,
      detectSessionInUrl: false,   // no magic links or OAuth redirects in this app
    },
  }
)

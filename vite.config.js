import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// The World Cup config proxied /football-api/* so the browser could reach
// football-data.org with the key injected server-side. Nothing in the client
// touches that API any more — api/sync.js does, from Vercel — so the proxy is gone.
export default defineConfig({
  plugins: [react()],
})

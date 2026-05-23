import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig(({ mode }) => {
  // Load all env vars (not just VITE_ prefixed) so the proxy can use the key
  // server-side — the key is never exposed in the browser bundle.
  const env = loadEnv(mode, process.cwd(), '')

  return {
    plugins: [react()],
    server: {
      proxy: {
        // /football-api/* → https://api.football-data.org/v4/*
        // Auth header injected here so it never crosses the browser.
        '/football-api': {
          target:      'https://api.football-data.org',
          changeOrigin: true,
          rewrite:     path => path.replace(/^\/football-api/, '/v4'),
          headers: {
            'X-Auth-Token': env.VITE_FOOTBALL_API_KEY ?? '',
          },
        },
      },
    },
  }
})

// Vercel serverless function — proxies requests to football-data.org
// and injects the API key server-side so it never reaches the browser bundle.
//
// Route: /api/football/<anything>  →  https://api.football-data.org/v4/<anything>
// The [...path] catch-all matches any sub-path, e.g.:
//   /api/football/competitions/WC/matches?season=2026
//   /api/football/competitions/PL/matches?dateFrom=…
//   /api/football/matches/12345

export default async function handler(req, res) {
  const { path } = req.query

  // Reconstruct the query string from the original URL
  const raw = req.url ?? ''
  const qIndex = raw.indexOf('?')
  const qs = qIndex !== -1 ? raw.slice(qIndex) : ''

  const apiUrl = `https://api.football-data.org/v4/${path.join('/')}${qs}`

  try {
    const apiRes = await fetch(apiUrl, {
      headers: {
        'X-Auth-Token': process.env.VITE_FOOTBALL_API_KEY ?? '',
      },
    })

    const body = await apiRes.json()
    res.status(apiRes.status).json(body)
  } catch (err) {
    res.status(502).json({ message: `Proxy error: ${err.message}` })
  }
}

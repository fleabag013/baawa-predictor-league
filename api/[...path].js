// Vercel serverless function — proxies all /api/* requests to football-data.org
// and injects the API key server-side so it never reaches the browser bundle.
//
// Route: /api/<anything>  →  https://api.football-data.org/v4/<anything>
// e.g. /api/competitions/WC/matches?season=2026
//      /api/competitions/PL/matches?dateFrom=…
//      /api/matches/12345

export default async function handler(req, res) {
  const segments = req.query.path // array from [...path] catch-all

  // Reconstruct the target path and query string
  const apiPath = Array.isArray(segments) ? segments.join('/') : (segments ?? '')
  const raw     = req.url ?? ''
  const qIndex  = raw.indexOf('?')
  const qs      = qIndex !== -1 ? raw.slice(qIndex) : ''

  const apiUrl = `https://api.football-data.org/v4/${apiPath}${qs}`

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

// Vercel serverless function — proxies requests to football-data.org.
// Called via a vercel.json route that passes the API path as __p:
//   /api/competitions/WC/matches?season=2026
//   → /api/proxy?__p=competitions/WC/matches&season=2026
// The X-Auth-Token header is injected server-side from process.env.

export default async function handler(req, res) {
  // __p is the football-data.org sub-path; all other query params are
  // forwarded as-is to the upstream API.
  const { __p, ...upstream } = req.query
  const apiPath = Array.isArray(__p) ? __p[0] : (__p ?? '')

  const qs = new URLSearchParams(upstream).toString()
  const apiUrl = `https://api.football-data.org/v4/${apiPath}${qs ? `?${qs}` : ''}`

  try {
    const apiRes = await fetch(apiUrl, {
      headers: { 'X-Auth-Token': process.env.VITE_FOOTBALL_API_KEY ?? '' },
    })
    const body = await apiRes.json()
    res.status(apiRes.status).json(body)
  } catch (err) {
    res.status(502).json({ message: `Proxy error: ${err.message}` })
  }
}

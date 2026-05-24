// Debug endpoint — confirms the serverless function layer is reachable.
// Visit /api/ping to verify. Remove before final production launch.
export default function handler(req, res) {
  res.json({ ok: true, env: !!process.env.VITE_FOOTBALL_API_KEY })
}

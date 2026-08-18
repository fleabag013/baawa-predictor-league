import { useState } from 'react'

/**
 * Light/dark switch.
 *
 * index.css carries a full [data-theme="light"] palette (the warm original BPL
 * colours) alongside the dark Mountain default, and main.jsx re-applies the
 * saved choice before React mounts — so this is only the switch.
 *
 * Lives in the footer, which App.jsx renders outside <Routes>, so it is at the
 * bottom of every page rather than only the dashboard. It used to be declared
 * inside Dashboard.jsx, which is why it was only ever reachable from there.
 */
export default function ThemeToggle() {
  const [light, setLight] = useState(
    () => document.documentElement.getAttribute('data-theme') === 'light'
  )

  function toggle() {
    const next = !light
    setLight(next)
    if (next) {
      document.documentElement.setAttribute('data-theme', 'light')
      localStorage.setItem('bpl_theme', 'light')
    } else {
      document.documentElement.removeAttribute('data-theme')
      localStorage.setItem('bpl_theme', 'dark')
    }
  }

  return (
    <button onClick={toggle} className="nav-btn" aria-label="Switch between light and dark"
      style={{ fontSize: 12, padding: '7px 16px', borderRadius: 20, border: '1px solid var(--border)' }}>
      {light ? '☽ Dark mode' : '☀ Light mode'}
    </button>
  )
}

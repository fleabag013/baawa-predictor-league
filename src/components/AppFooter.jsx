import ThemeToggle from './ThemeToggle'

/**
 * Rendered once in App.jsx, outside <Routes>, so it appears on every page —
 * same as the World Cup build.
 *
 * The credit line is deliberately not clickable; .app-footer sets
 * pointer-events: none to guarantee it. The theme button therefore cannot live
 * inside that element — it sits above it, in a wrapper that still takes clicks.
 */
export default function AppFooter() {
  return (
    <>
      <div style={{ textAlign: 'center', padding: '18px 0 0' }}>
        <ThemeToggle />
      </div>
      <div className="app-footer">Made with love · vivan, joie, ilu &amp; kush</div>
    </>
  )
}

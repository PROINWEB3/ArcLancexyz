import './styles/arclance.css'

import { createRoot } from 'react-dom/client'
import { AppBoundary } from './boot/AppBoundary'

// The ArcLance UI lives in index.html and src/legacy. React only hosts the top-level error
// boundary that starts the app and shows a recovery screen if startup fails.
async function start() {
  // Arc Studio's preview records network calls and console output (sent to the parent frame). That is only for the
  // development server inside Studio. Vite removes this block from the production build, so the live site never loads it.
  if (import.meta.env.DEV) {
    await import('./tracing')
    await import('./console-capture')
  }
  const host = document.getElementById('arclance-boundary-root')
  if (host) {
    createRoot(host).render(<AppBoundary />)
  }
}

void start()

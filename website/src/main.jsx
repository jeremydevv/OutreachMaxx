import React from 'react'
import { createRoot, hydrateRoot } from 'react-dom/client'
import '@fontsource/ibm-plex-sans/latin-400.css'
import '@fontsource/ibm-plex-sans/latin-500.css'
import '@fontsource/ibm-plex-sans/latin-600.css'
import '@fontsource/ibm-plex-sans/latin-700.css'
import './style.css'
import './auth.css'
import './pages.css'
import './responsive.css'
import { App } from './App.jsx'
import { isAuth, routeFor } from '../shared/site.js'
import { readHandoff } from './handoff.js'

const root = document.getElementById('root')
const path = routeFor(location.pathname)
const environment = document.documentElement.dataset.environment || 'local'
const { accountSite = 'https://outreachmaxx.org', operator } = document.documentElement.dataset
const handoff = isAuth(path) ? readHandoff(path) : undefined
const app = <App path={path} environment={environment} handoff={handoff} accountSite={accountSite} operator={operator} />
const prerendered = root.hasChildNodes()
const mounted = prerendered ? hydrateRoot(root, app) : createRoot(root)
if (!prerendered) mounted.render(app)

if (path === '/desktop/authorize' || path === '/desktop/connect') {
  // Desktop launchers can reuse a browser tab. A second request may change
  // just the fragment, so discard the previous approval and all pending UI.
  let revision = 0
  window.addEventListener('hashchange', () => {
    const handoff = readHandoff(path)
    mounted.render(<App key={++revision} path={path} environment={environment} handoff={handoff} accountSite={accountSite} operator={operator} />)
  })
}

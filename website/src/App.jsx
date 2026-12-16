import React from 'react'
import { ArrowLeft, ArrowRight, FileQuestion } from 'lucide-react'
import { Header, Footer, contact } from './ui.jsx'
import { Home } from './Home.jsx'
import { Project } from './Project.jsx'
import { Downloads } from './Downloads.jsx'
import { Connections } from './Connections.jsx'
import { AuthPage } from './AuthPage.jsx'
import { policies } from './policies.jsx'
import { isAuth, support } from '../shared/site.js'

function Policy({ path, operator }) {
  const { title, body } = policies(operator)[path.slice(1)]
  const sections = React.Children.toArray(body.props.children)
  const headings = sections.filter((item) => item.type === 'h2')
  const id = (item) => 'section-' + (headings.indexOf(item) + 1)
  return (
    <main id="main" className="wrap policy">
      <nav className="policy-nav" aria-label="Sections">
        <a href="/" className="inline-link">
          <ArrowLeft size={16} /> Home
        </a>
        <strong>On this page</strong>
        {headings.map((h) => (
          <a href={'#' + id(h)} key={id(h)}>
            {h.props.children.replace(/^\d+\. /, '')}
          </a>
        ))}
      </nav>
      <article>
        <h1>{title}</h1>
        <p className="policy-meta">
          Effective December 16, 2026 · <a href={contact}>{support}</a>
        </p>
        {sections.map((item) =>
          item.type === 'h2' ? React.cloneElement(item, { id: id(item) }) : item
        )}
        <a className="inline-link" href={path === '/privacy' ? '/terms' : '/privacy'}>
          {path === '/privacy' ? 'Terms of service' : 'Privacy policy'}
          <ArrowRight size={17} />
        </a>
      </article>
    </main>
  )
}
function Missing() {
  return (
    <main id="main" className="inner missing">
      <div className="page-heading">
        <span className="feature-symbol">
          <FileQuestion size={29} />
        </span>
        <small>404</small>
        <h1>Page not found</h1>
        <p>That link may have moved or expired.</p>
      </div>
      <div className="actions">
        <a href="/" className="button primary">
          <ArrowLeft size={16} /> Back home
        </a>
        <a href="/download" className="button secondary">
          Downloads
        </a>
      </div>
    </main>
  )
}
export function App({ path, environment, handoff, accountSite, operator }) {
  if (isAuth(path)) return <AuthPage accountSite={accountSite} path={path} environment={environment} handoff={handoff} />
  const Page =
    {
      '/': Home,
      '/download': Downloads,
      '/connections': Connections,
      '/project': Project,
      '/privacy': Policy,
      '/terms': Policy
    }[path] || Missing
  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <Header accountSite={accountSite} path={path} environment={environment} />
      <Page environment={environment} path={path} operator={operator} />
      <Footer environment={environment} />
    </>
  )
}

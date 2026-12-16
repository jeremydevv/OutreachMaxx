import React, { useEffect, useState } from 'react'
import { ArrowRight, Bug, Download, GitPullRequest, Github, Mail, Star } from 'lucide-react'
import { repo, support } from '../shared/site.js'
import { contact, External, Modal, RepoButton, opensDialog } from './ui.jsx'

export function Project() {
  const [feedback, showFeedback] = useState(false)
  const [info, setInfo] = useState(null)
  useEffect(() => {
    const controller = new AbortController()
    fetch('/api/github', { signal: controller.signal, redirect: 'error' })
      .then((r) => (r.ok ? r.json() : null))
      .then(setInfo)
      .catch(() => {})
    return () => controller.abort()
  }, [])
  return (
    <main id="main" className="inner project-page">
      <div className="page-heading">
        <h1>Project</h1>
        <p>Source code, releases and support for OutreachMaxx.</p>
      </div>
      <section className="repo-panel" id="github">
        <div className="repo-title">
          <Github size={26} />
          <h2>
            jeremydevv <span>/</span> OutreachMaxx
          </h2>
        </div>
        <p>
          OutreachMaxx runs on Electron and React. The desktop app uses Go for public source lookups
          and Rust to check contact information.
        </p>
        <div className="repo-actions">
          <RepoButton />
          {Number.isSafeInteger(info?.stars) && info.stars > 0 && (
            <span className="count">
              <Star size={16} />
              {info.stars}
            </span>
          )}
          <External href={repo + '/releases'}>Releases</External>
          <External href={repo + '/issues'}>Issues</External>
          <External href={repo + '/pulls'}>Pull requests</External>
        </div>
      </section>
      <section className="project-list" id="feedback">
        <article>
          <Download />
          <div>
            <h2>Desktop releases</h2>
            <p>Get the latest installers, release notes and SHA-256 checksums.</p>
            <a href="/download" className="inline-link">
              Desktop downloads <ArrowRight size={16} />
            </a>
          </div>
        </article>
        <article>
          <Bug />
          <div>
            <h2>Report an issue</h2>
            <p>You can report a bug or suggest a change without a GitHub account.</p>
            <button className="inline-link" {...opensDialog(() => showFeedback(true))}>
              Send feedback <ArrowRight size={16} />
            </button>
            <noscript>
              <a href={contact}>{support}</a>
            </noscript>
          </div>
        </article>
        <article>
          <GitPullRequest />
          <div>
            <h2>Contribute to the project</h2>
            <p>
              Check existing issues before opening a pull request. Include
              steps for testing your change and remove personal data from screenshots.
            </p>
            <External href={repo + '/blob/main/CONTRIBUTING.md'}>Contribution guide</External>
          </div>
        </article>
      </section>
      {feedback && (
        <Modal title="Share feedback" close={() => showFeedback(false)}>
          <div className="sheet-body">
            <p>
              Include your operating system, app version, what you tried and what happened. For a
              feature idea, tell us what you’re trying to do.
            </p>
            <p className="small">
              Remove names, messages, authorization links and credentials from screenshots or logs.
            </p>
            <a href={contact} className="support-address">
              {support}
            </a>
          </div>
          <div className="sheet-actions">
            <button className="button secondary" onClick={() => showFeedback(false)}>
              Cancel
            </button>
            <a className="button primary" href={contact + '?subject=OutreachMaxx%20feedback'}>
              <Mail size={17} /> Open email app
            </a>
          </div>
        </Modal>
      )}
    </main>
  )
}

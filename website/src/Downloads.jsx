import React, { useEffect, useState } from 'react'
import {
  ArrowRight,
  Check,
  Copy,
  Download,
  FileArchive,
  Monitor,
  Info,
  PackageOpen,
  RefreshCw
} from 'lucide-react'
import { platforms, repo } from '../shared/site.js'
import { External, Modal, opensDialog } from './ui.jsx'

function PlatformIcon({ platform }) {
  if (platform === 'linux') return <Monitor size={24} aria-hidden="true" />
  return platform === 'windows' ? (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M2 2h9.2v9.2H2zm10.8 0H22v9.2h-9.2zM2 12.8h9.2V22H2zm10.8 0H22V22h-9.2z" />
    </svg>
  ) : (
    <svg width="23" height="25" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M17.1 1c.2 1.4-.5 2.9-1.3 3.9-.9 1.1-2.4 1.9-3.8 1.8-.2-1.4.6-2.9 1.4-3.8A5.7 5.7 0 0 1 17.1 1ZM20.9 17c-.6 1.8-1.5 3.4-2.7 4.8-1.5 1.8-2.6 1.8-4.3 1-1.4-.6-2.6-.6-4.1 0-1.8.8-2.9.6-4.3-1.1C2.1 17.6.5 10.3 5.7 7.6c2.3-1.3 4.1-.1 5.9.4 1.5.4 4.8-2.9 8.2.2.4.3.7.7 1 1.1-3.4 2-3.6 6.1.1 7.7Z" />
    </svg>
  )
}
const size = (bytes) => (bytes / 1e6).toFixed(1) + ' MB'
const date = (v) =>
  new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC'
  }).format(new Date(v))

function FileDetails({ asset, platform, close }) {
  const [result, setResult] = useState('')
  const spec = platforms[platform]
  return (
    <Modal title={'OutreachMaxx for ' + spec.system} close={close} className="file-modal">
      <div className="sheet-body">
        <div className="file-id">
          <FileArchive size={22} />
          <div>
            <strong>{asset.name}</strong>
            <small>
              {spec.arch} · {size(asset.size)}
              {asset.published ? ' · ' + date(asset.published) : ''}
            </small>
          </div>
        </div>
        <div className="checksum">
          <div>
            <strong>SHA-256</strong>
            <button
              aria-label="Copy SHA-256 checksum"
              className="inline-link"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(asset.sha256)
                  setResult('Copied')
                } catch {
                  setResult('Select the text to copy')
                }
              }}
            >
              {result === 'Copied' ? <Check size={15} /> : <Copy size={15} />}
              <span aria-live="polite">{result || 'Copy'}</span>
            </button>
          </div>
          <code>{asset.sha256}</code>
        </div>
        <p className="small">
          Compare the SHA-256 hash of the downloaded file with this value before opening it.
        </p>
      </div>
      <div className="sheet-actions">
        {asset.notes && <External href={asset.notes}>Release notes</External>}
        <a
          className="button primary"
          href={asset.url}
          rel="noopener noreferrer"
        >
          <Download size={17} /> Download {asset.format}
        </a>
      </div>
    </Modal>
  )
}
function Catalog({ environment }) {
  const dev = environment !== 'production'
  const [data, setData] = useState(null)
  const [error, setError] = useState(false)
  const [attempt, retry] = useState(0)
  const [file, choose] = useState(null)
  useEffect(() => {
    let active = true
    setError(false)
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 10000)
    fetch('/api/catalog', { signal: controller.signal, redirect: 'error' })
      .then(async (r) => {
        if (!r.ok) throw Error()
        const next = await r.json()
        if (next.channel !== (dev ? 'preview' : 'stable') || !next.assets) throw Error()
        if (active) setData(next)
      })
      .catch(() => {
        if (active) setError(true)
      })
      .finally(() => clearTimeout(timeout))
    return () => {
      active = false
      controller.abort()
      clearTimeout(timeout)
    }
  }, [attempt, dev])
  const preview = !dev && data?.prereleases && !Object.keys(data.assets).length
  const assets = preview ? data.prereleases : data?.assets
  const items = Object.keys(platforms).filter((key) => assets?.[key])
  if (error)
    return (
      <div className="empty">
        <Info size={28} />
        <h2>Couldn’t load releases</h2>
        <p role="alert">Check your connection and try the download list again.</p>
        <button className="button secondary" onClick={() => retry(attempt + 1)}>
          <RefreshCw size={16} /> Try again
        </button>
      </div>
    )
  if (!data)
    return (
      <div className="empty" role="status">
        <span className="spinner" />
        Checking available builds…
      </div>
    )
  if (!items.length)
    return (
      <div className="empty">
        <div className="empty-icon">
          <PackageOpen size={27} />
        </div>
        <h2>{dev ? 'No prereleases available' : 'Stable releases'}</h2>
        <p>{data.live
          ? dev
            ? 'There are no prerelease installers for this channel.'
            : 'There are no stable installers on GitHub. You can build OutreachMaxx from source.'
          : 'The release list is unavailable. Check GitHub for downloads.'}</p>
        <External className="button primary" href={repo + '/releases'}>
          GitHub releases
        </External>
        <a className="inline-link" href="/#how-it-works">
          See how Spaces works <ArrowRight size={16} />
        </a>
      </div>
    )
  return (
    <>
      {(preview || dev) && (
        <div className="release-channel">
          <h2>Prerelease</h2>
          <p>These builds are available for early use. Check the release notes for known issues.</p>
        </div>
      )}
      <ul className="releases" aria-label="Available desktop builds">
        {items.map((key) => {
          const a = assets[key],
            p = platforms[key]
          return (
            <li key={key}>
              <div className="platform">
                <PlatformIcon platform={key} />
                <div>
                  <h2>{p.system}</h2>
                  <small>{p.arch}</small>
                </div>
              </div>
              <div className="file-version">
                <strong>v{a.version}</strong>
                <small>
                  {a.format} · {size(a.size)}
                </small>
              </div>
              <div className="release-actions">
                <button
                  className="button secondary compact"
                  {...opensDialog(() => choose(key))}
                  aria-label={'File details for ' + p.system + ' ' + p.arch}
                >
                  Details
                </button>
                <a className="button primary compact" href={a.url} rel="noreferrer" aria-label={'Download for ' + p.system + ' ' + p.arch}>
                  <Download size={16} /> Download
                </a>
              </div>
            </li>
          )
        })}
      </ul>
      <div className="release-meta">
        <span>{dev || preview ? 'Latest prerelease for each platform' : 'Latest stable release for each platform'}</span>
        <External href={repo + '/releases'}>Release history</External>
      </div>
      {items.some((key) => ['windows', 'mac', 'macIntel'].includes(key)) && (
        <p className="install-notice">
          The Windows and macOS installers don’t have verified publisher signatures. Your device
          may warn you or block installation. Open Details to check the file’s SHA-256 checksum.
        </p>
      )}
      {file && <FileDetails platform={file} asset={assets[file]} close={() => choose(null)} />}
    </>
  )
}

export function Downloads({ environment }) {
  const dev = environment !== 'production'
  return (
    <main id="main" className="inner download-page">
      <div className="page-heading">
        <h1>Downloads</h1>
        <p>{dev ? 'Preview builds for desktop.' : 'Desktop installers for Windows, macOS and Linux.'}</p>
      </div>
      <section className="release-panel" aria-label={dev ? 'Prereleases' : 'Desktop downloads'}>
        <Catalog environment={environment} />
        <noscript>
          <p>
            Enable JavaScript to check available files or visit{' '}
            <a href={repo + '/releases'}>GitHub releases</a>.
          </p>
        </noscript>
      </section>
      <p className="terms-note">
        Using OutreachMaxx means you agree to the <a href="/terms">terms of service</a>. Read our{' '}
        <a href="/privacy">privacy policy</a>.
      </p>
    </main>
  )
}

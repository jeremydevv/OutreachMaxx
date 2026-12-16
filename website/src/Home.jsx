import React, { useEffect, useRef, useState } from 'react'
import { ArrowRight, Download, Pause, Play, ZoomIn, ZoomOut } from 'lucide-react'
import { External, Modal } from './ui.jsx'

const screens = {
  workspace: ['Replying in OutreachMaxx', 'A student opens a meeting invitation, writes a reply and reviews the email before sending.'],
  search: ['Search in Reach', 'A saved faculty search for sleep and memory with filters for location and topic.'],
  details: ['Your profile', 'Education, coursework and projects that can be used in a draft.'],
  writing: ['Review a draft', 'An individual draft with the sender, recipient, subject and message visible.'],
  progress: ['Track conversations', 'A board of sent messages, pending replies and decisions in one Space.']
}

function WorkspaceImage({ expanded = false, covered = false }) {
  const container = useRef(null)
  const [visible, setVisible] = useState(false)
  const [play, setPlay] = useState(false)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const reduced = matchMedia('(prefers-reduced-motion: reduce)')
    const preference = () => setPlay(!reduced.matches && !navigator.connection?.saveData)
    preference()
    reduced.addEventListener('change', preference)
    let inView = true
    const visibility = () => setVisible(inView && !document.hidden)
    const observer = new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting
      visibility()
    })
    observer.observe(container.current)
    document.addEventListener('visibilitychange', visibility)
    return () => {
      observer.disconnect()
      reduced.removeEventListener('change', preference)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [])
  const moving = visible && !covered && play && !failed
  return (
    <div className="workspace-image" ref={container}>
      <img
        src={moving ? '/app/workspace.gif' : '/app/workspace.webp'}
        alt={moving ? screens.workspace[1] : 'New replies, drafts and conversations grouped by Space on the OutreachMaxx home screen.'}
        width="2672"
        height="1704"
        fetchPriority="high"
        onError={() => { if (moving) setFailed(true) }}
      />
      {!failed && (expanded || visible) && (
        <button
          className="motion-control"
          type="button"
          aria-label={play ? 'Stop animation' : 'Play animation'}
          onClick={() => setPlay(!play)}
        >
          {play ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}
        </button>
      )}
    </div>
  )
}

function Screenshot({ screen, close }) {
  const [zoomed, setZoomed] = useState(false)
  const [title, alt] = screens[screen]
  const file = '/app/' + screen + '.webp'
  return (
    <Modal title={title} className="screenshot" close={close}>
      <div
        className={'image-view' + (zoomed ? ' enlarged' : '')}
        tabIndex={zoomed ? 0 : undefined}
        role="region"
        aria-label="Desktop screenshot"
      >
         {screen === 'workspace' ? <WorkspaceImage expanded /> : <img width="2672" height="1704" alt={alt} src={file} />}
      </div>
      <div className="image-actions">
        <button type="button" className="inline-link" onClick={() => setZoomed(!zoomed)}>
          {zoomed ? (
            <>
              <ZoomOut size={16} /> Fit to window
            </>
          ) : (
            <>
              <ZoomIn size={16} /> Zoom in
            </>
          )}
        </button>
        <External href={file}>Open original</External>
      </div>
    </Modal>
  )
}

const steps = [
  {
    title: 'Find people and openings',
    copy: 'Search faculty directories by topic and location, or look through employer listings for jobs and internships. Open the source to check each result.',
    screen: 'search'
  },
  {
    title: 'Choose what to share',
    copy: 'Import a résumé or transcript and check the details. Choose the coursework, interests and projects that belong in your introduction.',
    screen: 'details'
  },
  {
    title: 'Review each email',
    copy: 'Write your own message or start with a suggested draft. Check the sender, recipient and attachments before you send each email.',
    screen: 'writing'
  },
  {
    title: 'Keep track of replies',
    copy: 'Read conversations from Gmail and Outlook in the Space where they started. Set a follow-up date or mark an interview, acceptance or decision.',
    screen: 'progress'
  }
]

export function Home() {
  const [screen, setScreen] = useState(null)
  function imageLink(id) {
    return {
      href: '/app/' + id + '.webp',
      target: '_blank',
      rel: 'noopener noreferrer',
      'aria-haspopup': 'dialog',
      onClick(event) {
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
          return
        event.preventDefault()
        event.currentTarget.focus({ preventScroll: true })
        setScreen(id)
      }
    }
  }
  useEffect(() => {
    function oldDownload() {
      if (location.hash === '#download') location.replace('/download')
    }
    oldDownload()
    window.addEventListener('hashchange', oldDownload)
    return () => window.removeEventListener('hashchange', oldDownload)
  }, [])
  return (
    <main id="main" className="product">
      <div className="wrap">
        <section className="introduction">
          <h1>
            Email outreach <br />
            for students
          </h1>
          <div>
            <p>
              Find professors, internships and job openings. Write individual emails from Gmail or
              Outlook and track replies in OutreachMaxx.
            </p>
            <div className="actions">
              <a className="button primary" href="/download">
                <Download size={18} /> Desktop downloads
              </a>
              <a className="inline-link" href="/connections">
                Setup guide <ArrowRight size={16} />
              </a>
            </div>
          </div>
        </section>
        <div className="product-shot">
          <WorkspaceImage covered={!!screen} />
          <a className="photo" {...imageLink('workspace')} aria-label="Open the OutreachMaxx workspace at full size" />
        </div>
        <section className="workflow" id="how-it-works">
          <div className="workflow-intro">
            <h2>How it works</h2>
            <p>
              Each Space keeps a saved search, contacts, drafts and replies together on your
              computer.
            </p>
          </div>
          <div>
            {steps.map((step) => (
              <article key={step.screen}>
                <div>
                  <h3>{step.title}</h3>
                  <p>{step.copy}</p>
                </div>
                <a className="photo" {...imageLink(step.screen)} aria-label={'Open ' + screens[step.screen][0] + ' at full size'}>
                  <img
                    src={'/app/' + step.screen + '-small.webp'}
                    alt={screens[step.screen][1]}
                    width="1080"
                    height="689"
                    loading="lazy"
                    decoding="async"
                  />
                </a>
              </article>
            ))}
          </div>
        </section>
      </div>
      {screen && <Screenshot screen={screen} close={() => setScreen(null)} />}
    </main>
  )
}

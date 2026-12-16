import React, { useState } from 'react'
import { ArrowRight, ChevronRight, Cpu, KeyRound, Laptop, Library, Route } from 'lucide-react'
import { LocalGuide, Modal, opensDialog } from './ui.jsx'

const providers = {
  google: {
    title: 'OutreachMaxx account',
    text: 'Sign in with Google and pair a computer using the code in the app.',
    detail:
      'Google shares your name and verified email. Mail access is a separate choice in the desktop app.',
    steps: [
      'Open OutreachMaxx and choose Sign in with your browser.',
      'Choose your Google account in the browser.',
      'Match the code in the browser with the one in your desktop app before approving.'
    ]
  },
  directory: {
    title: 'Shared directory',
    text: 'Find public faculty profiles by topic or institution.',
    detail:
      'The shared directory uses your OutreachMaxx account. A search sends your query to the directory. Sharing a faculty profile is a separate action and requires review.',
    steps: [
      'Open Reach in a research Space and choose Shared directory.',
      'Sign in from the app if asked. Match the desktop code in your browser.',
      'Search the directory by topic or institution. Review the public source before using a result.'
    ]
  },
  gmail: {
    title: 'Gmail',
    text: 'Read replies and send reviewed emails from a Google mailbox.',
    detail:
      'Gmail asks for your identity, read and send access, and permission to renew the connection. Read access can cover your mailbox.',
    steps: [
      'In the desktop app, open Settings, then Sending accounts.',
      'Choose Add email account, then Set up Gmail or Connect Gmail. If prompted, enter the desktop client details for your Google project.',
      'Choose the right Google address and review the requested permissions. Return to the app to set your default sender.'
    ]
  },
  outlook: {
    title: 'Outlook',
    text: 'Use a personal, school or work Microsoft mailbox.',
    detail:
      'Microsoft asks for profile details, mail read and send access, and offline access to renew the connection. Your organization may require approval.',
    steps: [
      'In the desktop app, open Settings, then Sending accounts.',
      'Choose Add email account, then Set up Outlook or Connect Outlook. If prompted, enter the application ID for your Microsoft desktop client.',
      'Confirm your Microsoft address and review access. Return to the app to set your default sender.'
    ]
  },
  chatgpt: {
    title: 'ChatGPT',
    text: 'Use a ChatGPT account for drafting help.',
    detail:
      'Review the plan access requested by OutreachMaxx. Selected profile details and recipient context go to OpenAI when you ask for a draft.',
    steps: [
      'Open Settings in OutreachMaxx and find AI provider.',
      'Select ChatGPT and start sign-in.',
      'Choose the account you want to use in the browser. Return to the app to check the connection.'
    ]
  },
  device: {
    title: 'On this device',
    text: 'Draft locally on compatible hardware.',
    detail:
      'Local drafting runs on your device. The app checks which options your computer can run. Downloading a model needs a connection and enough disk space.',
    steps: [
      'In Settings, find AI provider and look under On this device.',
      'Choose Apple Intelligence when available, or open Manage local models to download a compatible model.',
      'Select the model for drafting. Review names, facts and the request in every draft.'
    ]
  },
  openrouter: {
    title: 'OpenRouter',
    text: 'Choose an available free model and its host. Ages 18 and older.',
    detail:
      'OpenRouter and the selected model host receive the details used for each draft. The app pauses if the selected free model is unavailable.',
    steps: [
      'Open Settings in the desktop app and select OpenRouter under AI provider.',
      'Review the free model and the host. Choose Connect in browser, or use an API key in the app.',
      'Review the key on OpenRouter and return to the app to confirm the selected model.'
    ]
  },
  api: {
    title: 'OpenAI API or Claude',
    text: 'Use your own API key. Your provider bills usage separately.',
    detail:
      'The desktop app verifies your key with the selected provider. Draft requests include the profile details you choose and information about the recipient.',
    steps: [
      'Open Settings in the desktop app and find AI provider.',
      'Select OpenAI API or Claude.',
      'Enter your key in the desktop app and verify the connection. Switch back to Manual drafting at any time.'
    ]
  }
}
export function ProviderMark({ provider }) {
  if (provider === 'directory') return <Library size={22} />
  if (provider === 'device') return <Cpu size={22} />
  if (provider === 'openrouter') return <Route size={22} />
  if (provider === 'api') return <KeyRound size={22} />
  return (
    <img
      alt=""
      width="24"
      height="24"
      className={'provider-logo ' + provider}
      src={'/app/' + (provider === 'chatgpt' ? 'openai' : provider) + '.svg'}
    />
  )
}
export function Connections({ environment }) {
  const [active, choose] = useState(null)
  const close = () => choose(null)
  const info = providers[active]
  function row(key) {
    const p = providers[key]
    return (
      <>
        <button type="button" className="connection-row" {...opensDialog(() => choose(key))}>
          <span className="provider-mark">
            <ProviderMark provider={key} />
          </span>
          <span>
            <strong>{p.title}</strong>
            <small>{p.text}</small>
          </span>
          <ChevronRight size={18} />
        </button>
        <noscript>
          <details>
            <summary>{p.title}</summary>
            <p>{p.detail}</p>
            <ol>
              {p.steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
          </details>
        </noscript>
      </>
    )
  }
  return (
    <main id="main" className="inner connection-page">
      <div className="page-heading">
        <h1>Connections</h1>
        <p>Set up local mode, email and drafting in OutreachMaxx for desktop.</p>
      </div>
      <section className="account-choice">
        <span className="feature-symbol">
          <Laptop size={25} />
        </span>
        <div>
          <h2>Work locally</h2>
          <p>
            You can search and write drafts without signing in. Connect a mailbox when you’re ready
            to send.
          </p>
          <button className="inline-link" {...opensDialog(() => choose('local'))}>
            How to continue locally <ArrowRight size={16} />
          </button>
          <noscript>
            <p>
              Open the desktop app and choose Continue locally, Continue without AI and
              Set up email later.
            </p>
          </noscript>
        </div>
      </section>
      <section className="connection-section">
        <h2>Account</h2>
        {row('google')}
        {environment === 'development' && row('directory')}
      </section>
      <section className="connection-section">
        <h2>Sending accounts</h2>
        <p>
          Add multiple addresses in the app. Replies stay with the mailbox that started the
          conversation.
        </p>
        {row('gmail')}
        {row('outlook')}
      </section>
      <section className="connection-section">
        <h2>Drafting</h2>
        <p>Choose Without AI to write your own emails.</p>
        {row('device')}
        {row('chatgpt')}
        {row('openrouter')}
        {row('api')}
      </section>
      <p className="terms-note">
        <a href="/privacy">How your data is used</a>
      </p>
      {active === 'local' && <LocalGuide close={close} />}
      {info && (
        <Modal title={info.title} close={close}>
          <div className="sheet-body">
            <p>{info.detail}</p>
            <ol className="instructions">
              {info.steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
            {['gmail', 'outlook'].includes(active) && (
              <p className="small">
                To remove a mailbox, disconnect it under Sending accounts. Existing local
                conversations can remain on your computer.
              </p>
            )}
          </div>
          <div className="sheet-actions">
            <a className="inline-link" href="/privacy">
              Privacy policy
            </a>
            {active === 'google' ? (
              <a className="button primary" href="/account/sign-in">
                Sign in on the web <ArrowRight size={16} />
              </a>
            ) : (
              <button type="button" className="button primary" onClick={close}>
                Done
              </button>
            )}
          </div>
        </Modal>
      )}
    </main>
  )
}

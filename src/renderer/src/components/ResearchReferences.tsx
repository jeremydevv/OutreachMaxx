import { useState } from 'react'
import type { ReachPaper } from '../../../preload/reach'
import './research-references.css'

export function PaperLink({ url }: { url: string }): React.JSX.Element {
  const [state, setState] = useState<'ready' | 'copied' | 'manual'>('ready')
  return state === 'manual' ? (
    <small className="research-paper-url">{url}</small>
  ) : (
    <button
      type="button"
      className="research-paper-copy"
      title={url}
      onClick={() => {
        void navigator.clipboard
          .writeText(url)
          .then(() => setState('copied'))
          .catch(() => setState('manual'))
      }}
      onBlur={() => setState('ready')}
    >
      {state === 'copied' ? 'Link copied' : 'Copy paper link'}
    </button>
  )
}

export function ResearchReferences({
  papers
}: {
  papers?: ReachPaper[]
}): React.JSX.Element | null {
  if (!papers?.length) return null
  return (
    <details className="research-papers">
      <summary>Related publications ({papers.length})</summary>
      <p>
        These papers match your search terms. A byline alone doesn’t confirm a current role or email
        address.
      </p>
      <ul>
        {papers.map((p) => (
          <li key={p.url}>
            <div>
              <strong>{p.title}</strong>
              <small>
                {p.author} · {p.org}
              </small>
            </div>
            <PaperLink url={p.url} />
          </li>
        ))}
      </ul>
    </details>
  )
}

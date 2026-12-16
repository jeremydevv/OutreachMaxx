import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Action } from '../spaces/UI'
import { Icon } from '../components/Icon'
import { AccountSignIn } from './AccountSignIn'
export function AccountMenu(): React.JSX.Element {
  const dialog = useRef<HTMLDialogElement>(null)
  const [open, setOpen] = useState(false),
    [error, setError] = useState(''),
    [signingOut, setSigningOut] = useState(false)
  useEffect(() => {
    if (open) dialog.current?.showModal()
    else dialog.current?.close()
  }, [open])
  return (
    <>
      <Action
        size="small"
        icon="profile"
        onClick={() => {
          setError('')
          setOpen(true)
        }}
        aria-haspopup="dialog"
        aria-label="OutreachMaxx account"
      >
        Manage account
      </Action>
      {createPortal(
        <dialog
          ref={dialog}
          className="account-menu-dialog"
          aria-label="OutreachMaxx account"
          onCancel={(e) => {
            if (signingOut) e.preventDefault()
            else setOpen(false)
          }}
        >
          <button
            className="account-menu-close"
            aria-label="Close account"
            disabled={signingOut}
            onClick={() => setOpen(false)}
          >
            <Icon name="close" size={18} />
          </button>
          {open && (
            <AccountSignIn mode="manage">
              {(email) => (
                <div className="account-menu-connected">
                  <h2>Your OutreachMaxx account</h2>
                  <strong>{email}</strong>
                  <p>Signing out keeps your email accounts and AI connections on this device.</p>
                  <button
                    disabled={signingOut}
                    onClick={async () => {
                      setSigningOut(true)
                      setError('')
                      try {
                        await window.outreachmaxx?.signOutAccount()
                        setOpen(false)
                      } catch {
                        setError('Could not sign out. Check your connection and try again.')
                      } finally {
                        setSigningOut(false)
                      }
                    }}
                  >
                    {signingOut ? 'Signing out…' : 'Sign out of this device'}
                  </button>
                  {error && <p role="alert">{error}</p>}
                </div>
              )}
            </AccountSignIn>
          )}
        </dialog>,
        document.body
      )}
    </>
  )
}

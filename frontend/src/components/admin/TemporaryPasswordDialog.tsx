import { useEffect, useId, useRef, useState } from 'react'
import { adminApi } from '../../services/admin-api'
import { errorMessage } from '../../services/form-helpers'

interface Props {
  userId: string
  email: string
  onIssued: () => void
  onClose: () => void
}

/** Asks first, then shows the new password this one time. It is kept nowhere else. */
export function TemporaryPasswordDialog({ userId, email, onIssued, onClose }: Props) {
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState('')
  const dialogRef = useRef<HTMLDialogElement>(null)
  // State updates too late to stop a second click, which would replace the first password.
  const inFlight = useRef(false)
  const id = useId()

  useEffect(() => { dialogRef.current?.showModal() }, [])

  const create = async () => {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setError('')
    try {
      setPassword((await adminApi.temporaryPassword(userId)).temporaryPassword)
      onIssued()
    } catch (err) {
      setError(errorMessage(err, 'Could not create a temporary password.'))
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(password)
      setCopied('Copied.')
    } catch {
      setCopied('Could not copy. Select the password and copy it yourself.')
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="correct-dialog"
      aria-labelledby={`${id}-title`}
      onClose={onClose}
      // Escape would lose a password that cannot be shown again.
      onCancel={(e) => { if (inFlight.current || password) e.preventDefault() }}
    >
      <h3 id={`${id}-title`}>Temporary password for {email}</h3>
      {password ? (
        <>
          <p><code className="temporary-password">{password}</code></p>
          <p>
            It can't be shown again, so copy it now. Pass it to the student yourself: the app sends no email.
          </p>
          <p role="status">{copied}</p>
        </>
      ) : (
        <>
          <p>
            This signs them out on every device. They must choose a new password the next time they sign in.
          </p>
          <p>
            Their passkeys keep working. If someone else may have got into the account, delete them under Passkeys.
          </p>
        </>
      )}
      {error && <p className="correct-error" role="alert">{error}</p>}
      <div className="correct-dialog-actions">
        {password ? (
          <>
            <button type="button" className="adm-btn filled" onClick={copy}>Copy</button>
            <button type="button" className="adm-btn" onClick={() => dialogRef.current?.close()}>Done</button>
          </>
        ) : (
          <>
            <button type="button" className="adm-btn" onClick={() => dialogRef.current?.close()} disabled={busy}>Cancel</button>
            <button type="button" className="adm-btn filled" onClick={create} disabled={busy}>
              {busy ? 'Creating...' : 'Create temporary password'}
            </button>
          </>
        )}
      </div>
    </dialog>
  )
}

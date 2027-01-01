import { useEffect, useRef, useState, type RefObject } from 'react'
import { useConnection } from '../hooks/useConnection'
import { useDialogKeys } from '../hooks/useDialogKeys'
import { useProblem } from '../hooks/useProblem'
import { api } from '../services/api'
import { errorMessage } from '../services/form-helpers'
import type { AccountDeletion } from '../types'

interface Props {
  email: string
  returnFocusTo: RefObject<HTMLButtonElement>
  onClose: () => void
  onDeleted: (deletion: AccountDeletion) => void
}

export function DeleteAccountDialog({ email, returnFocusTo, onClose, onDeleted }: Props) {
  const [typed, setTyped] = useState('')
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useProblem()
  const away = useConnection() !== 'online'
  const dialogRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const matches = typed.trim().toLowerCase() === email.trim().toLowerCase()

  useEffect(() => {
    const opener = returnFocusTo.current
    inputRef.current?.focus()
    return () => opener?.focus()
  }, [returnFocusTo])

  useDialogKeys(dialogRef, deleting, onClose)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!matches || deleting || away) return
    // The buttons are about to be disabled, which would drop focus out of the dialog.
    inputRef.current?.focus()
    setDeleting(true)
    setError('')
    try {
      onDeleted(await api.deleteAccount(typed.trim()))
    } catch (err) {
      setError(errorMessage(err, 'Could not delete your account.'), err)
      setDeleting(false)
    }
  }

  return (
    <div className="settings-overlay">
      <div
        className="settings-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-account-title"
        aria-describedby="delete-account-warning"
        tabIndex={-1}
        ref={dialogRef}
      >
        <h3 id="delete-account-title">Delete your account?</h3>
        <p id="delete-account-warning">
          This will permanently delete your account and all study progress. You have 30 days to cancel before
          deletion is final.
        </p>
        <form onSubmit={handleSubmit}>
          <label className="acct-field">
            Type {email} to confirm
            <input
              type="email"
              autoComplete="off"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              readOnly={deleting}
              ref={inputRef}
            />
          </label>
          {error && <p className="acct-error" role="alert">{error}</p>}
          <div className="settings-dialog-actions">
            <button type="button" className="acct-btn" onClick={onClose} disabled={deleting}>Cancel</button>
            <button type="submit" className="acct-btn danger" disabled={!matches || deleting || away}>
              {deleting ? 'Deleting...' : 'Delete my account'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

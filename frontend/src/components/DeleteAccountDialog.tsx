import { useEffect, useRef, useState, type RefObject } from 'react'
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
  const [error, setError] = useState('')
  const dialogRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const matches = typed.trim().toLowerCase() === email.trim().toLowerCase()

  useEffect(() => {
    const opener = returnFocusTo.current
    inputRef.current?.focus()
    return () => opener?.focus()
  }, [returnFocusTo])

  // On the document, so it still works if focus has slipped out of the dialog.
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (!deleting) onClose()
        return
      }
      if (e.key !== 'Tab' || !dialogRef.current) return
      const focusable = Array.from(dialogRef.current.querySelectorAll<HTMLElement>('input, button:not([disabled])'))
      const index = focusable.indexOf(document.activeElement as HTMLElement)
      const leaving = index === -1 || index === (e.shiftKey ? 0 : focusable.length - 1)
      if (leaving) {
        e.preventDefault()
        focusable[e.shiftKey ? focusable.length - 1 : 0].focus()
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [deleting, onClose])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!matches || deleting) return
    // The buttons are about to be disabled, which would drop focus out of the dialog.
    inputRef.current?.focus()
    setDeleting(true)
    setError('')
    try {
      onDeleted(await api.deleteAccount(typed.trim()))
    } catch (err) {
      setError(errorMessage(err, 'Could not delete your account.'))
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
          <label>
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
          {error && <p className="settings-error" role="alert">{error}</p>}
          <div className="settings-dialog-actions">
            <button type="button" className="settings-secondary" onClick={onClose} disabled={deleting}>Cancel</button>
            <button type="submit" className="settings-danger-button" disabled={!matches || deleting}>
              {deleting ? 'Deleting...' : 'Delete my account'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { adminApi } from '../../services/admin-api'
import { SHORT_DATE } from '../../services/dates'
import { logger } from '../../services/logger'
import { ConfirmDialog } from './ConfirmDialog'
import type { SignUps, WaitingAccount } from '../../types/admin'

const messageOf = (err: unknown) => (err instanceof Error ? err.message : 'Action failed')

/** The accounts an admin has yet to approve or decline. */
export function WaitingAccounts({ signUps, onChanged }: {
  signUps: SignUps
  /** After either action, with the error if it failed. */
  onChanged: (error: string) => void
}) {
  const { approvalRequired, waiting } = signUps
  const [declining, setDeclining] = useState<WaitingAccount | null>(null)
  const [done, setDone] = useState('')
  const headingRef = useRef<HTMLHeadingElement>(null)
  const id = useId()
  // With approval off, the card stays once shown, so that focus and the last message have a place.
  const shown = useRef(false)
  shown.current ||= approvalRequired || waiting.length > 0
  if (!shown.current) return null

  const run = async (action: () => Promise<unknown>, success: string) => {
    setDone('')
    // The row and its buttons go.
    headingRef.current?.focus()
    let error = ''
    try {
      await action()
      setDone(success)
    } catch (err) {
      error = messageOf(err)
    }
    onChanged(error)
  }

  return (
    <section className="adm-card signup-card" aria-labelledby={id}>
      <h2 id={id} ref={headingRef} tabIndex={-1}>Waiting for approval ({waiting.length})</h2>
      {waiting.length === 0 ? (
        <p className="signup-help">No accounts are waiting.</p>
      ) : (
        <ul className="waiting-list">
          {waiting.map((account) => (
            <li key={account.id}>
              <div className="waiting-who">
                <strong>{account.email}</strong>
                <span>Signed up {new Date(account.createdAt).toLocaleDateString('en-US', SHORT_DATE)}</span>
              </div>
              <div className="signup-actions">
                <button
                  type="button"
                  className="adm-btn filled"
                  aria-label={`Approve ${account.email}`}
                  onClick={() => run(() => adminApi.approveUser(account.id), `Approved ${account.email}.`)}
                >
                  Approve
                </button>
                <button
                  type="button"
                  className="adm-btn red"
                  aria-label={`Decline ${account.email}`}
                  onClick={() => setDeclining(account)}
                >
                  Decline
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <p className="signup-done" role="status">{done}</p>
      {declining && (
        <ConfirmDialog
          title="Decline this account?"
          confirmLabel="Decline"
          onConfirm={() => run(() => adminApi.declineUser(declining.id), `Deleted ${declining.email}.`)}
          onClose={() => setDeclining(null)}
        >
          Delete the account for {declining.email}? This cannot be undone.
        </ConfirmDialog>
      )}
    </section>
  )
}

/** The private link that lets someone create an account. */
export function SignUpLink() {
  const [link, setLink] = useState('')
  const [error, setError] = useState('')
  const [done, setDone] = useState('')
  const [asking, setAsking] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const id = useId()

  const load = useCallback(async () => {
    setError('')
    try {
      setLink((await adminApi.getSignUpLink()).link)
    } catch (err) {
      logger.error('Failed to load the sign-up link', { error: String(err) })
      setError("Couldn't load the link.")
    }
  }, [])

  useEffect(() => { load() }, [load])

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link)
      setDone('Link copied.')
    } catch {
      // No clipboard, as on a plain http address.
      inputRef.current?.focus()
      inputRef.current?.select()
      setDone('Select the link and copy it.')
    }
  }

  const replace = async () => {
    setDone('')
    setError('')
    try {
      setLink((await adminApi.replaceSignUpLink()).link)
      setDone('New link made. The old one no longer works.')
    } catch (err) {
      // The server may have replaced it before the answer was lost: show what it has now.
      setLink('')
      await load()
      setError(messageOf(err))
    }
  }

  return (
    <section className="adm-card signup-card" aria-labelledby={id}>
      <h2 id={id}>Sign-up link</h2>
      <p className="signup-help">
        Send this to someone who should have an account. You approve each account before it can be used.
      </p>
      {error && (
        <p className="admin-error" role="alert">
          {error}{' '}
          {!link && <button type="button" className="adm-btn" onClick={load}>Try again</button>}
        </p>
      )}
      <input ref={inputRef} type="text" readOnly aria-label="Sign-up link" value={link} onFocus={(e) => e.target.select()} />
      <div className="signup-actions">
        <button type="button" className="adm-btn filled" disabled={!link} onClick={copy}>Copy link</button>
        <button type="button" className="adm-btn" disabled={!link} onClick={() => setAsking(true)}>Make a new link</button>
      </div>
      <p className="signup-done" role="status">{done}</p>
      {asking && (
        <ConfirmDialog
          title="Make a new link?"
          confirmLabel="Make a new link"
          onConfirm={replace}
          onClose={() => setAsking(false)}
        >
          The old link stops working. Accounts that already exist are not affected.
        </ConfirmDialog>
      )}
    </section>
  )
}

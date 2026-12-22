import { useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../services/api'
import { errorMessage } from '../services/form-helpers'
import { useLinkToken } from '../hooks/useLinkToken'

export function CancelDeletionPage() {
  const token = useLinkToken()
  // Keyed so a newer link starts clean, without the last one's error or "done" state.
  return <CancelDeletion key={token} token={token} />
}

// Cancels only on a click: mail scanners open links.
function CancelDeletion({ token }: { token: string }) {
  const [cancelling, setCancelling] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)

  const handleCancel = async () => {
    setCancelling(true)
    setError('')
    try {
      await api.cancelDeletion({ token })
      setDone(true)
    } catch (err) {
      setError(errorMessage(err, 'Could not cancel the deletion.'))
    } finally {
      setCancelling(false)
    }
  }

  return (
    <div className="login-page">
      <h1>NCLEX Trainer v5</h1>
      {!token ? (
        <>
          <p role="alert">
            This cancellation link is incomplete. Open the full link from your email, or sign in with your password
            to cancel.
          </p>
          <Link to="/login">Go to login</Link>
        </>
      ) : done ? (
        <>
          <p role="status">Your account will not be deleted.</p>
          <Link to="/login">Go to login</Link>
        </>
      ) : (
        <>
          <p>Your account is scheduled for deletion. Do you want to keep it?</p>
          {error && <p className="error" role="alert">{error}</p>}
          <button type="button" onClick={handleCancel} disabled={cancelling}>
            {cancelling ? 'Cancelling deletion...' : 'Keep my account'}
          </button>
          <Link to="/login">Go to login</Link>
        </>
      )}
    </div>
  )
}

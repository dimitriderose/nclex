import { useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../services/api'
import { errorMessage, newPasswordProblem } from '../services/form-helpers'
import { useLinkToken } from '../hooks/useLinkToken'

export function ResetPasswordPage({ onReset }: { onReset: () => void }) {
  const token = useLinkToken()
  // Keyed so a newer link starts clean, without the last one's error or "done" state.
  return <ResetPasswordForm key={token} token={token} onReset={onReset} />
}

function ResetPasswordForm({ token, onReset }: { token: string; onReset: () => void }) {
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const problem = newPasswordProblem(password, confirmation)
    setError(problem)
    if (problem) return
    setSaving(true)
    try {
      await api.resetPassword(token, password)
      onReset()
      setDone(true)
    } catch (err) {
      setError(errorMessage(err, 'Could not reset your password.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="login-page">
      <h1>NCLEX Trainer v5</h1>
      {!token ? (
        <>
          <p role="alert">This reset link is incomplete. Open the full link from your email, or request a new one.</p>
          <Link to="/forgot-password">Request a new link</Link>
        </>
      ) : done ? (
        <>
          <p role="status">
            Your password has been reset. Any passkeys were removed; you can add them again in Settings.
          </p>
          <Link to="/login">Go to login</Link>
        </>
      ) : (
        <form onSubmit={handleSubmit}>
          <h2>Reset password</h2>
          {error && <p className="error" role="alert">{error}</p>}
          <input
            type="password"
            placeholder="New password"
            aria-label="New password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            minLength={8}
          />
          <input
            type="password"
            placeholder="Confirm new password"
            aria-label="Confirm new password"
            autoComplete="new-password"
            value={confirmation}
            onChange={(e) => setConfirmation(e.target.value)}
            required
            minLength={8}
          />
          <button type="submit" disabled={saving}>{saving ? 'Saving...' : 'Reset password'}</button>
          <Link to="/forgot-password">Request a new link</Link>
        </form>
      )}
    </div>
  )
}

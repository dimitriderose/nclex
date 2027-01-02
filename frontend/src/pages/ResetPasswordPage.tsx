import { useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../services/api'
import { errorMessage, newPasswordProblem } from '../services/form-helpers'
import { useLinkToken } from '../hooks/useLinkToken'
import { AuthError } from '../components/AuthError'
import { AuthLayout } from '../components/AuthLayout'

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
  // What the server says happened, which depends on the account.
  const [done, setDone] = useState('')

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const problem = newPasswordProblem(password, confirmation)
    setError(problem)
    if (problem) return
    setSaving(true)
    try {
      const reply = await api.resetPassword(token, password)
      onReset()
      setDone(reply.message || 'Your password has been reset.')
    } catch (err) {
      setError(errorMessage(err, 'Could not reset your password.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <AuthLayout>
      {!token ? (
        <>
          <p className="auth-text" role="alert">This reset link is incomplete. Open the full link from your email, or request a new one.</p>
          <Link className="acct-link" to="/forgot-password">Request a new link</Link>
        </>
      ) : done ? (
        <>
          <p className="auth-text" role="status">{done}</p>
          <Link className="acct-link" to="/login">Go to login</Link>
        </>
      ) : (
        <form onSubmit={handleSubmit}>
          <h2>Reset password</h2>
          {error && <AuthError message={error} />}
          <label className="acct-field">
            New password
            <input
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={8}
            />
          </label>
          <label className="acct-field">
            Confirm new password
            <input
              type="password"
              autoComplete="new-password"
              value={confirmation}
              onChange={(e) => setConfirmation(e.target.value)}
              required
              minLength={8}
            />
          </label>
          <button type="submit" className="acct-btn" disabled={saving}>{saving ? 'Saving...' : 'Reset password'}</button>
          <Link className="acct-link" to="/forgot-password">Request a new link</Link>
        </form>
      )}
    </AuthLayout>
  )
}

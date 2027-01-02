import { useState } from 'react'
import { api } from '../services/api'
import { errorMessage, newPasswordProblem } from '../services/form-helpers'
import { AuthError } from '../components/AuthError'
import { AuthLayout } from '../components/AuthLayout'

interface Props {
  email: string
  onChanged: (password: string) => void
  onLogout: () => void
}

/** Stands in for the app while the account has a temporary password. */
export function NewPasswordPage({ email, onChanged, onLogout }: Props) {
  const [current, setCurrent] = useState('')
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const problem = newPasswordProblem(password, confirmation)
    setError(problem)
    if (problem) return
    setSaving(true)
    try {
      await api.changePassword(current, password)
      onChanged(password)
    } catch (err) {
      setError(errorMessage(err, 'Could not change your password.'))
      setSaving(false)
    }
  }

  return (
    <AuthLayout>
      <form onSubmit={handleSubmit}>
        <h2>Choose a new password</h2>
        {/* They may have signed in with a passkey, and never seen the temporary password. */}
        <p className="auth-text">An admin set a temporary password for this account. Enter it, then choose your own.</p>
        <p className="auth-text">Don't have it? Ask the admin, or log out and use Forgot password.</p>
        {error && <AuthError message={error} />}
        {/* Tells password managers which account the new password belongs to. */}
        <input type="email" autoComplete="username" value={email} readOnly hidden />
        <label className="acct-field">
          Temporary password
          <input
            type="password"
            autoComplete="current-password"
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
            required
          />
        </label>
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
        <button type="submit" className="acct-btn" disabled={saving}>{saving ? 'Saving...' : 'Change password'}</button>
        <button type="button" className="acct-btn quiet" onClick={onLogout}>Logout</button>
      </form>
    </AuthLayout>
  )
}

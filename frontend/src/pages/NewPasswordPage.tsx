import { useState } from 'react'
import { api } from '../services/api'
import { errorMessage, newPasswordProblem } from '../services/form-helpers'

interface Props {
  email: string
  onChanged: () => void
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
      onChanged()
    } catch (err) {
      setError(errorMessage(err, 'Could not change your password.'))
      setSaving(false)
    }
  }

  return (
    <div className="login-page">
      <h1>NCLEX Trainer v5</h1>
      <form onSubmit={handleSubmit}>
        <h2>Choose a new password</h2>
        {/* They may have signed in with a passkey, and never seen the temporary password. */}
        <p>An admin set a temporary password for this account. Enter it, then choose your own.</p>
        <p>Don't have it? Ask the admin, or log out and use Forgot password.</p>
        {error && <p className="error" role="alert">{error}</p>}
        {/* Tells password managers which account the new password belongs to. */}
        <input type="email" autoComplete="username" value={email} readOnly hidden />
        <input
          type="password"
          aria-label="Temporary password"
          placeholder="Temporary password"
          autoComplete="current-password"
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
          required
        />
        <input
          type="password"
          aria-label="New password"
          placeholder="New password"
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
          minLength={8}
        />
        <input
          type="password"
          aria-label="Confirm new password"
          placeholder="Confirm new password"
          autoComplete="new-password"
          value={confirmation}
          onChange={(e) => setConfirmation(e.target.value)}
          required
          minLength={8}
        />
        <button type="submit" disabled={saving}>{saving ? 'Saving...' : 'Change password'}</button>
        <button type="button" onClick={onLogout}>Logout</button>
      </form>
    </div>
  )
}

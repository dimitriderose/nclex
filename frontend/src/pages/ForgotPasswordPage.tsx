import { useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../services/api'
import { errorMessage } from '../services/form-helpers'

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState('')

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setSending(true)
    setError('')
    try {
      const { emailAvailable } = await api.forgotPassword(email)
      setResult(emailAvailable
        ? "If an account exists for that email, we've sent a reset link. It works for one hour."
        : "Password reset by email isn't set up on this site yet, so nothing was sent.")
    } catch (err) {
      setError(errorMessage(err, 'Could not send a reset link.'))
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="login-page">
      <h1>NCLEX Trainer v5</h1>
      {result ? (
        <p role="status">{result}</p>
      ) : (
        <form onSubmit={handleSubmit}>
          <h2>Forgot password</h2>
          {error && <p className="error" role="alert">{error}</p>}
          <input
            type="email"
            placeholder="Email"
            aria-label="Email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
          <button type="submit" disabled={sending}>{sending ? 'Sending...' : 'Send reset link'}</button>
        </form>
      )}
      <Link to="/login">Back to login</Link>
    </div>
  )
}

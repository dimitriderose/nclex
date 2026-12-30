import { useState } from 'react'
import { Link } from 'react-router-dom'
import { api, ApiError } from '../services/api'
import {
  hasUsedPasskey,
  isPasskeyCancelled,
  isPasskeySupported,
  shouldOfferPasskey,
  signInWithPasskey,
} from '../services/passkeys'
import { AuthError } from '../components/AuthError'
import { AuthLayout } from '../components/AuthLayout'
import type { AuthUser } from '../types'

const PASSKEY_OFFLINE = 'Passkey login requires internet. Please connect to sign in.'
const PASSKEY_FAILED = 'Could not sign in with that passkey.'

export function LoginPage({ onLogin, sessionEnded }: {
  /** With `offerPassword`, a passkey is offered next. */
  onLogin: (user: AuthUser, offerPassword?: string) => void
  sessionEnded: boolean
}) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [isRegister, setIsRegister] = useState(false)
  const [pendingDeletion, setPendingDeletion] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [passkeyBusy, setPasskeyBusy] = useState(false)

  const clearPendingDeletion = () => {
    if (pendingDeletion) {
      setPendingDeletion(false)
      setError('')
    }
  }

  const signIn = async () => {
    if (isRegister) {
      await api.register(email, password)
    } else {
      await api.login(email, password)
    }
    const me = await api.getMe()
    if (me.authenticated) {
      onLogin(me as unknown as AuthUser, shouldOfferPasskey() ? password : undefined)
    }
  }

  const handlePasskey = async () => {
    setError('')
    setPendingDeletion(false)
    if (!navigator.onLine) {
      setError(PASSKEY_OFFLINE)
      return
    }
    setPasskeyBusy(true)
    try {
      await signInWithPasskey()
      const me = await api.getMe()
      if (me.authenticated) onLogin(me as unknown as AuthUser)
    } catch (err: unknown) {
      if (!isPasskeyCancelled(err)) setError(passkeyProblem(err))
    } finally {
      setPasskeyBusy(false)
    }
  }

  const showError = (err: unknown) => {
    if (!(err instanceof Error)) {
      setError('An error occurred')
      return
    }
    const { status, code } = err as ApiError
    setPendingDeletion(code === 'AccountPendingDeletionException')
    // authedFetch words every 401 as "Authentication required", which misleads here.
    setError(status === 401 && !isRegister ? 'Incorrect email or password.' : err.message)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setPendingDeletion(false)
    try {
      await signIn()
    } catch (err: unknown) {
      showError(err)
    }
  }

  const handleCancelDeletion = async () => {
    setCancelling(true)
    try {
      await api.cancelDeletion({ email, password })
    } catch (err: unknown) {
      // Keeps the button, so the student can try again.
      setError(err instanceof Error ? err.message : 'An error occurred')
      setCancelling(false)
      return
    }
    setPendingDeletion(false)
    setError('')
    try {
      await signIn()
    } catch (err: unknown) {
      showError(err)
    } finally {
      setCancelling(false)
    }
  }

  // First where this browser has used one, otherwise below the form. Not when creating an account.
  const passkeyFirst = hasUsedPasskey()
  const passkeyButton = !isRegister && isPasskeySupported() && (
    <button type="button" className={passkeyFirst ? 'acct-btn' : 'acct-btn outline'} onClick={handlePasskey} disabled={passkeyBusy}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M8 11a4 4 0 1 0 .01 0M11 13l9-9M16 8l3 3" />
      </svg>
      Sign in with passkey
    </button>
  )
  const or = <div className="auth-or">or</div>

  return (
    <AuthLayout>
      <h2>{isRegister ? 'Create your account' : 'Sign in'}</h2>
      {sessionEnded && <p className="auth-note" role="status">Your session has ended. Please sign in again.</p>}
      {error && <AuthError message={error} />}
      {pendingDeletion && (
        <button type="button" className="acct-btn outline" onClick={handleCancelDeletion} disabled={cancelling}>
          Cancel deletion
        </button>
      )}
      {passkeyFirst && passkeyButton && <>{passkeyButton}{or}</>}
      <form onSubmit={handleSubmit}>
        <label className="acct-field">
          Email
          <input
            type="email"
            value={email}
            onChange={(e) => { setEmail(e.target.value); clearPendingDeletion() }}
            required
          />
        </label>
        <label className="acct-field">
          Password
          <input
            type="password"
            aria-describedby={isRegister ? 'password-rule' : undefined}
            value={password}
            onChange={(e) => { setPassword(e.target.value); clearPendingDeletion() }}
            required
            minLength={8}
          />
        </label>
        {isRegister && <p id="password-rule" className="acct-help">At least 8 characters</p>}
        <button type="submit" className={passkeyFirst && passkeyButton ? 'acct-btn outline' : 'acct-btn'} disabled={passkeyBusy}>
          {isRegister ? 'Create account' : 'Sign in'}
        </button>
      </form>
      {!isRegister && <Link className="acct-link" to="/forgot-password">Forgot password?</Link>}
      {!passkeyFirst && passkeyButton && <>{or}{passkeyButton}</>}
      <p className="auth-switch">
        {isRegister ? 'Already have an account?' : 'New here?'}
        <button type="button" className="acct-link" onClick={() => { setIsRegister(!isRegister); clearPendingDeletion() }}>
          {isRegister ? 'Sign in' : 'Create an account'}
        </button>
      </p>
    </AuthLayout>
  )
}

function passkeyProblem(err: unknown): string {
  if (!navigator.onLine) return PASSKEY_OFFLINE
  // A browser error or a lost connection; the server's answers are ApiErrors.
  if (!(err instanceof ApiError)) return `${PASSKEY_FAILED} Please try again or use your password.`
  if (err.status === 401) return PASSKEY_FAILED
  // The "Cancel deletion" button needs a typed email and password, so it is not offered here.
  if (err.code === 'AccountPendingDeletionException') {
    return `${err.message} To cancel the deletion, sign in with your email and password.`
  }
  return err.message
}

import { useEffect, useRef, useState } from 'react'
import { api, ApiError } from '../services/api'
import { isPasskeyCancelled, isPasskeySupported, signInWithPasskey } from '../services/passkeys'
import { messageOf, PASSKEY_OFFLINE, passkeyProblem } from '../services/sign-in-problems'
import { AuthError } from './AuthError'
import { AuthLayout } from './AuthLayout'
import { CODE_NEEDED, codeDigits, CodeField, isWholeCode } from './CodeField'
import type { AuthUser, SecondStepChallenge } from '../types'
import './TwoFactor.css'

const EXPIRED = 'SecondStepExpiredException'
const WRONG_CODE = 'WrongCodeException'
const NO_SESSION = 'Could not sign you in. Please sign in again.'
const PASSKEY_UNUSED = 'No passkey was used. Try again, or use a recovery code.'

type View = 'app' | 'passkey' | 'recovery'

interface Props {
  challenge: SecondStepChallenge
  onCodeSignedIn: (user: AuthUser) => void
  onPasskeySignedIn: (user: AuthUser) => void
  /** Back to the email and password, with `why` if the server ended this step. */
  onLeave: (why?: string) => void
}

/** Asked after the right password, before anyone is signed in. */
export function SecondStep({ challenge, onCodeSignedIn, onPasskeySignedIn, onLeave }: Props) {
  const hasApp = challenge.methods.includes('APP')
  const hasPasskey = challenge.methods.includes('PASSKEY')
  const passkeyWorks = hasPasskey && isPasskeySupported()
  const first: View = hasApp ? 'app' : hasPasskey ? 'passkey' : 'recovery'

  const [view, setView] = useState<View>(first)
  const [code, setCode] = useState('')
  const [recoveryCode, setRecoveryCode] = useState('')
  const [error, setError] = useState('')
  const [unused, setUnused] = useState(false)
  const [busy, setBusy] = useState(false)
  // A second submit can arrive before the disabled button is rendered.
  const running = useRef(false)
  // The ticket is used up once accepted, so trying again only asks who is signed in.
  const accepted = useRef(false)
  // Closes the passkey prompt for a student who has moved on.
  const prompt = useRef<AbortController>()
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      prompt.current?.abort()
    }
  }, [])

  const show = (next: View) => {
    prompt.current?.abort()
    setView(next)
    setError('')
    setUnused(false)
    setCode('')
  }

  const run = async (action: () => Promise<void>, failed: (err: unknown) => void) => {
    if (running.current) return
    running.current = true
    setBusy(true)
    setError('')
    setUnused(false)
    try {
      await action()
    } catch (err) {
      if (mounted.current) failed(err)
    } finally {
      running.current = false
      if (mounted.current) setBusy(false)
    }
  }

  const send = (submit: () => Promise<unknown>) => run(async () => {
    if (!accepted.current) {
      await submit()
      accepted.current = true
    }
    const me = await api.getMe()
    if (me.authenticated) onCodeSignedIn(me as unknown as AuthUser)
    else onLeave(NO_SESSION)
  }, (err) => {
    const { code: refusal } = err as ApiError
    if (refusal === EXPIRED) return onLeave((err as Error).message)
    if (refusal === WRONG_CODE) setCode('')
    setError(messageOf(err))
  })

  const sendCode = (value: string) => send(() => api.secondStep(challenge.ticket, value))

  const submitCode = (e: React.FormEvent) => {
    e.preventDefault()
    if (!accepted.current && !isWholeCode(code)) setError(CODE_NEEDED)
    else sendCode(codeDigits(code))
  }

  const submitRecovery = (e: React.FormEvent) => {
    e.preventDefault()
    send(() => api.secondStepRecovery(challenge.ticket, recoveryCode.trim()))
  }

  const usePasskey = () => {
    if (!navigator.onLine) {
      setError(PASSKEY_OFFLINE)
      return
    }
    const request = (prompt.current = new AbortController())
    run(async () => {
      await signInWithPasskey(request.signal)
      const me = await api.getMe()
      if (me.authenticated) onPasskeySignedIn(me as unknown as AuthUser)
    }, (err) => {
      if (!isPasskeyCancelled(err)) setError(passkeyProblem(err))
      // Not for a prompt closed by moving to another screen.
      else if (!request.signal.aborted) setUnused(true)
    })
  }

  const back = (
    <button type="button" className="acct-btn quiet" onClick={() => onLeave()}>Back to sign in</button>
  )
  const notes = (
    <>
      {unused && <p className="auth-note" role="status">{PASSKEY_UNUSED}</p>}
      {error && <AuthError message={error} />}
    </>
  )

  if (view === 'app') {
    return (
      <AuthLayout>
        <h2>Enter your code</h2>
        <p className="auth-text">Open your authenticator app and enter the 6-digit code for NCLEX Trainer.</p>
        {notes}
        <form onSubmit={submitCode}>
          <CodeField value={code} onChange={setCode} onComplete={sendCode} />
          <button type="submit" className="acct-btn" disabled={busy}>{busy ? 'Signing in...' : 'Sign in'}</button>
        </form>
        {passkeyWorks && (
          <button type="button" className="acct-link" onClick={usePasskey} disabled={busy}>Use my passkey</button>
        )}
        <button type="button" className="acct-link" onClick={() => show('recovery')}>Use a recovery code</button>
        {back}
      </AuthLayout>
    )
  }

  if (view === 'passkey') {
    return (
      <AuthLayout>
        <h2>Now use your passkey</h2>
        <p className="auth-text">
          {passkeyWorks
            ? 'Your password is right. Your account also needs your passkey.'
            : "Your password is right, but this browser can't use passkeys. Use a recovery code, or sign in on a device that has your passkey."}
        </p>
        {notes}
        {passkeyWorks && (
          <button type="button" className="acct-btn" onClick={usePasskey} disabled={busy} autoFocus>Use my passkey</button>
        )}
        <button type="button" className="acct-link" onClick={() => show('recovery')}>Use a recovery code</button>
        {back}
      </AuthLayout>
    )
  }

  return (
    <AuthLayout>
      <h2>Use a recovery code</h2>
      <p className="auth-text">
        Enter one of the codes you saved when you set up two-factor sign-in. It stops working after this.
      </p>
      {notes}
      <form onSubmit={submitRecovery}>
        <label className="acct-field">
          Recovery code
          <input
            type="text"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            className="code-input"
            value={recoveryCode}
            onChange={(e) => setRecoveryCode(e.target.value)}
            required
            autoFocus
          />
        </label>
        <button type="submit" className="acct-btn" disabled={busy}>{busy ? 'Signing in...' : 'Sign in'}</button>
      </form>
      {first !== 'recovery' && (
        <button type="button" className="acct-link" onClick={() => show(first)}>
          {hasApp ? 'Use my authenticator app' : 'Use my passkey'}
        </button>
      )}
      <p className="auth-text">No codes left? Ask whoever runs this app to reset your two-factor sign-in.</p>
      {first === 'recovery' && back}
    </AuthLayout>
  )
}

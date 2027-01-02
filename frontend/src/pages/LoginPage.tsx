import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, ApiError } from '../services/api'
import { canOfferPasskey, isPasskeyCancelled, isPasskeySupported, signInWithPasskey } from '../services/passkeys'
import { messageOf, PASSKEY_OFFLINE, passkeyProblem } from '../services/sign-in-problems'
import { hasNoAnswer, SERVER_UNREACHABLE } from '../services/unreachable'
import { usePasskeyAutofill } from '../hooks/usePasskeyAutofill'
import { useSignUpCode } from '../hooks/useSignUpCode'
import { WaitingForApproval } from '../components/WaitingForApproval'
import { AuthError } from '../components/AuthError'
import { AuthLayout } from '../components/AuthLayout'
import { SecondStep } from '../components/SecondStep'
import type { AuthUser, SecondStepChallenge } from '../types'

const REGISTERED_ONLY = 'Your account was created, but the server stopped answering. Please wait a moment, then sign in.'
const PASSKEY_UNUSED = 'No passkey was used. Try again, or sign in with your password.'
const AGE_REQUIRED = 'Confirm that you are 18 or older to create an account.'
const AWAITING_APPROVAL = 'AccountAwaitingApprovalException'
const LINK_REFUSED = 'SignUpLinkException'
const LINK_NEEDED = 'New accounts need a sign-up link from whoever runs this app.'

export function LoginPage({ onLogin, sessionEnded, serverDown, onAttempt }: {
  /** With `offerPassword`, a passkey is offered next, or two-factor sign-in set up with it. */
  onLogin: (user: AuthUser, offerPassword?: string) => void
  sessionEnded: boolean
  /** The app started without reaching the server. */
  serverDown?: boolean
  onAttempt?: () => void
}) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  // A private sign-up link opens on the create-account form.
  const [signUpCode, forgetSignUpCode] = useSignUpCode()
  const [isRegister, setIsRegister] = useState(signUpCode !== '')
  // Null until the server has said. Without an answer, it refuses a sign-up that needs a link.
  const [linkRequired, setLinkRequired] = useState<boolean | null>(null)
  const [waiting, setWaiting] = useState(false)
  const [ageConfirmed, setAgeConfirmed] = useState(false)
  const [pendingDeletion, setPendingDeletion] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [passkeyBusy, setPasskeyBusy] = useState(false)
  const [passwordBusy, setPasswordBusy] = useState(false)
  // Set once the password is accepted and a code or passkey is still wanted.
  const [secondStep, setSecondStep] = useState<(SecondStepChallenge & { offer: Promise<boolean> }) | null>(null)
  // Set while the button's passkey request is under way, which autofill must not open beside.
  const buttonAsking = useRef(false)

  // The button's prompt was closed, which is not a failure.
  const [passkeyUnused, setPasskeyUnused] = useState(false)

  const mounted = useRef(true)
  // Closes the button's prompt if the student leaves the page.
  const prompt = useRef<AbortController>()
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      prompt.current?.abort()
    }
  }, [])

  const autofill = usePasskeyAutofill(!isRegister && !waiting && !secondStep, (prove) => completePasskeySignIn(prove))

  useEffect(() => {
    api.getSignUpInfo()
      .then((info) => { if (mounted.current) setLinkRequired(info.linkRequired === true) })
      .catch(() => { if (mounted.current) setLinkRequired(false) })
  }, [])

  // A link opened while this page is already up.
  useEffect(() => {
    if (!signUpCode) return
    setWaiting(false)
    setSecondStep(null)
    setIsRegister(true)
    setError('')
    setPendingDeletion(false)
  }, [signUpCode])

  const clearPendingDeletion = () => {
    if (pendingDeletion) {
      setPendingDeletion(false)
      setError('')
    }
  }

  const clearMessages = () => {
    setError('')
    setPendingDeletion(false)
    setPasskeyUnused(false)
    onAttempt?.()
  }

  const switchMode = (register: boolean) => {
    setIsRegister(register)
    setAgeConfirmed(false)
    setError((current) => (current === AGE_REQUIRED ? '' : current))
  }

  const showWaiting = () => {
    clearMessages()
    switchMode(false)
    setPassword('')
    setWaiting(true)
  }

  const signIn = async () => {
    autofill.stop()
    setPasswordBusy(true)
    let signedIn = false
    try {
      // Asked alongside, and answered before onLogin, so the app never shows ahead of the offer.
      const offer = canOfferPasskey()
      if (isRegister) {
        const reply = await api.register(email, password, ...(signUpCode ? [signUpCode] as const : []))
        // The account is made, so the link has done its work here.
        forgetSignUpCode()
        if (reply?.waitingForApproval) {
          showWaiting()
          return
        }
      } else {
        const reply = await api.login(email, password)
        // Someone with an account has no use for a link, which this tab would otherwise keep.
        forgetSignUpCode()
        if (reply?.secondStep) {
          setSecondStep({ ...reply.secondStep, offer })
          return
        }
      }
      const me = await api.getMe().catch((err) => {
        if (!isRegister || !hasNoAnswer(err)) throw err
        // Registering again would be refused.
        switchMode(false)
        throw new Error(REGISTERED_ONLY)
      })
      if (me.authenticated) {
        signedIn = true
        await finishSignIn(me as unknown as AuthUser, offer)
      }
    } finally {
      // Signed in, this page is on its way out.
      if (!signedIn) {
        setPasswordBusy(false)
        // A form can be submitted by script despite its disabled button.
        if (!buttonAsking.current) autofill.resume()
      }
    }
  }

  const finishSignIn = async (me: AuthUser, offer: Promise<boolean>) => {
    const wanted = me.twoFactorSetupRequired || (await offer)
    onLogin(me, wanted ? password : undefined)
  }

  /** Back to the email and password, saying why if the server ended the second step. */
  const leaveSecondStep = (why = '') => {
    setSecondStep(null)
    setPassword('')
    setError(why)
  }

  /** From the button or from autofill: `prove` gets the passkey accepted. */
  const completePasskeySignIn = async (prove: () => Promise<void>) => {
    clearMessages()
    setPasskeyBusy(true)
    let proved = false
    try {
      await prove()
      proved = true
      forgetSignUpCode()
      const me = await api.getMe()
      // Even if the student has left this page: the cookies are set, and the app outlives it.
      if (me.authenticated) onLogin(me as unknown as AuthUser)
      else if (mounted.current) autofill.resume()
    } catch (err: unknown) {
      if (!mounted.current) return
      if (isPasskeyCancelled(err)) setPasskeyUnused(true)
      else if (err instanceof ApiError && err.code === AWAITING_APPROVAL) showWaiting()
      // Before `proved`, an error without a status may be the browser's own.
      else setError(proved && hasNoAnswer(err) && navigator.onLine ? SERVER_UNREACHABLE : passkeyProblem(err))
      autofill.resume()
    } finally {
      if (mounted.current) setPasskeyBusy(false)
    }
  }

  const handlePasskey = async () => {
    clearMessages()
    if (!navigator.onLine) {
      setError(PASSKEY_OFFLINE)
      return
    }
    setPasskeyBusy(true)
    buttonAsking.current = true
    await autofill.stop()
    const request = (prompt.current = new AbortController())
    if (!mounted.current) request.abort()
    await completePasskeySignIn(() => signInWithPasskey(request.signal))
    buttonAsking.current = false
  }

  const showError = (err: unknown) => {
    const { status, code } = (err ?? {}) as ApiError
    if (code === AWAITING_APPROVAL) {
      showWaiting()
      return
    }
    if (code === LINK_REFUSED) {
      forgetSignUpCode()
      setLinkRequired(true)
      switchMode(false)
    }
    setPendingDeletion(code === 'AccountPendingDeletionException')
    // authedFetch words every 401 as "Authentication required", which misleads here.
    setError(status === 401 && !isRegister ? 'Incorrect email or password.' : messageOf(err))
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    clearMessages()
    if (isRegister && !ageConfirmed) {
      setError(AGE_REQUIRED)
      return
    }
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
      setError(messageOf(err))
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

  if (waiting) return <WaitingForApproval onBack={() => setWaiting(false)} />

  if (secondStep) {
    return (
      <SecondStep
        challenge={secondStep}
        onCodeSignedIn={(me) => finishSignIn(me, secondStep.offer)}
        onPasskeySignedIn={(me) => onLogin(me)}
        onLeave={leaveSecondStep}
      />
    )
  }

  // With the link, or where none is needed.
  const offerCreate = signUpCode !== '' || linkRequired === false

  return (
    <AuthLayout>
      <h2>{isRegister ? 'Create your account' : 'Sign in'}</h2>
      {sessionEnded && <p className="auth-note" role="status">Your session has ended. Please sign in again.</p>}
      {serverDown && !sessionEnded && <p className="auth-note" role="status">{SERVER_UNREACHABLE}</p>}
      {passkeyUnused && <p className="auth-note" role="status">{PASSKEY_UNUSED}</p>}
      {error && <AuthError message={error} />}
      {pendingDeletion && (
        <button type="button" className="acct-btn outline" onClick={handleCancelDeletion} disabled={cancelling}>
          Cancel deletion
        </button>
      )}
      <form onSubmit={handleSubmit}>
        <label className="acct-field">
          Email
          <input
            type="email"
            // "webauthn" is where the browser hangs its passkey suggestion.
            autoComplete={isRegister ? 'username' : 'username webauthn'}
            value={email}
            onChange={(e) => { setEmail(e.target.value); clearPendingDeletion() }}
            required
          />
        </label>
        <label className="acct-field">
          Password
          <input
            type="password"
            autoComplete={isRegister ? 'new-password' : 'current-password'}
            aria-describedby={isRegister ? 'password-rule' : undefined}
            value={password}
            onChange={(e) => { setPassword(e.target.value); clearPendingDeletion() }}
            required
            minLength={8}
          />
        </label>
        {isRegister && <p id="password-rule" className="acct-help">At least 8 characters</p>}
        {isRegister && (
          <div>
            {/* Not `required`: the browser's own message would not say what is wanted. */}
            <label className="auth-check">
              <input
                type="checkbox"
                aria-required="true"
                checked={ageConfirmed}
                onChange={(e) => {
                  setAgeConfirmed(e.target.checked)
                  setError((current) => (current === AGE_REQUIRED ? '' : current))
                }}
              />
              I'm 18 or older
            </label>
            {/* A new tab, so that what has been typed here is kept. */}
            <p className="acct-help">
              Our{' '}
              <a href="/privacy" target="_blank" rel="noopener">
                privacy policy<span className="sr-only"> (opens in a new tab)</span>
              </a>{' '}
              explains what we collect and why.
            </p>
          </div>
        )}
        <button type="submit" className="acct-btn" disabled={passkeyBusy || passwordBusy || cancelling}>
          {isRegister ? 'Create account' : 'Sign in'}
        </button>
      </form>
      {!isRegister && <Link className="acct-link" to="/forgot-password">Forgot password?</Link>}
      {!isRegister && isPasskeySupported() && (
        <>
          <div className="auth-or">or</div>
          <button type="button" className="acct-btn outline" onClick={handlePasskey} disabled={passkeyBusy || passwordBusy || cancelling}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M8 11a4 4 0 1 0 .01 0M11 13l9-9M16 8l3 3" />
            </svg>
            Sign in with a passkey
          </button>
        </>
      )}
      {isRegister || offerCreate ? (
        <p className="auth-switch">
          {isRegister ? 'Already have an account?' : 'New here?'}
          <button type="button" className="acct-link" onClick={() => { switchMode(!isRegister); setPasskeyUnused(false); clearPendingDeletion() }}>
            {isRegister ? 'Sign in' : 'Create an account'}
          </button>
        </p>
      ) : (
        linkRequired && <p className="auth-switch">{LINK_NEEDED}</p>
      )}
    </AuthLayout>
  )
}

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useReloadOnReconnect } from '../hooks/useReloadOnReconnect'
import { api, ApiError, isWrongPassword } from '../services/api'
import {
  createPasskey, createPasskeyProblem, isPasskeyCancelled, isPasskeySupported, signInWithPasskey, takenNames,
} from '../services/passkeys'
import { messageOf, passkeyProblem } from '../services/sign-in-problems'
import { hasNoAnswer, isUnreachable } from '../services/unreachable'
import { AuthenticatorSteps } from '../components/AuthenticatorSteps'
import { AuthError } from '../components/AuthError'
import { AuthLayout } from '../components/AuthLayout'
import { RecoveryCodes } from '../components/RecoveryCodes'
import type { AuthenticatorSetup, AuthUser, TwoFactorStatus } from '../types'
import '../components/TwoFactor.css'

const PASSWORD_NEEDED = 'Enter your password first.'
const PASSKEY_NOT_CREATED = 'No passkey was created. Try again, or use an authenticator app.'
const PASSKEY_UNUSED = 'No passkey was used. Try again.'
const EVERYONE = 'Everyone needs this to use the app. '

type Step =
  | { name: 'loading' }
  | { name: 'choice' }
  // A factor was proved, but the password sent for the codes was refused.
  | { name: 'password' }
  | { name: 'app'; setup: AuthenticatorSetup }
  // `codes` is null while they are being made.
  | { name: 'codes'; codes: string[] | null; passkeyOnly: boolean }

interface Props {
  userId: string
  email: string
  /** The password just typed, if it was: a student already signed in is asked for it. */
  password: string | null
  onDone: () => void
  /** The passkey picked was another account's, which is now the one signed in. */
  onOtherStudent: (user: AuthUser) => void
  /** Turned on from Settings by choice: "Cancel" in place of "Logout". */
  optional?: boolean
  onLeave: () => void
}

/** Stands in for the app until the account has two-factor sign-in, or for Settings while it is turned on. */
export function TwoFactorSetupPage({
  userId, email, password: typedAtSignIn, onDone, onOtherStudent, optional = false, onLeave,
}: Props) {
  const [step, setStep] = useState<Step>({ name: 'loading' })
  // The account has a passkey that counts, so using it is offered before creating one.
  const [passkeyReady, setPasskeyReady] = useState(false)
  // Set once a factor has been proved in this visit. One set up earlier may be gone by now.
  const proved = useRef(false)
  // Signed in with a passkey, which may turn out to be another account's.
  const checkAccount = useRef(false)
  // Null when it has to be asked for.
  const [held, setHeld] = useState(typedAtSignIn)
  const [entry, setEntry] = useState('')
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  // The codes on screen are no longer the account's.
  const [replaced, setReplaced] = useState(false)
  // A double click can arrive before the disabled button is rendered.
  const running = useRef(false)
  // Failed for want of the server, so it is tried again when it is back.
  const [lost, setLost] = useState(false)
  // Asked early, so that saving a passkey need not wait for the names in use.
  const [taken] = useState(takenNames)
  const prompt = useRef<AbortController>()
  const gone = useRef(false)
  useEffect(() => {
    gone.current = false
    return () => {
      gone.current = true
      prompt.current?.abort()
    }
  }, [])

  const done = useRef(onDone)
  done.current = onDone
  const otherStudent = useRef(onOtherStudent)
  otherStudent.current = onOtherStudent
  // For `proceed`, which outlives the renders that change it.
  const password = useRef(held)
  password.current = held

  const showFailure = useCallback((err: unknown) => {
    setError(messageOf(err))
    setLost(isUnreachable(err))
  }, [])

  const askPassword = useCallback(() => {
    password.current = null
    setHeld(null)
    setEntry('')
    setStep({ name: 'password' })
  }, [])

  /** True if there is nothing to set up any more. */
  const finished = useCallback((status: TwoFactorStatus) => {
    // Set up already, or no longer something that has to be.
    const over = status.setUp || (!optional && status.required === false)
    if (over) done.current()
    return over
  }, [optional])

  const load = useCallback(async () => {
    setError('')
    setLost(false)
    try {
      const status = await api.getTwoFactor()
      if (gone.current || finished(status)) return
      setPasskeyReady(status.passkeyReady)
      setStep({ name: 'choice' })
    } catch (err) {
      showFailure(err)
    }
  }, [finished, showFailure])

  /** From a proved factor to new recovery codes. "Try again" comes back here. */
  const proceed = useCallback(async () => {
    proved.current = true
    setError('')
    setLost(false)
    setStep({ name: 'codes', codes: null, passkeyOnly: false })
    try {
      if (checkAccount.current) {
        const me = await api.getMe()
        if (me.authenticated && me.userId !== userId) return otherStudent.current(me as unknown as AuthUser)
        checkAccount.current = false
      }
      const status = await api.getTwoFactor()
      if (gone.current || finished(status)) return
      const { codes } = await api.createRecoveryCodes(password.current!)
      setStep({ name: 'codes', codes, passkeyOnly: !status.appSetUpAt })
    } catch (err) {
      if (!isWrongPassword(err)) return showFailure(err)
      askPassword()
      setError((err as Error).message)
    }
  }, [userId, finished, showFailure, askPassword])

  const retry = () => (proved.current ? proceed() : load())

  // Once, as every set of new codes replaces the one before.
  const opened = useRef(false)
  useEffect(() => {
    if (opened.current) return
    opened.current = true
    load()
  }, [load])
  useReloadOnReconnect(lost, retry)

  const run = async (action: () => Promise<void>, failed: (err: unknown) => void) => {
    if (running.current) return
    running.current = true
    setBusy(true)
    setError('')
    setNote('')
    try {
      await action()
    } catch (err) {
      if (!gone.current) failed(err)
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  const keep = (accepted: string) => {
    password.current = accepted
    setHeld(accepted)
  }

  /** The password to send, or null after asking for it. */
  const passwordToSend = () => {
    const typed = held ?? entry
    if (!typed) setError(PASSWORD_NEEDED)
    return typed || null
  }

  // A refused password is asked for again.
  const forgetIfRefused = (err: unknown) => {
    if (!isWrongPassword(err)) return
    setHeld(null)
    setEntry('')
  }

  const startApp = () => {
    const typed = passwordToSend()
    if (!typed) return
    run(async () => {
      const setup = await api.startAuthenticator(typed)
      keep(typed)
      setStep({ name: 'app', setup })
    }, (err) => {
      forgetIfRefused(err)
      setError(messageOf(err))
    })
  }

  const addPasskey = () => {
    const typed = passwordToSend()
    if (!typed) return
    const request = (prompt.current = new AbortController())
    run(async () => {
      try {
        await createPasskey(typed, taken, { signal: request.signal })
      } catch (err) {
        if ((err as Error).name !== 'InvalidStateError') throw err
        // This device has one already. Signing in with it is what makes it count.
        return signInWithExisting(typed, request.signal)
      }
      keep(typed)
      await proceed()
    }, (err) => {
      forgetIfRefused(err)
      if (isPasskeyCancelled(err)) setNote(PASSKEY_NOT_CREATED)
      else setError(hasNoAnswer(err) ? messageOf(err) : createPasskeyProblem(err))
    })
  }

  const signInWithExisting = async (typed: string, signal: AbortSignal) => {
    try {
      await signInWithPasskey(signal)
    } catch (err) {
      if (gone.current) return
      if (isPasskeyCancelled(err)) setNote(PASSKEY_UNUSED)
      else setError(passkeyProblem(err))
      return
    }
    keep(typed)
    checkAccount.current = true
    await proceed()
  }

  const usePasskey = () => {
    const typed = passwordToSend()
    if (!typed) return
    const request = (prompt.current = new AbortController())
    run(() => signInWithExisting(typed, request.signal), (err) => setError(messageOf(err)))
  }

  const complete = (codes: string[]) => run(async () => {
    setReplaced(false)
    // One of the codes on screen, which shows that these are the ones the account has.
    await api.completeTwoFactor(codes[0])
    onDone()
  }, (err) => {
    // Others have been made since, as in another tab.
    setReplaced((err as ApiError).status === 409)
    setError(messageOf(err))
  })

  const makeNewCodes = () => {
    setReplaced(false)
    run(proceed, showFailure)
  }

  const backToChoice = () => {
    setError('')
    setNote('')
    setStep({ name: 'choice' })
  }

  const submitPassword = (e: React.FormEvent) => {
    e.preventDefault()
    const typed = passwordToSend()
    if (!typed) return
    run(async () => {
      keep(typed)
      await proceed()
    }, showFailure)
  }

  const leave = (
    <button type="button" className="acct-btn quiet" onClick={onLeave}>{optional ? 'Cancel' : 'Logout'}</button>
  )
  const Frame = optional ? InSettings : AuthLayout
  const everyone = optional ? '' : EVERYONE
  const passwordField = (
    <>
      {/* Tells password managers which account the password belongs to. */}
      <input type="email" autoComplete="username" value={email} readOnly hidden />
      <label className="acct-field">
        Password, to confirm it's you
        <input
          type="password"
          autoComplete="current-password"
          value={entry}
          onChange={(e) => setEntry(e.target.value)}
        />
      </label>
    </>
  )
  const notes = (
    <>
      {note && <p className="auth-note" role="status">{note}</p>}
      {error && <AuthError message={error} />}
    </>
  )

  if (step.name === 'loading') {
    return (
      <Frame>
        <h2>Set up two-factor sign-in</h2>
        {notes}
        {error
          ? <button type="button" className="acct-btn" onClick={retry}>Try again</button>
          : <p className="auth-text" role="status">Loading...</p>}
        {leave}
      </Frame>
    )
  }

  if (step.name === 'password') {
    return (
      <Frame>
        <h2>Set up two-factor sign-in</h2>
        <p className="auth-text">Enter your password, then save your recovery codes.</p>
        {notes}
        <form onSubmit={submitPassword}>
          {passwordField}
          <button type="submit" className="acct-btn" disabled={busy}>Continue</button>
        </form>
        {leave}
      </Frame>
    )
  }

  if (step.name === 'codes') {
    return (
      <Frame>
        <h2>Save your recovery codes</h2>
        {notes}
        {replaced && (
          <button type="button" className="acct-btn outline" onClick={makeNewCodes} disabled={busy}>
            Make new codes
          </button>
        )}
        {step.codes ? (
          <RecoveryCodes
            codes={step.codes}
            passkeyOnly={step.passkeyOnly}
            submit="Continue"
            busy={busy}
            onDone={() => complete(step.codes!)}
          />
        ) : error ? (
          <button type="button" className="acct-btn" onClick={retry}>Try again</button>
        ) : (
          <p className="auth-text" role="status">Making your codes...</p>
        )}
        {/* A way out if something is wrong. */}
        {(optional || error) && leave}
      </Frame>
    )
  }

  if (step.name === 'app') {
    return (
      <Frame>
        <h2>Set up two-factor sign-in</h2>
        <p className="auth-text">
          {everyone}You'll need an authenticator app on your phone, such as Google Authenticator, Microsoft
          Authenticator or 1Password.
        </p>
        <AuthenticatorSteps setup={step.setup} onConfirmed={proceed} />
        <button type="button" className="acct-link two-centre" onClick={backToChoice}>Back</button>
        {leave}
      </Frame>
    )
  }

  const passkeys = isPasskeySupported()
  return (
    <Frame>
      <h2>Set up two-factor sign-in</h2>
      <p className="auth-text">
        {everyone}{passkeys && 'Pick one. You can add the other later in Settings.'}
      </p>
      {notes}
      {held === null && passwordField}
      {passkeys && (
        <>
          <button type="button" className="acct-btn" onClick={passkeyReady ? usePasskey : addPasskey} disabled={busy}>
            {passkeyReady ? 'Use my passkey' : 'Create a passkey'}
          </button>
          <p className="acct-help two-centre">Sign in with your face, fingerprint or device PIN. No codes to type.</p>
          {passkeyReady && (
            <button type="button" className="acct-link two-centre" onClick={addPasskey} disabled={busy}>
              Create another passkey
            </button>
          )}
          <div className="auth-or">or</div>
        </>
      )}
      <button type="button" className={passkeys ? 'acct-btn outline' : 'acct-btn'} onClick={startApp} disabled={busy}>
        Use an authenticator app
      </button>
      <p className="acct-help two-centre">Type a 6-digit code from your phone after your password.</p>
      {leave}
    </Frame>
  )
}

/** The same column without the logo, as the app's own header is above it. */
function InSettings({ children }: { children: ReactNode }) {
  return (
    <div className="auth-page two-inline">
      <div className="auth-card">{children}</div>
    </div>
  )
}

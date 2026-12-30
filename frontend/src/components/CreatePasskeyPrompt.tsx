import { useEffect, useRef, useState } from 'react'
import {
  createPasskey,
  createPasskeyProblem,
  dismissPasskeyPrompt,
  isPasskeyCancelled,
  newPasskeyLabel,
  PASSKEY_ALREADY_HERE,
  PASSKEY_INTRO,
  PASSKEY_NOT_CREATED,
} from '../services/passkeys'
import { AuthError } from './AuthError'
import { AuthLayout } from './AuthLayout'

/** Offered after signing in with a password, which is held only until it has been used. */
export function CreatePasskeyPrompt({ password, onPasswordUsed, onDone }: {
  password: string
  onPasswordUsed: () => void
  onDone: () => void
}) {
  const [step, setStep] = useState<'offer' | 'created' | 'exists'>('offer')
  const [creating, setCreating] = useState(false)
  const [cancelled, setCancelled] = useState(false)
  const [error, setError] = useState('')
  // Asked early: Safari opens its passkey sheet only shortly after the tap.
  const [label] = useState(newPasskeyLabel)
  // "Not now" stays usable while creating, so the student is never stuck here.
  const gone = useRef(false)
  // Closed with the offer: they have just declined it.
  const prompt = useRef<AbortController>()
  useEffect(() => {
    gone.current = false
    return () => {
      gone.current = true
      prompt.current?.abort()
    }
  }, [])

  const finish = () => {
    if (gone.current) return
    gone.current = true
    onDone()
  }

  const showResult = (result: 'created' | 'exists') => {
    // A late answer, after they have moved on.
    if (gone.current) return
    onPasswordUsed()
    setStep(result)
  }

  const handleCreate = async () => {
    const request = (prompt.current = new AbortController())
    setCreating(true)
    setCancelled(false)
    setError('')
    try {
      await createPasskey(password, await label, { thisDeviceOnly: true, signal: request.signal })
      showResult('created')
    } catch (err) {
      // Trying again could only fail the same way.
      if ((err as Error).name === 'InvalidStateError') return showResult('exists')
      setCancelled(isPasskeyCancelled(err))
      setError(createPasskeyProblem(err))
      setCreating(false)
    }
  }

  if (step !== 'offer') {
    return (
      <AuthLayout>
        {step === 'created' ? (
          <Result heading="Passkey created" onContinue={finish}>
            Next time, choose "Sign in with a passkey". You can manage your passkeys in Settings.
          </Result>
        ) : (
          <Result heading="You already have a passkey" onContinue={finish}>{PASSKEY_ALREADY_HERE}</Result>
        )}
      </AuthLayout>
    )
  }

  return (
    <AuthLayout>
      <h2>Create a passkey for faster sign-in?</h2>
      <p className="auth-text">{PASSKEY_INTRO}</p>
      {cancelled && <p className="auth-note" role="status">{PASSKEY_NOT_CREATED}</p>}
      {error && <AuthError message={error} />}
      <button type="button" className="acct-btn" onClick={handleCreate} disabled={creating}>
        {creating ? 'Creating...' : 'Create a passkey'}
      </button>
      <button type="button" className="acct-btn outline" onClick={() => { dismissPasskeyPrompt(); finish() }}>
        Not now
      </button>
    </AuthLayout>
  )
}

function Result({ heading, children, onContinue }: { heading: string; children: string; onContinue: () => void }) {
  // The button that was focused has gone, so the new heading takes its place.
  const title = useRef<HTMLHeadingElement>(null)
  useEffect(() => title.current?.focus(), [])
  return (
    <>
      <h2 ref={title} tabIndex={-1}>{heading}</h2>
      <p className="auth-text">{children}</p>
      <button type="button" className="acct-btn" onClick={onContinue}>Continue</button>
    </>
  )
}

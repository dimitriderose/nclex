import { useRef, useState } from 'react'
import { addPasskey, addPasskeyProblem, deviceLabel, dismissPasskeyPrompt } from '../services/passkeys'
import { AuthError } from './AuthError'
import { AuthLayout } from './AuthLayout'

/** Offered once, after signing in with a password. The password is held only while this shows. */
export function AddPasskeyPrompt({ password, onDone }: { password: string; onDone: () => void }) {
  const [adding, setAdding] = useState(false)
  const [error, setError] = useState('')
  // "Not now" stays usable while adding, so the student is never stuck here.
  const done = useRef(false)

  const finish = () => {
    if (done.current) return
    done.current = true
    onDone()
  }

  const handleAdd = async () => {
    setAdding(true)
    setError('')
    try {
      await addPasskey(password, deviceLabel())
      finish()
    } catch (err) {
      setError(addPasskeyProblem(err))
      setAdding(false)
    }
  }

  return (
    <AuthLayout>
      <h2>Add a passkey for faster sign-in?</h2>
      <p className="auth-text">Next time, sign in with your face, fingerprint or device PIN instead of your password.</p>
      {error && <AuthError message={error} />}
      <button type="button" className="acct-btn" onClick={handleAdd} disabled={adding}>{adding ? 'Adding...' : 'Add passkey'}</button>
      <button type="button" className="acct-btn outline" onClick={() => { dismissPasskeyPrompt(); finish() }}>
        Not now
      </button>
    </AuthLayout>
  )
}

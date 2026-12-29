import { useRef, useState } from 'react'
import { addPasskey, addPasskeyProblem, deviceLabel, dismissPasskeyPrompt } from '../services/passkeys'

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
    <div className="login-page">
      <h1>NCLEX Trainer v5</h1>
      <h2>Add a passkey for faster login?</h2>
      <p>Next time, sign in with your face, fingerprint or device PIN instead of your password.</p>
      {error && <p className="error" role="alert">{error}</p>}
      <button type="button" onClick={handleAdd} disabled={adding}>{adding ? 'Adding...' : 'Add passkey'}</button>
      <button type="button" className="passkey-secondary" onClick={() => { dismissPasskeyPrompt(); finish() }}>
        Not now
      </button>
    </div>
  )
}

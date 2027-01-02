import { useEffect, useRef, useState } from 'react'
import { api } from '../services/api'
import { getCredential, isPasskeyCancelled, isPasskeySupported } from '../services/passkeys'
import { messageOf, passkeyProblem } from '../services/sign-in-problems'
import { CODE_NEEDED, codeDigits, CodeField, isWholeCode } from './CodeField'
import type { SecondStepProof } from '../types'
import './Account.css'
import './TwoFactor.css'

const PASSKEY_UNUSED = 'No passkey was used. Try again.'

/**
 * Asks someone already signed in for their second step again, before a change that a stolen
 * session must not be able to make. Nothing is sent without a press of a button.
 */
export function ConfirmSecondStep({ app, passkey, submit, onConfirm, onCancel, onBusy }: {
  /** An authenticator app is set up. */
  app: boolean
  /** There is a passkey that counts. */
  passkey: boolean
  submit: string
  /** Rejects if the server refuses. */
  onConfirm: (proof: SecondStepProof) => Promise<void>
  onCancel: () => void
  onBusy?: (busy: boolean) => void
}) {
  const passkeyWorks = passkey && isPasskeySupported()
  // With neither, a recovery code is all there is.
  const onlyRecovery = !app && !passkeyWorks
  const [recovery, setRecovery] = useState(onlyRecovery)
  const [code, setCode] = useState('')
  const [recoveryCode, setRecoveryCode] = useState('')
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  const prompt = useRef<AbortController>()
  useEffect(() => () => prompt.current?.abort(), [])

  const send = async (prove: () => Promise<SecondStepProof>, failed: (err: unknown) => void) => {
    if (running.current) return
    running.current = true
    setBusy(true)
    onBusy?.(true)
    setError('')
    setNote('')
    try {
      await onConfirm(await prove())
    } catch (err) {
      failed(err)
    } finally {
      running.current = false
      setBusy(false)
      onBusy?.(false)
    }
  }

  const refused = (err: unknown) => {
    setCode('')
    setError(messageOf(err))
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (recovery) send(async () => ({ recoveryCode: recoveryCode.trim() }), refused)
    else if (isWholeCode(code)) send(async () => ({ code: codeDigits(code) }), refused)
    else setError(CODE_NEEDED)
  }

  const usePasskey = () => {
    const { signal } = (prompt.current = new AbortController())
    // Only the browser's answer: this must not sign anyone in.
    let answered = false
    send(async () => {
      const ceremony = await api.passkeyLoginOptions()
      const { json } = await getCredential(ceremony.publicKey, { signal })
      answered = true
      return { ceremonyId: ceremony.ceremonyId, credential: json }
    }, (err) => {
      if (isPasskeyCancelled(err)) setNote(PASSKEY_UNUSED)
      else setError(answered ? messageOf(err) : passkeyProblem(err))
    })
  }

  return (
    <form className="two-form" onSubmit={handleSubmit}>
      {recovery ? (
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
      ) : app && <CodeField value={code} onChange={setCode} />}
      {note && <p className="acct-help" role="status">{note}</p>}
      {error && <p className="acct-error" role="alert">{error}</p>}
      {(recovery || app) && (
        <button type="submit" className="acct-btn" disabled={busy}>{busy ? 'Checking...' : submit}</button>
      )}
      {!recovery && passkeyWorks && (
        <button type="button" className={app ? 'acct-btn outline' : 'acct-btn'} onClick={usePasskey} disabled={busy}>
          Use my passkey
        </button>
      )}
      {!onlyRecovery && (
        <button type="button" className="acct-link two-centre" onClick={() => { setRecovery(!recovery); setError('') }}>
          {recovery ? (app ? 'Use my authenticator app' : 'Use my passkey instead') : 'Use a recovery code'}
        </button>
      )}
      <button type="button" className="acct-btn quiet" onClick={onCancel} disabled={busy}>Cancel</button>
    </form>
  )
}

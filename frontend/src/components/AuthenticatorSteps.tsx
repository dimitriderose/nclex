import { useEffect, useRef, useState } from 'react'
import { api, ApiError } from '../services/api'
import { messageOf } from '../services/sign-in-problems'
import { AuthError } from './AuthError'
import { CODE_NEEDED, codeDigits, CodeField, isWholeCode } from './CodeField'
import type { AuthenticatorSetup, TwoFactorStatus } from '../types'
import './TwoFactor.css'

// A phone can't scan its own screen.
const isPhone = () => window.matchMedia?.('(pointer: coarse), (max-width: 640px)').matches ?? false

/** Adds the key to an authenticator app, then proves it with the app's first code. */
export function AuthenticatorSteps({ setup, onConfirmed, onBusy }: {
  setup: AuthenticatorSetup
  onConfirmed: (status: TwoFactorStatus) => void
  onBusy?: (busy: boolean) => void
}) {
  const [showKey, setShowKey] = useState(isPhone)
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const running = useRef(false)

  const confirm = async (value: string) => {
    if (running.current) return
    running.current = true
    setBusy(true)
    onBusy?.(true)
    setError('')
    try {
      const status = await api.confirmAuthenticator(setup.setupId, value)
      onBusy?.(false)
      onConfirmed(status)
    } catch (err) {
      if ((err as ApiError).code === 'WrongCodeException') setCode('')
      setError(messageOf(err))
      onBusy?.(false)
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (isWholeCode(code)) confirm(codeDigits(code))
    else setError(CODE_NEEDED)
  }

  return (
    <>
      {showKey ? (
        <KeySteps setup={setup} onShowQr={() => setShowKey(false)} />
      ) : (
        <>
          <p className="two-step"><b>1.</b> Scan this with your authenticator app.</p>
          <QrCode uri={setup.uri} onFailed={() => setShowKey(true)} />
          <button type="button" className="acct-link two-centre" onClick={() => setShowKey(true)}>Can't scan it?</button>
        </>
      )}
      <p className="two-step"><b>2.</b> Enter the 6-digit code it shows.</p>
      <form className="two-form" onSubmit={handleSubmit}>
        <CodeField value={code} onChange={setCode} onComplete={confirm} />
        {error && <AuthError message={error} />}
        <button type="submit" className="acct-btn" disabled={busy}>{busy ? 'Checking...' : 'Continue'}</button>
      </form>
    </>
  )
}

function KeySteps({ setup, onShowQr }: { setup: AuthenticatorSetup; onShowQr: () => void }) {
  const [copied, setCopied] = useState('')

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(setup.secret)
      setCopied('Key copied.')
    } catch {
      setCopied("Couldn't copy it. Select the key and copy it yourself.")
    }
  }

  return (
    <>
      <p className="two-step"><b>1.</b> Add NCLEX Trainer to your authenticator app.</p>
      <a className="acct-btn outline" href={setup.uri}>Open my authenticator app</a>
      <div className="two-key">
        <span>Or copy this key into it</span>
        <strong>{setup.secret.match(/.{1,4}/g)?.join(' ')}</strong>
        <button type="button" className="acct-link" onClick={copy}>Copy key</button>
        <p className="acct-help" role="status">{copied}</p>
      </div>
      <button type="button" className="acct-link two-centre" onClick={onShowQr}>Show a QR code instead</button>
    </>
  )
}

/** Drawn here in the browser: the address holds the key, so it is sent nowhere. */
function QrCode({ uri, onFailed }: { uri: string; onFailed: () => void }) {
  const [image, setImage] = useState('')
  const failed = useRef(onFailed)
  failed.current = onFailed

  useEffect(() => {
    let stopped = false
    import('uqr').then(
      ({ renderSVG }) => {
        if (!stopped) setImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(renderSVG(uri))}`)
      },
      // Not loaded, as when offline. The key does the same job.
      () => { if (!stopped) failed.current() },
    )
    return () => { stopped = true }
  }, [uri])

  return (
    <div className="two-qr">
      {image && <img src={image} alt="QR code for your authenticator app" />}
    </div>
  )
}

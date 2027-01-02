import { useEffect, useRef, useState } from 'react'
import './AuthLayout.css'
import './TwoFactor.css'

const FILE_NAME = 'nclex-trainer-recovery-codes.txt'

/** What the downloaded file says, so that it still makes sense when found later. */
function fileText(codes: string[]): string {
  const date = new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
  return [
    'NCLEX Trainer recovery codes',
    `Site: ${window.location.origin}`,
    `Saved: ${date}`,
    'Each code works once.',
    '',
    ...codes,
    '',
  ].join('\n')
}

function download(codes: string[]): void {
  const url = URL.createObjectURL(new Blob([fileText(codes)], { type: 'text/plain' }))
  const link = document.createElement('a')
  link.href = url
  link.download = FILE_NAME
  link.click()
  // Not at once, which can cancel the download in some browsers.
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** New recovery codes, which are shown only now. The button waits for them to be saved. */
export function RecoveryCodes({ codes, passkeyOnly, submit, busy, onDone }: {
  codes: string[]
  /** The student has a passkey and no authenticator app. */
  passkeyOnly: boolean
  submit: string
  busy?: boolean
  onDone: () => void
}) {
  const [saved, setSaved] = useState(false)
  const [copied, setCopied] = useState('')
  const intro = useRef<HTMLParagraphElement>(null)
  // What was focused has gone, so the new text takes its place.
  useEffect(() => intro.current?.focus(), [])

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(codes.join('\n'))
      setCopied('Codes copied.')
    } catch {
      setCopied("Couldn't copy them. Use Download, or write them down.")
    }
  }

  return (
    <>
      <p ref={intro} tabIndex={-1} className="auth-text two-intro">
        {passkeyOnly
          ? 'If you lose your device, one of these gets you in instead of your passkey.'
          : 'If you lose your phone, one of these gets you in instead of the code.'}
        {" Each works once. They won't be shown again."}
      </p>
      <ul className="two-codes" aria-label="Recovery codes">
        {codes.map((code) => <li key={code}>{code}</li>)}
      </ul>
      <div className="two-pair">
        <button type="button" className="acct-btn outline" onClick={copy}>Copy</button>
        <button type="button" className="acct-btn outline" onClick={() => download(codes)}>Download</button>
      </div>
      <p className="acct-help" role="status">{copied}</p>
      <label className="auth-check">
        <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
        I've saved these codes
      </label>
      <button type="button" className="acct-btn" disabled={!saved || busy} onClick={onDone}>{submit}</button>
    </>
  )
}

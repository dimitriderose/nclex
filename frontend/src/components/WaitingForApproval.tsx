import { useEffect, useRef } from 'react'
import { AuthLayout } from './AuthLayout'

/** What a new account sees until an admin approves it. */
export function WaitingForApproval({ onBack }: { onBack: () => void }) {
  const headingRef = useRef<HTMLHeadingElement>(null)
  // The form that had focus is gone.
  useEffect(() => { headingRef.current?.focus() }, [])

  return (
    <AuthLayout>
      <h2 ref={headingRef} tabIndex={-1}>Your account is waiting for approval</h2>
      <p className="auth-text">Whoever runs this app has to approve it. After that you can sign in.</p>
      <button type="button" className="acct-btn outline" onClick={onBack}>Back to sign in</button>
    </AuthLayout>
  )
}

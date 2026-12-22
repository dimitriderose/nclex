import { Link } from 'react-router-dom'
import type { AccountDeletion } from '../types'

export function AccountDeletedPage({ deletion, onDone }: { deletion: AccountDeletion; onDone: () => void }) {
  const date = new Date(deletion.deletionScheduledAt).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  })

  return (
    <div className="login-page">
      <h1>NCLEX Trainer v5</h1>
      <p role="status">
        Your account is scheduled for deletion on <strong>{date}</strong>. Until then, you can cancel by signing in
        with your password.
        {deletion.emailAvailable && ' You can also use the link in the email we sent you.'}
      </p>
      <Link to="/login" onClick={onDone}>Go to login</Link>
    </div>
  )
}

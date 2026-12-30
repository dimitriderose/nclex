import { Link } from 'react-router-dom'
import type { AccountDeletion } from '../types'
import { AuthLayout } from '../components/AuthLayout'

export function AccountDeletedPage({ deletion, onDone }: { deletion: AccountDeletion; onDone: () => void }) {
  const date = new Date(deletion.deletionScheduledAt).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  })

  return (
    <AuthLayout>
      <p className="auth-text" role="status">
        Your account is scheduled for deletion on <strong>{date}</strong>. Until then, you can cancel by signing in
        with your password.
        {deletion.emailAvailable && ' You can also use the link in the email we sent you.'}
      </p>
      <Link className="acct-link" to="/login" onClick={onDone}>Go to login</Link>
    </AuthLayout>
  )
}

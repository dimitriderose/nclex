import { useEffect, useState } from 'react'
import { adminApi } from '../../services/admin-api'
import { errorMessage } from '../../services/form-helpers'
import { ConfirmDialog } from './ConfirmDialog'
import type { Passkey } from '../../types'

interface Props {
  userId: string
  email: string
  twoFactorSetUp?: boolean
  /** Said by the page, as this may be gone by the time a deletion fails. */
  onRevokeFailed: (message: string) => void
  onRevoked: () => void
}

export function UserPasskeys({ userId, email, twoFactorSetUp, onRevokeFailed, onRevoked }: Props) {
  const [passkeys, setPasskeys] = useState<Passkey[] | null>(null)
  const [error, setError] = useState('')
  const [revoking, setRevoking] = useState(false)
  const [asking, setAsking] = useState(false)

  useEffect(() => {
    adminApi.listPasskeys(userId)
      .then(setPasskeys)
      .catch((err) => setError(errorMessage(err, 'Could not load the passkeys.')))
  }, [userId])

  const handleRevoke = async () => {
    setRevoking(true)
    onRevokeFailed('')
    try {
      await adminApi.revokePasskeys(userId)
      setPasskeys([])
      onRevoked()
    } catch (err) {
      onRevokeFailed(`Could not delete the passkeys for ${email}. ${errorMessage(err, '')}`.trim())
    } finally {
      setRevoking(false)
    }
  }

  return (
    <div>
      {error && <p className="admin-error" role="alert">{error}</p>}
      {!passkeys && !error && <p>Loading passkeys...</p>}
      {passkeys?.length === 0 && <p>No passkeys.</p>}
      {passkeys && passkeys.length > 0 && (
        <>
          <ul className="admin-passkeys">
            {passkeys.map((passkey) => (
              <li key={passkey.id}>
                <strong>{passkey.label}</strong>: added {new Date(passkey.createdAt).toLocaleDateString()},{' '}
                {passkey.lastUsedAt ? `last used ${new Date(passkey.lastUsedAt).toLocaleDateString()}` : 'never used'}
              </li>
            ))}
          </ul>
          <button type="button" className="adm-btn red" onClick={() => setAsking(true)} disabled={revoking}>Delete all</button>
        </>
      )}
      {asking && (
        <ConfirmDialog title="Delete all passkeys?" confirmLabel="Delete all" onConfirm={handleRevoke} onClose={() => setAsking(false)}>
          Delete all passkeys for {email}? This also signs them out on every device.
          {twoFactorSetUp && ' If they have no authenticator app, only their password is needed until they set up two-factor sign-in again.'}
        </ConfirmDialog>
      )}
    </div>
  )
}

import { useEffect, useState } from 'react'
import { adminApi } from '../../services/admin-api'
import { errorMessage } from '../../services/form-helpers'
import type { Passkey } from '../../types'

export function UserPasskeys({ userId, email }: { userId: string; email: string }) {
  const [passkeys, setPasskeys] = useState<Passkey[] | null>(null)
  const [error, setError] = useState('')
  const [revoking, setRevoking] = useState(false)

  useEffect(() => {
    adminApi.listPasskeys(userId)
      .then(setPasskeys)
      .catch((err) => setError(errorMessage(err, 'Could not load the passkeys.')))
  }, [userId])

  const handleRevoke = async () => {
    if (!confirm(`Revoke all passkeys for ${email}? This also signs them out on every device.`)) return
    setRevoking(true)
    setError('')
    try {
      await adminApi.revokePasskeys(userId)
      setPasskeys([])
    } catch (err) {
      setError(errorMessage(err, 'Could not revoke the passkeys.'))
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
          <button className="btn-danger" onClick={handleRevoke} disabled={revoking}>Revoke all</button>
        </>
      )}
    </div>
  )
}

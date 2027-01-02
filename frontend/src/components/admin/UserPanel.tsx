import { useEffect, useId, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { SHORT_DATE } from '../../services/dates'
import { Icon } from './Icon'
import { UserPasskeys } from './UserPasskeys'
import { UserStatus } from './UserStatus'
import type { AdminUserDto } from '../../types/admin'

interface Props {
  user: AdminUserDto
  // The signed-in admin's own account: some actions would lock them out, or make no sense.
  own: boolean
  onClose: () => void
  onRole: () => void
  onDeactivate: () => void
  onReactivate: () => void
  onDelete: () => void
  onEdit: () => void
  onStats: () => void
  onTemporaryPassword: () => void
  onRevokeFailed: (message: string) => void
  /** Deleting the passkeys can also reset two-factor sign-in. */
  onRevoked: () => void
  onResetTwoFactor: () => void
}

/** One user, beside the list: who they are and everything an admin can do for them. */
export function UserPanel({
  user, own, onClose, onRole, onDeactivate, onReactivate, onDelete, onEdit, onStats, onTemporaryPassword,
  onRevokeFailed, onRevoked, onResetTwoFactor,
}: Props) {
  const [passkeys, setPasskeys] = useState(false)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const passkeysId = useId()
  const headingId = useId()

  useEffect(() => { headingRef.current?.focus() }, [])

  return (
    <aside
      className="adm-card user-panel"
      aria-labelledby={headingId}
      onKeyDown={(e) => {
        // A dialog opened from here closes itself on Escape.
        if (e.key === 'Escape' && !(e.target as Element).closest('dialog')) onClose()
      }}
    >
      <div className="user-panel-head">
        <div>
          <h2 id={headingId} ref={headingRef} tabIndex={-1}>{user.email}</h2>
          <UserStatus user={user} />
        </div>
        <button type="button" className="adm-close" aria-label="Close" onClick={onClose}>
          <Icon d="M6 6l12 12M18 6L6 18" />
        </button>
      </div>
      <dl>
        <div><dt>Role</dt><dd>{user.role === 'ADMIN' ? 'Admin' : 'Student'}</dd></div>
        <div><dt>Created</dt><dd>{new Date(user.createdAt).toLocaleDateString('en-US', SHORT_DATE)}</dd></div>
        {/* An older server does not say. */}
        {user.twoFactorSetUp !== undefined && (
          <div><dt>Two-factor sign-in</dt><dd>{user.twoFactorSetUp ? 'Set up' : 'Not set up'}</dd></div>
        )}
        <div>
          <dt>Readiness</dt>
          <dd>
            {user.readinessScore?.toFixed(1) ?? 'Not yet'}
            {user.readinessBand && ` (${user.readinessBand})`}
          </dd>
        </div>
      </dl>
      <div className="user-group" role="group" aria-label="See">
        <h3>See</h3>
        <div className="user-actions">
          <button type="button" className="adm-btn" onClick={onStats} data-stats={user.id}>View stats</button>
          {/* The server allows viewing neither an admin nor yourself. */}
          {!own && user.role !== 'ADMIN' && (
            <Link className="adm-btn" to={`/admin/view/${user.id}`}>View as student</Link>
          )}
        </div>
      </div>
      <div className="user-group" role="group" aria-label="Sign-in">
        <h3>Sign-in</h3>
        <div className="user-actions">
          {!own && <button type="button" className="adm-btn" onClick={onTemporaryPassword}>Temporary password</button>}
          <button
            type="button"
            className="adm-btn"
            aria-expanded={passkeys}
            aria-controls={passkeys ? passkeysId : undefined}
            onClick={() => setPasskeys(!passkeys)}
          >
            Passkeys
          </button>
          {!own && (
            <button type="button" className="adm-btn user-wide" onClick={onResetTwoFactor}>Reset two-factor sign-in</button>
          )}
        </div>
        {passkeys && <div id={passkeysId}><UserPasskeys userId={user.id} email={user.email} twoFactorSetUp={user.twoFactorSetUp} onRevokeFailed={onRevokeFailed} onRevoked={onRevoked} /></div>}
      </div>
      <div className="user-group" role="group" aria-label="Account">
        <h3>Account</h3>
        <div className="user-actions">
          <button type="button" className="adm-btn" onClick={onEdit}>Edit</button>
          {!own && <button type="button" className="adm-btn" onClick={onRole}>Role</button>}
        </div>
      </div>
      <div className="user-actions user-danger">
        {user.deactivated ? (
          <button type="button" className="adm-btn" onClick={onReactivate}>Reactivate</button>
        ) : (
          <button type="button" className="adm-btn red" onClick={onDeactivate}>Deactivate</button>
        )}
        <button type="button" className="adm-btn red" onClick={onDelete}>Delete</button>
      </div>
    </aside>
  )
}

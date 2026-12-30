import { useId, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { UserPasskeys } from './UserPasskeys'
import type { AdminUserDto } from '../../types/admin'

interface Props {
  user: AdminUserDto
  // The signed-in admin's own row: some actions would lock them out, or make no sense.
  own: boolean
  onRoleChange: (role: string) => void
  onDeactivate: () => void
  onReactivate: () => void
  onDelete: () => void
  onEdit: () => void
  onStats: () => void
  onTemporaryPassword: () => void
}

export function UserRow({
  user, own, onRoleChange, onDeactivate, onReactivate, onDelete, onEdit, onStats, onTemporaryPassword,
}: Props) {
  const [open, setOpen] = useState(false)
  const [passkeys, setPasskeys] = useState(false)
  const moreRef = useRef<HTMLButtonElement>(null)
  const moreId = useId()

  return (
    <>
      <tr className={user.deletionRequestedAt ? 'row-deleted' : ''}>
        <td data-label="Email" className="wrap-cell">
          {user.email}
          {user.deletionRequestedAt && (
            <> <small>({user.deactivated ? 'Deactivated' : 'Deletion requested'})</small></>
          )}
          {user.mustChangePassword && <> <small>(Temporary password)</small></>}
        </td>
        <td data-label="Role">
          <select
            aria-label={`Role for ${user.email}`}
            value={user.role}
            disabled={own}
            title={own ? "You can't change your own role" : undefined}
            onChange={(e) => onRoleChange(e.target.value)}
          >
            <option value="USER">USER</option>
            <option value="ADMIN">ADMIN</option>
          </select>
        </td>
        <td data-label="Questions">{user.questionsAnswered}</td>
        <td data-label="Readiness">
          {user.readinessScore?.toFixed(1) ?? 'Not yet'}
          {user.readinessBand && <> <small>({user.readinessBand})</small></>}
        </td>
        <td data-label="Last Active">{user.lastActiveAt ? new Date(user.lastActiveAt).toLocaleDateString() : 'Never'}</td>
        <td data-label="Created">{new Date(user.createdAt).toLocaleDateString()}</td>
        <td data-label="Actions">
          <div
            className="admin-actions"
            onKeyDown={(e) => {
              if (e.key !== 'Escape' || !open) return
              setOpen(false)
              moreRef.current?.focus()
            }}
          >
            <button type="button" className="btn-sm" onClick={onEdit}>Edit</button>
            <button type="button" className="btn-sm" onClick={onStats} data-stats={user.id}>View stats</button>
            <button
              ref={moreRef}
              type="button"
              className="btn-sm"
              aria-expanded={open}
              aria-controls={moreId}
              onClick={() => setOpen(!open)}
            >
              More
            </button>
            {open && (
              <div id={moreId} className="admin-more" role="group" aria-label={`More actions for ${user.email}`}>
                {/* The server allows viewing neither an admin nor yourself. */}
                {!own && user.role !== 'ADMIN' && (
                  <Link className="btn-sm" to={`/admin/view/${user.id}`}>View as student</Link>
                )}
                {!own && (
                  <button type="button" className="btn-sm" onClick={onTemporaryPassword}>Temporary password</button>
                )}
                <button type="button" className="btn-primary" aria-expanded={passkeys} onClick={() => setPasskeys(!passkeys)}>
                  Passkeys
                </button>
                {user.deactivated ? (
                  <button type="button" className="btn-success" onClick={onReactivate}>Reactivate</button>
                ) : (
                  <button type="button" className="btn-warn" onClick={onDeactivate}>Deactivate</button>
                )}
                <button type="button" className="btn-danger" onClick={onDelete}>Delete</button>
              </div>
            )}
          </div>
        </td>
      </tr>
      {passkeys && (
        <tr>
          <td colSpan={7} className="empty-cell">
            <UserPasskeys userId={user.id} email={user.email} />
          </td>
        </tr>
      )}
    </>
  )
}

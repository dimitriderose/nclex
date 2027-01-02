import type { AdminUserDto } from '../../types/admin'

export function UserStatus({ user }: { user: AdminUserDto }) {
  const closing = user.deactivated ? 'Deactivated' : user.deletionRequestedAt ? 'Deletion requested' : ''
  return (
    <span className="tags">
      {closing && <span className={user.deactivated ? 'tag grey' : 'tag red'}>{closing}</span>}
      {user.waitingForApproval && <span className="tag amber">Waiting for approval</span>}
      {user.mustChangePassword && <span className="tag amber">Temporary password</span>}
      {!closing && !user.mustChangePassword && !user.waitingForApproval && <span className="tag green">Active</span>}
    </span>
  )
}

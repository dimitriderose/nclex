import { useCallback, useEffect, useRef, useState } from 'react'
import { adminApi } from '../../services/admin-api'
import { localDayStart } from '../../services/dates'
import { logger } from '../../services/logger'
import { EditUserDialog } from './EditUserDialog'
import { TemporaryPasswordDialog } from './TemporaryPasswordDialog'
import { StudentStatsPanel } from './StudentStatsPanel'
import { UserRow } from './UserRow'
import type { AdminUserDto, UserFilters } from '../../types/admin'

export function UsersPanel({ userId }: { userId?: string }) {
  const [users, setUsers] = useState<AdminUserDto[]>([])
  const [search, setSearch] = useState('')
  const [filters, setFilters] = useState<UserFilters>({})
  const [page, setPage] = useState(0)
  const [totalPages, setTotalPages] = useState(0)
  const [loading, setLoading] = useState(false)
  const [actionError, setActionError] = useState('')
  const [editing, setEditing] = useState<AdminUserDto | null>(null)
  const [resetting, setResetting] = useState<AdminUserDto | null>(null)
  const [statsFor, setStatsFor] = useState<AdminUserDto | null>(null)
  // Where focus goes back to when the stats are closed.
  const returnTo = useRef('')
  const latestLoad = useRef(0)

  const loadUsers = useCallback(async () => {
    const load = ++latestLoad.current
    setLoading(true)
    try {
      // Days are sent as instants of the admin's time zone; `createdTo` is the first one left out.
      const data = await adminApi.listUsers(search || undefined, page, 25, {
        ...filters,
        createdFrom: localDayStart(filters.createdFrom ?? ''),
        createdTo: localDayStart(filters.createdTo ?? '', 1),
      })
      // The filter or page has changed since: a newer answer is on its way.
      if (load !== latestLoad.current) return
      setUsers(data.users)
      setTotalPages(data.totalPages)
    } catch (err) {
      if (load !== latestLoad.current) return
      logger.error('Failed to load users', { error: String(err) })
    }
    setLoading(false)
  }, [search, page, filters])

  useEffect(() => { loadUsers() }, [loadUsers])

  // The filter or page may change while an action runs, so reload what is shown then.
  const reload = useRef(loadUsers)
  reload.current = loadUsers

  useEffect(() => {
    if (statsFor || !returnTo.current) return
    document.querySelector<HTMLElement>(`[data-stats="${returnTo.current}"]`)?.focus()
    returnTo.current = ''
  }, [statsFor])

  // Reloads after a failure too, in case the row was out of date.
  const runAccessChange = async (change: () => Promise<unknown>) => {
    setActionError('')
    try {
      await change()
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Action failed')
    }
    reload.current()
  }

  const handleRoleChange = async (user: AdminUserDto, role: string) => {
    if (!confirm(`Change user role to ${role}?`)) return
    await runAccessChange(() => adminApi.updateUserRole(user.id, role))
  }

  const handleDeactivate = async ({ id, email }: AdminUserDto) => {
    if (!confirm(`Deactivate ${email}? This signs them out and stops them signing in until reactivated.`)) return
    await runAccessChange(() => adminApi.softDeleteUser(id))
  }

  const handleReactivate = async ({ id, email }: AdminUserDto) => {
    if (!confirm(`Reactivate ${email}? They can sign in again. A deletion they requested stays scheduled.`)) return
    await runAccessChange(() => adminApi.reactivateUser(id))
  }

  const handleHardDelete = async ({ id, email }: AdminUserDto) => {
    if (!confirm(`PERMANENTLY delete ${email} and all their data? This cannot be undone.`)) return
    await runAccessChange(() => adminApi.hardDeleteUser(id))
  }

  const filter = (name: keyof UserFilters, value: string) => {
    setFilters((current) => ({ ...current, [name]: value }))
    setPage(0)
  }

  if (statsFor) {
    return (
      <StudentStatsPanel
        userId={statsFor.id}
        email={statsFor.email}
        onClose={() => {
          returnTo.current = statsFor.id
          setStatsFor(null)
        }}
      />
    )
  }

  return (
    <div>
      <div className="admin-toolbar">
        <input
          type="text"
          aria-label="Search by email"
          placeholder="Search by email..."
          value={search}
          onChange={(e) => { setSearch(e.target.value); setPage(0) }}
          className="admin-search"
        />
        <select aria-label="Role" value={filters.role ?? ''} onChange={(e) => filter('role', e.target.value)}>
          <option value="">All roles</option>
          <option value="USER">Students</option>
          <option value="ADMIN">Admins</option>
        </select>
        <select aria-label="Readiness" value={filters.readiness ?? ''} onChange={(e) => filter('readiness', e.target.value)}>
          <option value="">Any readiness</option>
          {['Low', 'Borderline', 'High', 'Very High'].map((band) => <option key={band} value={band}>{band}</option>)}
          <option value="none">No score yet</option>
        </select>
        <label className="admin-filter">
          Created from
          <input type="date" value={filters.createdFrom ?? ''} onChange={(e) => filter('createdFrom', e.target.value)} />
        </label>
        <label className="admin-filter">
          Created to
          <input type="date" value={filters.createdTo ?? ''} onChange={(e) => filter('createdTo', e.target.value)} />
        </label>
        <span className="admin-count">{loading ? 'Loading...' : `Page ${page + 1} of ${totalPages || 1}`}</span>
      </div>
      {actionError && <p className="admin-error" role="alert">{actionError}</p>}
      <table className="admin-table">
        <thead>
          <tr>
            <th>Email</th>
            <th>Role</th>
            <th>Questions</th>
            <th>Readiness</th>
            <th>Last Active</th>
            <th>Created</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          {users.map((user) => (
            <UserRow
              key={user.id}
              user={user}
              own={user.id === userId}
              onRoleChange={(role) => handleRoleChange(user, role)}
              onDeactivate={() => handleDeactivate(user)}
              onReactivate={() => handleReactivate(user)}
              onDelete={() => handleHardDelete(user)}
              onEdit={() => setEditing(user)}
              onStats={() => setStatsFor(user)}
              onTemporaryPassword={() => setResetting(user)}
            />
          ))}
        </tbody>
      </table>
      <div className="admin-pagination">
        <button disabled={page === 0} onClick={() => setPage(p => p - 1)}>Previous</button>
        <button disabled={page >= totalPages - 1} onClick={() => setPage(p => p + 1)}>Next</button>
      </div>
      {editing && (
        <EditUserDialog user={editing} onSaved={() => reload.current()} onClose={() => setEditing(null)} />
      )}
      {resetting && (
        <TemporaryPasswordDialog
          userId={resetting.id}
          email={resetting.email}
          onIssued={() => reload.current()}
          onClose={() => setResetting(null)}
        />
      )}
    </div>
  )
}

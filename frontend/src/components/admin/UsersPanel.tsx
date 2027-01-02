import { useCallback, useEffect, useRef, useState } from 'react'
import { adminApi } from '../../services/admin-api'
import { SHORT_DATE, localDayStart } from '../../services/dates'
import { logger } from '../../services/logger'
import { EditUserDialog } from './EditUserDialog'
import { TemporaryPasswordDialog } from './TemporaryPasswordDialog'
import { StudentStatsPanel } from './StudentStatsPanel'
import { UserPanel } from './UserPanel'
import { UserStatus } from './UserStatus'
import { ConfirmDialog } from './ConfirmDialog'
import { FiltersMenu } from './FiltersMenu'
import { Icon } from './Icon'
import { SignUpLink, WaitingAccounts } from './SignUps'
import { TwoFactorRequirement } from './TwoFactorRequirement'
import { announceWaiting } from '../../services/waiting-accounts'
import type { AdminUserDto, SignUps, UserFilters } from '../../types/admin'

type Action = 'role' | 'deactivate' | 'reactivate' | 'delete' | 'resetTwoFactor'

const otherRole = (role: string) => (role === 'ADMIN' ? 'USER' : 'ADMIN')

// What each action asks first, what its button says, and what it does.
const ACTIONS: Record<Action, {
  title: string
  confirm: (user: AdminUserDto) => string
  ask: (user: AdminUserDto) => string
  run: (user: AdminUserDto) => Promise<unknown>
}> = {
  role: {
    title: "Change this user's role?",
    confirm: ({ role }) => (role === 'ADMIN' ? 'Make student' : 'Make admin'),
    ask: ({ email, role }) => `Change the role of ${email} to ${role === 'ADMIN' ? 'Student' : 'Admin'}?`,
    run: ({ id, role }) => adminApi.updateUserRole(id, otherRole(role)),
  },
  deactivate: {
    title: 'Deactivate this user?',
    confirm: () => 'Deactivate',
    ask: ({ email }) => `Deactivate ${email}? This signs them out and stops them signing in until reactivated.`,
    run: ({ id }) => adminApi.softDeleteUser(id),
  },
  reactivate: {
    title: 'Reactivate this user?',
    confirm: () => 'Reactivate',
    ask: ({ email }) => `Reactivate ${email}? They can sign in again. A deletion they requested stays scheduled.`,
    run: ({ id }) => adminApi.reactivateUser(id),
  },
  resetTwoFactor: {
    title: 'Reset two-factor sign-in?',
    confirm: () => 'Reset',
    ask: ({ email }) => `For ${email}, if they lost their phone and their recovery codes. They are signed out and their passkeys are deleted. Only their password is needed until they set it up again.`,
    run: ({ id }) => adminApi.resetTwoFactor(id),
  },
  delete: {
    title: 'Delete this user?',
    confirm: () => 'Delete',
    ask: ({ email }) => `Permanently delete ${email} and all their data? This cannot be undone.`,
    run: ({ id }) => adminApi.hardDeleteUser(id),
  },
}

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
  const [asking, setAsking] = useState<{ action: Action; user: AdminUserDto } | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [loaded, setLoaded] = useState(false)
  const searchRef = useRef<HTMLInputElement>(null)
  // Where focus goes back to when the stats are closed.
  const returnTo = useRef('')
  const latestLoad = useRef(0)
  const [signUps, setSignUps] = useState<SignUps | null>(null)
  const [signUpsFailed, setSignUpsFailed] = useState(false)

  const latestSignUps = useRef(0)

  const loadSignUps = useCallback(async () => {
    const load = ++latestSignUps.current
    try {
      const data = await adminApi.getSignUps()
      // Asked again since, as after an approval: this answer may predate it.
      if (load !== latestSignUps.current) return
      setSignUps(data)
      setSignUpsFailed(false)
      announceWaiting(data.waiting.length)
    } catch (err) {
      if (load !== latestSignUps.current) return
      logger.error('Failed to load sign-ups', { error: String(err) })
      setSignUpsFailed(true)
    }
  }, [])

  useEffect(() => { loadSignUps() }, [loadSignUps])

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
      setLoaded(true)
      // Someone who has left the list must not reopen on their own when they come back.
      setSelectedId((id) => (data.users.some((u: AdminUserDto) => u.id === id) ? id : null))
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
  const runAccessChange = async (action: Action, user: AdminUserDto) => {
    setActionError('')
    // The panel goes with the account, so focus needs somewhere else to be.
    if (action === 'delete') searchRef.current?.focus()
    try {
      await ACTIONS[action].run(user)
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Action failed')
    }
    reload.current()
    loadSignUps()
  }

  const closePanel = () => {
    document.querySelector<HTMLElement>(`[data-row="${selectedId}"]`)?.focus()
    setSelectedId(null)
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

  const selected = users.find((u) => u.id === selectedId)
  const filtersSet = Object.values(filters).filter(Boolean).length

  return (
    <div>
      {actionError && <p className="admin-error" role="alert">{actionError}</p>}
      {signUpsFailed && (
        <p className="admin-error" role="alert">
          Couldn't load sign-ups.{' '}
          <button type="button" className="adm-btn" onClick={loadSignUps}>Try again</button>
        </p>
      )}
      <div className="signups">
        {signUps && (
          <>
            <WaitingAccounts
              signUps={signUps}
              onChanged={(error) => {
                setActionError(error)
                reload.current()
                loadSignUps()
              }}
            />
            {signUps.approvalRequired && <SignUpLink />}
          </>
        )}
        <TwoFactorRequirement />
      </div>
      <div className={selected ? 'users-split open' : 'users-split'}>
        <div className="users-list">
          <div className="adm-toolbar end">
            <div className="adm-search">
              <Icon d="M11 4a7 7 0 1 0 .01 0M16 16l5 5" />
              <input
                ref={searchRef}
                type="search"
                aria-label="Search by email"
                placeholder="Search by email"
                value={search}
                onChange={(e) => { setSearch(e.target.value); setPage(0) }}
              />
            </div>
            <FiltersMenu set={filtersSet}>
              <label>
                Role
                <select aria-label="Role" value={filters.role ?? ''} onChange={(e) => filter('role', e.target.value)}>
                  <option value="">All roles</option>
                  <option value="USER">Students</option>
                  <option value="ADMIN">Admins</option>
                </select>
              </label>
              <label>
                Readiness
                <select aria-label="Readiness" value={filters.readiness ?? ''} onChange={(e) => filter('readiness', e.target.value)}>
                  <option value="">Any readiness</option>
                  {['Low', 'Borderline', 'High', 'Very High'].map((band) => <option key={band} value={band}>{band}</option>)}
                  <option value="none">No score yet</option>
                </select>
              </label>
              <label>
                Created from
                <input type="date" value={filters.createdFrom ?? ''} onChange={(e) => filter('createdFrom', e.target.value)} />
              </label>
              <label>
                Created to
                <input type="date" value={filters.createdTo ?? ''} onChange={(e) => filter('createdTo', e.target.value)} />
              </label>
            </FiltersMenu>
          </div>
          <div className="adm-card users-scroll">
            <table className="users-table">
              <thead>
                <tr>
                  <th scope="col">Email</th>
                  <th scope="col">Status</th>
                  <th scope="col" className="num">Questions answered</th>
                  <th scope="col">Last active</th>
                  <td />
                </tr>
              </thead>
              <tbody>
                {users.map((user) => (
                  // The email button is what a keyboard reaches; the rest of the row is for the mouse.
                  <tr
                    key={user.id}
                    className={user.id === selectedId ? 'selected' : undefined}
                    onClick={() => setSelectedId(user.id)}
                  >
                    <td>
                      <button type="button" className="row-open" data-row={user.id} aria-current={user.id === selectedId || undefined}>
                        {user.email}
                      </button>
                    </td>
                    <td><UserStatus user={user} /></td>
                    <td className="num">{user.questionsAnswered.toLocaleString('en-US')}</td>
                    <td>
                      {user.lastActiveAt ? new Date(user.lastActiveAt).toLocaleDateString('en-US', SHORT_DATE) : 'Never'}
                    </td>
                    <td className="chevron"><Icon d="M9 6l6 6-6 6" /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {loaded && users.length === 0 && <p className="adm-empty">No users found.</p>}
          </div>
          <div className="adm-pager">
            <span role="status">{loading ? 'Loading...' : `Page ${page + 1} of ${totalPages || 1}`}</span>
            <button type="button" className="adm-btn" disabled={page === 0} onClick={() => setPage(p => p - 1)}>Previous</button>
            <button type="button" className="adm-btn" disabled={page >= totalPages - 1} onClick={() => setPage(p => p + 1)}>Next</button>
          </div>
        </div>
        {selected && (
          <UserPanel
            key={selected.id}
            user={selected}
            own={selected.id === userId}
            onClose={closePanel}
            onRole={() => setAsking({ action: 'role', user: selected })}
            onDeactivate={() => setAsking({ action: 'deactivate', user: selected })}
            onReactivate={() => setAsking({ action: 'reactivate', user: selected })}
            onDelete={() => setAsking({ action: 'delete', user: selected })}
            onEdit={() => setEditing(selected)}
            onStats={() => setStatsFor(selected)}
            onTemporaryPassword={() => setResetting(selected)}
            onRevokeFailed={setActionError}
            onRevoked={() => reload.current()}
            onResetTwoFactor={() => setAsking({ action: 'resetTwoFactor', user: selected })}
          />
        )}
      </div>
      {asking && (
        <ConfirmDialog
          title={ACTIONS[asking.action].title}
          confirmLabel={ACTIONS[asking.action].confirm(asking.user)}
          onConfirm={() => runAccessChange(asking.action, asking.user)}
          onClose={() => setAsking(null)}
        >
          {ACTIONS[asking.action].ask(asking.user)}
        </ConfirmDialog>
      )}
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

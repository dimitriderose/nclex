import { Fragment, useState, useEffect, useCallback } from 'react'
import { adminApi } from '../services/admin-api'
import { logger } from '../services/logger'
import { errorMessage } from '../services/form-helpers'
import { AdminReports } from '../components/AdminReports'
import type {
  AdminUserDto, AuditLogEntry,
  ContentCacheStatusDto, KpiDto
} from '../types/admin'
import type { Passkey } from '../types'
import '../styles/AdminDashboard.css'

type Tab = 'users' | 'audit' | 'reports' | 'content' | 'kpis'

export function AdminDashboard() {
  const [activeTab, setActiveTab] = useState<Tab>('users')
  const [unreviewed, setUnreviewed] = useState(0)

  const loadUnreviewed = useCallback(async () => {
    try {
      const data = await adminApi.getReports('PENDING', 0)
      setUnreviewed(data.totalElements ?? 0)
    } catch (err) {
      logger.error('Failed to load unreviewed report count', { error: String(err) })
      setUnreviewed(0)
    }
  }, [])

  useEffect(() => { loadUnreviewed() }, [loadUnreviewed])

  const tabs: { key: Tab; label: string }[] = [
    { key: 'users', label: 'Users' },
    { key: 'audit', label: 'Audit Log' },
    { key: 'reports', label: 'Reports' },
    { key: 'content', label: 'Content' },
    { key: 'kpis', label: 'KPIs' },
  ]

  return (
    <div className="admin-dashboard">
      <h1>Admin Dashboard</h1>
      <div className="admin-tabs">
        {tabs.map((tab) => (
          <button
            key={tab.key}
            className={`admin-tab${activeTab === tab.key ? ' active' : ''}`}
            onClick={() => setActiveTab(tab.key)}
          >
            {tab.label}
            {tab.key === 'reports' && unreviewed > 0 && (
              <> <span className="admin-tab-badge">{unreviewed} unreviewed</span></>
            )}
          </button>
        ))}
      </div>
      <div className="admin-panel">
        {activeTab === 'users' && <UsersPanel />}
        {activeTab === 'audit' && <AuditLogPanel />}
        {activeTab === 'reports' && <AdminReports onUpdated={loadUnreviewed} />}
        {activeTab === 'content' && <ContentCachePanel />}
        {activeTab === 'kpis' && <KpiPanel />}
      </div>
    </div>
  )
}

// ── Users Panel ──────────────────────────────────────────────

function UsersPanel() {
  const [users, setUsers] = useState<AdminUserDto[]>([])
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(0)
  const [totalPages, setTotalPages] = useState(0)
  const [loading, setLoading] = useState(false)
  const [actionError, setActionError] = useState('')
  // Whose passkeys are open below their row.
  const [passkeysFor, setPasskeysFor] = useState<string | null>(null)

  const loadUsers = useCallback(async () => {
    setLoading(true)
    try {
      const data = await adminApi.listUsers(search || undefined, page)
      setUsers(data.users)
      setTotalPages(data.totalPages)
    } catch (err) {
      logger.error('Failed to load users', { error: String(err) })
    } finally {
      setLoading(false)
    }
  }, [search, page])

  useEffect(() => { loadUsers() }, [loadUsers])

  // Reloads after a failure too, in case the row was out of date.
  const runAccessChange = async (change: () => Promise<unknown>) => {
    setActionError('')
    try {
      await change()
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Action failed')
    }
    loadUsers()
  }

  const handleRoleChange = async (userId: string, newRole: string) => {
    if (!confirm(`Change user role to ${newRole}?`)) return
    await runAccessChange(() => adminApi.updateUserRole(userId, newRole))
  }

  const handleDeactivate = async (userId: string, email: string) => {
    if (!confirm(`Deactivate ${email}? This signs them out and stops them signing in until reactivated.`)) return
    await runAccessChange(() => adminApi.softDeleteUser(userId))
  }

  const handleReactivate = async (userId: string, email: string) => {
    if (!confirm(`Reactivate ${email}? They can sign in again. A deletion they requested stays scheduled.`)) return
    await runAccessChange(() => adminApi.reactivateUser(userId))
  }

  const handleHardDelete = async (userId: string, email: string) => {
    if (!confirm(`PERMANENTLY delete ${email} and all their data? This cannot be undone.`)) return
    await runAccessChange(() => adminApi.hardDeleteUser(userId))
  }

  return (
    <div>
      <div className="admin-toolbar">
        <input
          type="text"
          placeholder="Search by email..."
          value={search}
          onChange={(e) => { setSearch(e.target.value); setPage(0) }}
          className="admin-search"
        />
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
            <Fragment key={user.id}>
            <tr className={user.deletionRequestedAt ? 'row-deleted' : ''}>
              <td data-label="Email" className="wrap-cell">
                {user.email}
                {user.deletionRequestedAt && (
                  <> <small>({user.deactivated ? 'Deactivated' : 'Deletion requested'})</small></>
                )}
              </td>
              <td data-label="Role">
                <select
                  aria-label={`Role for ${user.email}`}
                  value={user.role}
                  onChange={(e) => handleRoleChange(user.id, e.target.value)}
                >
                  <option value="USER">USER</option>
                  <option value="ADMIN">ADMIN</option>
                </select>
              </td>
              <td data-label="Questions">{user.questionsAnswered}</td>
              <td data-label="Readiness">{user.readinessScore?.toFixed(1) ?? 'Not yet'}</td>
              <td data-label="Last Active">{user.lastActiveAt ? new Date(user.lastActiveAt).toLocaleDateString() : 'Never'}</td>
              <td data-label="Created">{new Date(user.createdAt).toLocaleDateString()}</td>
              <td data-label="Actions" className="admin-actions">
                {user.deactivated ? (
                  <button className="btn-success" onClick={() => handleReactivate(user.id, user.email)}>Reactivate</button>
                ) : (
                  <button className="btn-warn" onClick={() => handleDeactivate(user.id, user.email)}>Deactivate</button>
                )}
                <button className="btn-danger" onClick={() => handleHardDelete(user.id, user.email)}>Delete</button>
                <button
                  className="btn-primary"
                  aria-expanded={passkeysFor === user.id}
                  onClick={() => setPasskeysFor(passkeysFor === user.id ? null : user.id)}
                >
                  Passkeys
                </button>
              </td>
            </tr>
            {passkeysFor === user.id && (
              <tr>
                <td colSpan={7} className="empty-cell">
                  <UserPasskeys userId={user.id} email={user.email} />
                </td>
              </tr>
            )}
            </Fragment>
          ))}
        </tbody>
      </table>
      <div className="admin-pagination">
        <button disabled={page === 0} onClick={() => setPage(p => p - 1)}>Previous</button>
        <button disabled={page >= totalPages - 1} onClick={() => setPage(p => p + 1)}>Next</button>
      </div>
    </div>
  )
}

function UserPasskeys({ userId, email }: { userId: string; email: string }) {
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

// ── Audit Log Panel ──────────────────────────────────────────

function AuditLogPanel() {
  const [logs, setLogs] = useState<AuditLogEntry[]>([])
  const [eventType, setEventType] = useState('')
  const [page, setPage] = useState(0)
  const [totalPages, setTotalPages] = useState(0)
  const [loading, setLoading] = useState(false)

  const loadLogs = useCallback(async () => {
    setLoading(true)
    try {
      const data = await adminApi.getAuditLog({ eventType: eventType || undefined, page })
      setLogs(data.logs)
      setTotalPages(data.totalPages)
    } catch (err) {
      logger.error('Failed to load audit log', { error: String(err) })
    } finally {
      setLoading(false)
    }
  }, [eventType, page])

  useEffect(() => { loadLogs() }, [loadLogs])

  const handleExport = async () => {
    const blob = await adminApi.exportAuditLogCsv({ eventType: eventType || undefined })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'audit_log.csv'
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div>
      <div className="admin-toolbar">
        <select value={eventType} onChange={(e) => { setEventType(e.target.value); setPage(0) }}>
          <option value="">All Events</option>
          <option value="USER_LOGIN">Login</option>
          <option value="USER_REGISTERED">Register</option>
          <option value="USER_LOGOUT">Logout</option>
          <option value="CLAUDE_CHAT">Claude Chat</option>
          <option value="CLAUDE_CALL">Claude Call</option>
          <option value="ERROR">Error</option>
          <option value="ADMIN_ROLE_CHANGE">Role Change</option>
          <option value="ADMIN_SOFT_DELETE">Deactivate</option>
          <option value="ADMIN_REACTIVATE">Reactivate</option>
          <option value="ADMIN_HARD_DELETE">Hard Delete</option>
          <option value="ADMIN_PASSKEY_REVOKE">Passkey Revoke</option>
          <option value="ADMIN_REPORT_REVIEW">Report Review</option>
          <option value="ADMIN_QUESTION_PULLED">Question Pulled</option>
          <option value="ADMIN_QUESTION_RESTORED">Question Restored</option>
          <option value="ADMIN_QUESTION_CORRECTED">Question Corrected</option>
          <option value="ADMIN_CACHE_REFRESH">Cache Refresh</option>
          <option value="VALIDATION_ERROR">Validation Error</option>
          <option value="AUTH_FAILURE">Auth Failure</option>
          <option value="EXTERNAL_SERVICE_ERROR">External Service Error</option>
          <option value="CLIENT_ERROR">Client Error</option>
          <option value="RATE_LIMIT_HIT">Rate Limit Hit</option>
          <option value="NOT_FOUND_ERROR">Not Found Error</option>
        </select>
        <button className="btn-primary" onClick={handleExport}>Export CSV</button>
        <span className="admin-count">{loading ? 'Loading...' : `Page ${page + 1} of ${totalPages || 1}`}</span>
      </div>
      <table className="admin-table">
        <thead>
          <tr>
            <th>Time</th>
            <th>Event</th>
            <th>User ID</th>
            <th>Actor ID</th>
            <th>IP</th>
            <th>Details</th>
          </tr>
        </thead>
        <tbody>
          {logs.map((log) => (
            <tr key={log.id}>
              <td data-label="Time">{new Date(log.createdAt).toLocaleString()}</td>
              <td data-label="Event"><span className={`badge badge-${log.eventType.toLowerCase()}`}>{log.eventType}</span></td>
              <td data-label="User ID" className="uuid-cell">{log.userId?.substring(0, 8) || '-'}</td>
              <td data-label="Actor ID" className="uuid-cell">{log.actorId?.substring(0, 8) || '-'}</td>
              <td data-label="IP">{log.ipAddress || '-'}</td>
              <td data-label="Details" className="meta-cell">{JSON.stringify(log.metadata).substring(0, 80)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="admin-pagination">
        <button disabled={page === 0} onClick={() => setPage(p => p - 1)}>Previous</button>
        <button disabled={page >= totalPages - 1} onClick={() => setPage(p => p + 1)}>Next</button>
      </div>
    </div>
  )
}

// ── Content Cache Panel ──────────────────────────────────────

const REFRESH_POLL_MS = 10_000
const REFRESH_POLL_FOR_MS = 5 * 60_000

function ContentCachePanel() {
  const [cacheStatus, setCacheStatus] = useState<ContentCacheStatusDto[]>([])
  const [refreshing, setRefreshing] = useState(false)
  const [notice, setNotice] = useState('')
  const [refreshError, setRefreshError] = useState('')
  // Counts accepted refreshes, so that each one restarts the polling
  const [pollRun, setPollRun] = useState(0)

  const loadStatus = useCallback(async () => {
    try {
      const data = await adminApi.getContentCacheStatus()
      setCacheStatus(data)
    } catch (err) {
      logger.error('Failed to load cache status', { error: String(err) })
    }
  }, [])

  useEffect(() => { loadStatus() }, [loadStatus])

  // The refresh runs in the background on the server and takes a few minutes
  useEffect(() => {
    if (!pollRun) return
    const poll = setInterval(loadStatus, REFRESH_POLL_MS)
    const stop = setTimeout(() => clearInterval(poll), REFRESH_POLL_FOR_MS)
    return () => {
      clearInterval(poll)
      clearTimeout(stop)
    }
  }, [pollRun, loadStatus])

  const handleRefresh = async (source?: string) => {
    setRefreshing(true)
    setNotice('')
    setRefreshError('')
    try {
      const { status } = await adminApi.triggerCacheRefresh(source)
      setNotice(status === 'already_running'
        ? 'A refresh is already running.'
        : 'Refresh started. The table updates as it runs.')
      setPollRun((n) => n + 1)
    } catch (err) {
      logger.error('Failed to start cache refresh', { error: String(err) })
      setRefreshError('Could not start the refresh. Please try again.')
    } finally {
      setRefreshing(false)
    }
  }

  return (
    <div>
      <div className="admin-toolbar">
        <button
          className="btn-primary"
          onClick={() => handleRefresh()}
          disabled={refreshing}
        >
          {refreshing ? 'Refreshing...' : 'Refresh All Sources'}
        </button>
        {notice && <span role="status">{notice}</span>}
        {refreshError && <span role="alert">{refreshError}</span>}
      </div>
      <table className="admin-table">
        <thead>
          <tr>
            <th>Source</th>
            <th>Entries</th>
            <th>Expired</th>
            <th>Last Indexed</th>
            <th>Oldest</th>
            <th>Newest</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          {cacheStatus.map((cs) => (
            <tr key={cs.source}>
              <td data-label="Source" className="wrap-cell">{cs.source}</td>
              <td data-label="Entries">{cs.entryCount}</td>
              <td data-label="Expired" className={cs.expiredCount > 0 ? 'text-warn' : ''}>{cs.expiredCount}</td>
              <td data-label="Last Indexed">{cs.lastIndexedAt ? new Date(cs.lastIndexedAt).toLocaleString() : 'Never'}</td>
              <td data-label="Oldest">{cs.oldestEntry ? new Date(cs.oldestEntry).toLocaleDateString() : '-'}</td>
              <td data-label="Newest">{cs.newestEntry ? new Date(cs.newestEntry).toLocaleDateString() : '-'}</td>
              <td data-label="Actions">
                <button className="btn-sm" onClick={() => handleRefresh(cs.source)} disabled={refreshing}>
                  Refresh
                </button>
              </td>
            </tr>
          ))}
          {cacheStatus.length === 0 && (
            <tr><td colSpan={7} className="empty-cell">No cached content sources found</td></tr>
          )}
        </tbody>
      </table>
    </div>
  )
}

// ── KPI Panel ────────────────────────────────────────────────

function KpiPanel() {
  const [kpis, setKpis] = useState<KpiDto | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    adminApi.getKpis()
      .then(setKpis)
      .catch((err) => logger.error('Failed to load KPIs', { error: String(err) }))
      .finally(() => setLoading(false))
  }, [])

  if (loading) return <div className="loading">Loading KPIs...</div>
  if (!kpis) return <div className="admin-error">Failed to load KPIs</div>

  const cards = [
    { label: 'Total Users', value: kpis.totalUsers, icon: 'users' },
    { label: 'Active Today', value: kpis.activeUsersToday, icon: 'activity' },
    { label: 'Questions Today', value: kpis.questionsAnsweredToday, icon: 'check' },
    { label: 'Claude Calls Today', value: kpis.claudeApiCallsToday, icon: 'cpu' },
    { label: 'Errors Today', value: kpis.errorCountToday, icon: 'alert', warn: kpis.errorCountToday > 0 },
    { label: 'Rate Limits Today', value: kpis.rateLimitHitsToday, icon: 'shield', warn: kpis.rateLimitHitsToday > 0 },
    { label: 'Signups This Week', value: kpis.signupsThisWeek, icon: 'plus' },
    { label: 'Avg Readiness', value: kpis.avgReadinessScore > 0 ? kpis.avgReadinessScore.toFixed(1) : 'Not yet', icon: 'target' },
    { label: 'Client Errors Today', value: kpis.clientErrorsToday, icon: 'alert', warn: kpis.clientErrorsToday > 0 },
    { label: 'Auth Failures Today', value: kpis.authFailuresToday, icon: 'alert', warn: kpis.authFailuresToday > 0 },
    { label: 'External Svc Errors', value: kpis.externalServiceErrorsToday, icon: 'alert', warn: kpis.externalServiceErrorsToday > 0 },
  ]

  return (
    <div className="kpi-grid">
      {cards.map((card) => (
        <div key={card.label} className={`kpi-card${card.warn ? ' kpi-warn' : ''}`}>
          <div className="kpi-value">{card.value}</div>
          <div className="kpi-label">{card.label}</div>
        </div>
      ))}
    </div>
  )
}

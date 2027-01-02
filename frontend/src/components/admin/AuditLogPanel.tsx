import { useCallback, useEffect, useRef, useState } from 'react'
import { adminApi } from '../../services/admin-api'
import { localDayStart } from '../../services/dates'
import { logger } from '../../services/logger'
import type { AuditLogEntry } from '../../types/admin'

const EVENTS: [string, string][] = [
  ['USER_LOGIN', 'Login'],
  ['USER_REGISTERED', 'Register'],
  ['USER_LOGOUT', 'Logout'],
  ['AUTH_PASSWORD_CHANGED', 'Password Changed'],
  ['AUTH_PASSWORD_RESET_REQUESTED', 'Password Reset Requested'],
  ['AUTH_PASSWORD_RESET', 'Password Reset'],
  ['AUTH_EMAIL_CHANGED', 'Email Changed'],
  ['AUTH_PASSKEY_ADDED', 'Passkey Added'],
  ['AUTH_PASSKEY_REMOVED', 'Passkey Removed'],
  ['AUTH_TWO_FACTOR_SET_UP', 'Two-factor Set Up'],
  ['AUTH_TWO_FACTOR_TURNED_OFF', 'Two-factor Turned Off'],
  ['AUTH_AUTHENTICATOR_SET_UP', 'Authenticator Set Up'],
  ['AUTH_RECOVERY_CODES_CREATED', 'Recovery Codes Created'],
  ['AUTH_SECOND_STEP_FAILED', 'Second Step Failed'],
  ['AUTH_DELETION_REQUESTED', 'Deletion Requested'],
  ['AUTH_DELETION_CANCELLED', 'Deletion Cancelled'],
  ['AUTH_DATA_EXPORTED', 'Data Downloaded'],
  ['QUESTION_GENERATED', 'Question Generated'],
  ['QUESTION_REJECTED', 'Question Rejected'],
  ['NGN_CASE_GENERATED', 'Case Study Generated'],
  ['EXAM_STARTED', 'Exam Started'],
  ['EXAM_COMPLETED', 'Exam Completed'],
  ['HISTORY_APPENDED', 'Answer Saved'],
  ['STATS_UPDATED', 'Stats Updated'],
  ['STUDY_PREFERENCES_UPDATED', 'Study Preferences'],
  ['QUESTION_FLAGGED', 'Question Flagged'],
  ['FLAG_UPDATED', 'Flag Updated'],
  ['FLAG_REVIEW_UPDATED', 'Flag Reviewed'],
  ['FLAG_DELETED', 'Flag Removed'],
  ['FLASHCARD_CREATED', 'Flashcard Created'],
  ['BOOKMARKS_SYNCED', 'Bookmarks Synced'],
  ['HIGHLIGHTS_SYNCED', 'Highlights Synced'],
  ['READING_POSITION_SAVED', 'Reading Position'],
  ['CLAUDE_CHAT', 'Claude Chat'],
  ['CLAUDE_CALL', 'Claude Call'],
  ['ERROR', 'Error'],
  ['ADMIN_ROLE_CHANGE', 'Role Change'],
  ['ADMIN_USER_EDIT', 'User Edited'],
  ['ADMIN_PASSWORD_RESET', 'Temporary Password'],
  ['ADMIN_IMPERSONATE', 'Viewed as Student'],
  ['ADMIN_SOFT_DELETE', 'Deactivate'],
  ['ADMIN_REACTIVATE', 'Reactivate'],
  ['ADMIN_HARD_DELETE', 'Hard Delete'],
  ['ADMIN_PASSKEY_REVOKE', 'Passkey Revoke'],
  ['ADMIN_TWO_FACTOR_RESET', 'Two-factor Reset'],
  ['ADMIN_TWO_FACTOR_REQUIRED', 'Two-factor Required'],
  ['ADMIN_TWO_FACTOR_OPTIONAL', 'Two-factor Optional'],
  ['ADMIN_APPROVE_USER', 'Account Approved'],
  ['ADMIN_DECLINE_USER', 'Account Declined'],
  ['ADMIN_SIGNUP_LINK_CHANGE', 'New Sign-up Link'],
  ['ADMIN_REPORT_REVIEW', 'Report Review'],
  ['ADMIN_QUESTION_PULLED', 'Question Pulled'],
  ['ADMIN_QUESTION_RESTORED', 'Question Restored'],
  ['ADMIN_QUESTION_CORRECTED', 'Question Corrected'],
  ['ADMIN_CACHE_REFRESH', 'Cache Refresh'],
  ['CACHE_REFRESH_COMPLETE', 'Cache Refresh Finished'],
  ['DAILY_SNAPSHOT_COMPLETE', 'Daily Snapshot'],
  ['DELETION_JOB_SUCCESS', 'Account Deletion Done'],
  ['DELETION_JOB_FAILED', 'Account Deletion Failed'],
  ['VALIDATION_ERROR', 'Validation Error'],
  ['AUTH_FAILURE', 'Auth Failure'],
  ['EXTERNAL_SERVICE_ERROR', 'External Service Error'],
  ['CLIENT_ERROR', 'Client Error'],
  ['RATE_LIMIT_HIT', 'Rate Limit Hit'],
  ['NOT_FOUND_ERROR', 'Not Found Error'],
  ['CONFLICT_ERROR', 'Conflict Error'],
  ['GONE_ERROR', 'Gone Error'],
  ['AUDIT_LOG_EXPIRED', 'Old Log Entries Deleted'],
]

const NO_FILTERS = { eventType: '', email: '', from: '', to: '' }

// The last millisecond of the day, as this endpoint counts `to` as part of the range.
function localDayEnd(day: string): string | undefined {
  const next = localDayStart(day, 1)
  return next && new Date(Date.parse(next) - 1).toISOString()
}

function query({ eventType, email, from, to }: typeof NO_FILTERS) {
  return {
    eventType: eventType || undefined,
    email: email.trim() || undefined,
    // The chosen days are the admin's own, so they are sent as the instants that bound them.
    from: localDayStart(from),
    to: localDayEnd(to),
  }
}

// An id stands in where there is no email: the account is gone, or the server is older.
const who = (email: string | null | undefined, id: string | null) => email || id?.substring(0, 8) || '-'

export function AuditLogPanel() {
  const [logs, setLogs] = useState<AuditLogEntry[]>([])
  const [filters, setFilters] = useState(NO_FILTERS)
  const [page, setPage] = useState(0)
  const [totalPages, setTotalPages] = useState(0)
  const [loading, setLoading] = useState(false)
  const [exportError, setExportError] = useState('')
  const latestLoad = useRef(0)

  const loadLogs = useCallback(async () => {
    const load = ++latestLoad.current
    setLoading(true)
    try {
      const data = await adminApi.getAuditLog({ ...query(filters), page })
      if (load !== latestLoad.current) return
      setLogs(data.logs)
      setTotalPages(data.totalPages)
    } catch (err) {
      if (load !== latestLoad.current) return
      logger.error('Failed to load audit log', { error: String(err) })
    }
    setLoading(false)
  }, [filters, page])

  useEffect(() => { loadLogs() }, [loadLogs])

  const filter = (name: keyof typeof NO_FILTERS, value: string) => {
    setFilters((current) => ({ ...current, [name]: value }))
    setPage(0)
    setExportError('')
  }

  const handleExport = async () => {
    setExportError('')
    try {
      const url = URL.createObjectURL(await adminApi.exportAuditLogCsv(query(filters)))
      const a = document.createElement('a')
      a.href = url
      a.download = 'audit_log.csv'
      a.click()
      URL.revokeObjectURL(url)
    } catch (err) {
      logger.error('Failed to export the audit log', { error: String(err) })
      setExportError('Could not export the audit log. Please try again.')
    }
  }

  return (
    <div>
      <div className="admin-toolbar">
        <select aria-label="Event type" value={filters.eventType} onChange={(e) => filter('eventType', e.target.value)}>
          <option value="">All Events</option>
          {EVENTS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <input
          type="text"
          className="admin-search"
          aria-label="Filter by email"
          placeholder="Email of user or actor..."
          value={filters.email}
          onChange={(e) => filter('email', e.target.value)}
        />
        <label className="admin-filter">
          From
          <input type="date" value={filters.from} onChange={(e) => filter('from', e.target.value)} />
        </label>
        <label className="admin-filter">
          To
          <input type="date" value={filters.to} onChange={(e) => filter('to', e.target.value)} />
        </label>
        <button className="adm-btn filled" onClick={handleExport}>Export CSV</button>
        <span className="admin-count">{loading ? 'Loading...' : `Page ${page + 1} of ${totalPages || 1}`}</span>
      </div>
      {exportError && <p className="admin-error" role="alert">{exportError}</p>}
      <table className="admin-table">
        <thead>
          <tr>
            <th>Time</th>
            <th>Event</th>
            <th>User</th>
            <th>Actor</th>
            <th>IP</th>
            <th>Details</th>
          </tr>
        </thead>
        <tbody>
          {logs.map((log) => (
            <tr key={log.id}>
              <td data-label="Time">{new Date(log.createdAt).toLocaleString()}</td>
              <td data-label="Event"><span className={`badge badge-${log.eventType.toLowerCase()}`}>{log.eventType}</span></td>
              <td data-label="User" className="wrap-cell">{who(log.userEmail, log.userId)}</td>
              <td data-label="Actor" className="wrap-cell">{who(log.actorEmail, log.actorId)}</td>
              <td data-label="IP">{log.ipAddress || '-'}</td>
              <td data-label="Details" className="meta-cell">{JSON.stringify(log.metadata).substring(0, 80)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="admin-pagination">
        <button className="adm-btn" disabled={page === 0} onClick={() => setPage(p => p - 1)}>Previous</button>
        <button className="adm-btn" disabled={page >= totalPages - 1} onClick={() => setPage(p => p + 1)}>Next</button>
      </div>
    </div>
  )
}

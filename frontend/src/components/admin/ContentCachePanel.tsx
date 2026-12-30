import { useCallback, useEffect, useState } from 'react'
import { adminApi } from '../../services/admin-api'
import { logger } from '../../services/logger'
import type { ContentCacheStatusDto, KpiDto, TextbookUsage } from '../../types/admin'

const REFRESH_POLL_MS = 10_000
const REFRESH_POLL_FOR_MS = 5 * 60_000

export function ContentCachePanel() {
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
      <LastRefresh pollRun={pollRun} />
      <div className="admin-toolbar">
        <button
          className="adm-btn filled"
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
                <button className="adm-btn" onClick={() => handleRefresh(cs.source)} disabled={refreshing}>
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
      <TextbookUsageTable />
    </div>
  )
}

// The refresh job's own record. The table above says when each source was last indexed.
function LastRefresh({ pollRun }: { pollRun: number }) {
  const [last, setLast] = useState<KpiDto['lastCacheRefresh']>()

  useEffect(() => {
    adminApi.getKpis()
      .then((kpis: KpiDto) => setLast(kpis.lastCacheRefresh))
      .catch((err) => logger.error('Failed to load the last cache refresh', { error: String(err) }))
  }, [pollRun])

  // Left out while loading, and by a server that does not say.
  if (last === undefined) return null
  return (
    <p>
      {last
        ? `Last refresh: ${new Date(last.at).toLocaleString()}. ${last.refreshed} refreshed, ${last.failed} failed.`
        : 'No refresh recorded yet.'}
    </p>
  )
}

// The keys and titles of the library's books.
const BOOK_TITLES: Record<string, string> = {
  'openrn:pharmacology': 'Nursing Pharmacology 2e',
  'openrn:fundamentals': 'Nursing Fundamentals 2e',
  'openrn:skills': 'Nursing Skills 2e',
  'openrn:mentalhealth': 'Nursing: Mental Health & Community Concepts 2e',
  'openrn:management': 'Nursing Management & Professional Concepts 2e',
  'openrn:advancedskills': 'Nursing Advanced Skills',
}

function TextbookUsageTable() {
  const [rows, setRows] = useState<TextbookUsage[] | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    adminApi.getTextbookUsage()
      .then(setRows)
      .catch((err) => {
        logger.error('Failed to load textbook usage', { error: String(err) })
        setFailed(true)
      })
  }, [])

  return (
    <section aria-labelledby="textbook-usage-title">
      <h3 id="textbook-usage-title" className="admin-section-title">Textbook usage</h3>
      {failed && <p role="alert">Could not load textbook usage.</p>}
      {!rows && !failed && <p>Loading textbook usage...</p>}
      {rows?.length === 0 && <p>Nobody has opened a textbook yet.</p>}
      {rows && rows.length > 0 && (
        <table className="admin-table">
          <thead>
            <tr>
              <th>Textbook</th>
              <th>Readers</th>
              <th>Average page</th>
              <th>Average progress</th>
              <th>Last read</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.contentKey}>
                <td data-label="Textbook" className="wrap-cell">{BOOK_TITLES[row.contentKey] ?? row.contentKey}</td>
                <td data-label="Readers">{row.readers}</td>
                <td data-label="Avg page">{Math.round(row.averagePage)}</td>
                <td data-label="Progress">
                  {row.averagePercent === null ? '-' : `${Math.round(row.averagePercent)}%`}
                </td>
                <td data-label="Last read">{new Date(row.lastReadAt).toLocaleDateString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  )
}

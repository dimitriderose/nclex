import { useState, useEffect, useCallback, useRef } from 'react'
import { adminApi } from '../services/admin-api'
import { localDayStart } from '../services/dates'
import { logger } from '../services/logger'
import { ReportCard } from './ReportCard'
import { ConfirmDialog } from './admin/ConfirmDialog'
import { FiltersMenu } from './admin/FiltersMenu'
import { CorrectQuestionDialog } from './CorrectQuestionDialog'
import { REPORT_REASONS } from '../services/report-reasons'
import { NGN_TOPICS } from '../services/ngn-topics'
import { PRACTICE_TOPICS } from '../types/content'
import type { QuestionReportDto } from '../types/admin'

const NO_FILTERS = { reason: '', topic: '', from: '', to: '' }

export function AdminReports({ onUpdated }: { onUpdated: () => void }) {
  const [reports, setReports] = useState<QuestionReportDto[]>([])
  const [status, setStatus] = useState('PENDING')
  const [filters, setFilters] = useState(NO_FILTERS)
  const [page, setPage] = useState(0)
  const [totalPages, setTotalPages] = useState(0)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState('')
  const [correcting, setCorrecting] = useState<QuestionReportDto | null>(null)
  const [dismissing, setDismissing] = useState<QuestionReportDto | null>(null)
  const [pulling, setPulling] = useState<QuestionReportDto | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [loadError, setLoadError] = useState('')
  // State updates too late to stop a second click in the same tick.
  const inFlight = useRef(false)
  const latestLoad = useRef(0)

  const loadReports = useCallback(async () => {
    const load = ++latestLoad.current
    setLoadError('')
    try {
      // Days are sent as instants of the admin's time zone; `to` is the first one left out.
      const data = await adminApi.getReports(status, page, {
        ...filters,
        from: localDayStart(filters.from),
        to: localDayStart(filters.to, 1),
      })
      if (load !== latestLoad.current) return
      // An action can empty the last page.
      if (data.reports.length === 0 && page > 0) {
        setPage(Math.max(0, Math.min(page, data.totalPages) - 1))
        return
      }
      setReports(data.reports)
      setTotalPages(data.totalPages)
      setLoaded(true)
    } catch (err) {
      // An older choice failing says nothing about the one now shown.
      if (load !== latestLoad.current) return
      setLoadError('Could not load the reports.')
      logger.error('Failed to load reports', { error: String(err) })
    }
  }, [status, page, filters])

  useEffect(() => { loadReports() }, [loadReports])

  // The filter or page may change while an action runs, so reload what is shown then.
  const reload = useRef(loadReports)
  reload.current = loadReports

  // Returns why it failed, or ''. Reloads either way, in case the row was out of date.
  const run = async (change: () => Promise<unknown>) => {
    inFlight.current = true
    setBusy(true)
    setActionError('')
    let failure = ''
    try {
      await change()
    } catch (err) {
      failure = err instanceof Error ? err.message : 'Action failed'
    }
    onUpdated()
    await reload.current()
    inFlight.current = false
    setBusy(false)
    return failure
  }

  // The list shown belongs to the old choice, so it goes before the new one is asked for.
  const startOver = () => {
    setReports([])
    setTotalPages(0)
    setPage(0)
    setLoaded(false)
    setActionError('')
  }

  const filter = (name: keyof typeof NO_FILTERS, value: string) => {
    setFilters((current) => ({ ...current, [name]: value }))
    startOver()
  }

  const act = async (change: () => Promise<unknown>) => {
    if (inFlight.current) return
    setActionError(await run(change))
  }

  const update = (reportId: string, newStatus: string, notes?: string) =>
    act(() => adminApi.updateReport(reportId, newStatus, notes || undefined))

  const what = pulling?.target.kind === 'CASE' ? 'case study' : 'question'

  return (
    <div>
      <div className="adm-toolbar start">
        <label className="adm-field">
          Status
          <select
            aria-label="Report status"
            value={status}
            onChange={(e) => { setStatus(e.target.value); startOver() }}
          >
            <option value="PENDING">Pending</option>
            <option value="REVIEWED">Reviewed</option>
            <option value="DISMISSED">Dismissed</option>
            <option value="FIXED">Fixed</option>
          </select>
        </label>
        <FiltersMenu set={Object.values(filters).filter(Boolean).length}>
          <label>
            Reason
            <select aria-label="Reason" value={filters.reason} onChange={(e) => filter('reason', e.target.value)}>
              <option value="">All reasons</option>
              {REPORT_REASONS.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
          </label>
          {/* Free text, as a case study's topic can be anything the student typed. */}
          <label>
            Topic
            <input
              type="text"
              list="report-topics"
              placeholder="All topics"
              value={filters.topic}
              onChange={(e) => filter('topic', e.target.value)}
            />
          </label>
          <datalist id="report-topics">
            {[...PRACTICE_TOPICS, ...NGN_TOPICS].map((t) => <option key={t} value={t} />)}
          </datalist>
          <label>
            From
            <input type="date" value={filters.from} onChange={(e) => filter('from', e.target.value)} />
          </label>
          <label>
            To
            <input type="date" value={filters.to} onChange={(e) => filter('to', e.target.value)} />
          </label>
        </FiltersMenu>
      </div>
      {actionError && <p className="admin-error" role="alert">{actionError}</p>}
      {loadError && (
        <div className="adm-load-error">
          <p className="admin-error" role="alert">{loadError}</p>
          <button type="button" className="adm-btn" onClick={loadReports}>Retry</button>
        </div>
      )}
      {reports.map((r) => (
        <ReportCard
          key={r.id}
          report={r}
          busy={busy}
          onStatus={(newStatus) => update(r.id, newStatus)}
          onDismiss={() => setDismissing(r)}
          onCorrect={() => setCorrecting(r)}
          onPull={() => setPulling(r)}
          onRestore={() => act(() => adminApi.restoreReported(r.id))}
        />
      ))}
      {loaded && reports.length === 0 && <p className="adm-empty">No reports here.</p>}
      <div className="adm-pager">
        <span role="status">{!loaded && !loadError ? 'Loading...' : `Page ${page + 1} of ${totalPages || 1}`}</span>
        <button type="button" className="adm-btn" disabled={page === 0} onClick={() => setPage(p => p - 1)}>Previous</button>
        <button type="button" className="adm-btn" disabled={page >= totalPages - 1} onClick={() => setPage(p => p + 1)}>Next</button>
      </div>
      {dismissing && (
        <ConfirmDialog
          title="Dismiss this report?"
          confirmLabel="Dismiss"
          noteLabel="Dismissal reason (optional)"
          onConfirm={(note) => update(dismissing.id, 'DISMISSED', note)}
          onClose={() => setDismissing(null)}
        >
          It leaves the question as it is.
        </ConfirmDialog>
      )}
      {pulling && (
        <ConfirmDialog
          title={`Pull this ${what} from use?`}
          confirmLabel="Pull from use"
          onConfirm={() => act(() => adminApi.pullReported(pulling.id))}
          onClose={() => setPulling(null)}
        >
          Students will stop getting it. You can put it back later. Copies already saved for offline practice can
          last up to a day.
        </ConfirmDialog>
      )}
      {correcting?.target.question && (
        <CorrectQuestionDialog
          question={correcting.target.question}
          onSave={(correction) => run(() => adminApi.correctReported(correcting.id, correction))}
          onClose={() => setCorrecting(null)}
        />
      )}
    </div>
  )
}

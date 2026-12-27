import { useState, useEffect, useCallback, useRef } from 'react'
import { adminApi } from '../services/admin-api'
import { logger } from '../services/logger'
import { ReportedQuestion } from './ReportedQuestion'
import { CorrectQuestionDialog } from './CorrectQuestionDialog'
import type { QuestionReportDto } from '../types/admin'

export function AdminReports({ onUpdated }: { onUpdated: () => void }) {
  const [reports, setReports] = useState<QuestionReportDto[]>([])
  const [status, setStatus] = useState('PENDING')
  const [page, setPage] = useState(0)
  const [totalPages, setTotalPages] = useState(0)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState('')
  const [correcting, setCorrecting] = useState<QuestionReportDto | null>(null)
  // State updates too late to stop a second click in the same tick.
  const inFlight = useRef(false)
  const latestLoad = useRef(0)

  const loadReports = useCallback(async () => {
    const load = ++latestLoad.current
    try {
      const data = await adminApi.getReports(status, page)
      if (load !== latestLoad.current) return
      // An action can empty the last page.
      if (data.reports.length === 0 && page > 0) {
        setPage(Math.max(0, Math.min(page, data.totalPages) - 1))
        return
      }
      setReports(data.reports)
      setTotalPages(data.totalPages)
    } catch (err) {
      logger.error('Failed to load reports', { error: String(err) })
    }
  }, [status, page])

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

  const act = async (change: () => Promise<unknown>) => {
    if (inFlight.current) return
    setActionError(await run(change))
  }

  const handleUpdate = async (reportId: string, newStatus: string) => {
    let notes: string | null = null
    if (newStatus === 'DISMISSED') {
      notes = prompt('Dismissal reason (optional):')
      if (notes === null) return
    }
    await act(() => adminApi.updateReport(reportId, newStatus, notes || undefined))
  }

  const handlePull = async (report: QuestionReportDto) => {
    const what = report.target.kind === 'CASE' ? 'case study' : 'question'
    if (!confirm(`Pull this ${what} from use? Students will stop getting it. You can put it back later. Copies already saved for offline practice can last up to a day.`)) return
    await act(() => adminApi.pullReported(report.id))
  }

  return (
    <div>
      <div className="admin-toolbar">
        <select
          aria-label="Report status"
          value={status}
          onChange={(e) => { setStatus(e.target.value); setPage(0); setActionError('') }}
        >
          <option value="PENDING">Pending</option>
          <option value="REVIEWED">Reviewed</option>
          <option value="DISMISSED">Dismissed</option>
          <option value="FIXED">Fixed</option>
        </select>
      </div>
      {actionError && <p className="admin-error" role="alert">{actionError}</p>}
      <table className="admin-table">
        <thead>
          <tr>
            <th>Date</th>
            <th>Topic</th>
            <th>Reason</th>
            <th>User Notes</th>
            <th>Question</th>
            <th>Status</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          {reports.map((r) => {
            const { kind, inUse, pulled, question, changedSinceReport } = r.target
            const open = r.status === 'PENDING' || r.status === 'REVIEWED'
            return (
              <tr key={r.id} className={r.matchingReports >= 3 ? 'row-reports-high' : r.matchingReports === 2 ? 'row-reports-repeat' : ''}>
                <td data-label="Date">{new Date(r.createdAt).toLocaleDateString()}</td>
                <td data-label="Topic" className="wrap-cell">{r.questionTopic}</td>
                <td data-label="Reason">
                  {r.reportReason}
                  {r.matchingReports >= 2 && <> <span className="report-count">{r.matchingReports} reports</span></>}
                </td>
                <td data-label="User Notes" className="wrap-cell">{r.userNotes || '-'}</td>
                <td data-label="Question">
                  {changedSinceReport && question ? (
                    <>
                      <ReportedQuestion data={r.questionData} label="Version the student reported" />
                      <ReportedQuestion data={question} label="Current version" />
                    </>
                  ) : (
                    <ReportedQuestion data={r.questionData} />
                  )}
                </td>
                <td data-label="Status">
                  <span className={`badge badge-${r.status.toLowerCase()}`}>{r.status}</span>
                  {kind !== 'NONE' && (
                    <span className="report-target-state">{pulled ? 'Pulled' : inUse ? 'In use' : 'Not in use'}</span>
                  )}
                </td>
                <td data-label="Actions">
                  <div className="report-actions-cell">
                    {r.status === 'PENDING' && (
                      <button className="btn-primary" disabled={busy} onClick={() => handleUpdate(r.id, 'REVIEWED')}>Reviewed</button>
                    )}
                    {open && (
                      <button className="btn-warn" disabled={busy} onClick={() => handleUpdate(r.id, 'DISMISSED')}>Dismiss</button>
                    )}
                    {open && pulled && (
                      <button className="btn-success" disabled={busy} onClick={() => handleUpdate(r.id, 'FIXED')}>Fixed</button>
                    )}
                    {kind === 'BANK' && question && (
                      <button className="btn-success" disabled={busy} onClick={() => setCorrecting(r)}>Correct</button>
                    )}
                    {kind === 'NONE' ? (
                      <span className="report-target-note">Not shown to other students</span>
                    ) : pulled ? (
                      <button className="btn-sm" disabled={busy} onClick={() => act(() => adminApi.restoreReported(r.id))}>Put back in use</button>
                    ) : (
                      <button className="btn-danger" disabled={busy} onClick={() => handlePull(r)}>Pull from use</button>
                    )}
                  </div>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <div className="admin-pagination">
        <button disabled={page === 0} onClick={() => setPage(p => p - 1)}>Previous</button>
        <button disabled={page >= totalPages - 1} onClick={() => setPage(p => p + 1)}>Next</button>
      </div>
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

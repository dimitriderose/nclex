import { useId } from 'react'
import { ReportedQuestion } from './ReportedQuestion'
import { SHORT_DATE } from '../services/dates'
import type { QuestionReportDto } from '../types/admin'

interface Props {
  report: QuestionReportDto
  busy: boolean
  onStatus: (status: 'REVIEWED' | 'FIXED') => void
  onDismiss: () => void
  onCorrect: () => void
  onPull: () => void
  onRestore: () => void
}

/** One report: what the student said, the question as marked, and what can be done about it. */
export function ReportCard({ report: r, busy, onStatus, onDismiss, onCorrect, onPull, onRestore }: Props) {
  const { kind, inUse, pulled, question, changedSinceReport } = r.target
  const open = r.status === 'PENDING' || r.status === 'REVIEWED'
  const caseStudy = kind === 'CASE'
  const id = useId()

  return (
    <article className="adm-card report-card" aria-labelledby={id}>
      <div className="report-about">
        <div className="tags">
          {r.matchingReports >= 2 && <span className="tag blue">{r.matchingReports} reports</span>}
          {pulled && <span className="tag amber">Pulled from use</span>}
          {kind !== 'NONE' && !pulled && !inUse && <span className="tag grey">Not in use</span>}
        </div>
        <h2 id={id}>{r.reportReason}</h2>
        <p className="report-meta">{r.questionTopic}</p>
        <p className="report-meta">
          {r.reporter ?? '-'} · {new Date(r.createdAt).toLocaleDateString('en-US', SHORT_DATE)}
        </p>
        {r.userNotes && (
          <div className="report-note">
            <span>Student’s note</span>
            <p>“{r.userNotes}”</p>
          </div>
        )}
      </div>
      <div className="report-body">
        {changedSinceReport && question ? (
          <>
            <ReportedQuestion data={r.questionData} label="Version the student reported" caseStudy={caseStudy} />
            <ReportedQuestion data={question} label="Current version" caseStudy={caseStudy} />
          </>
        ) : (
          <ReportedQuestion data={r.questionData} caseStudy={caseStudy} />
        )}
      </div>
      <div className="report-card-actions">
        {kind === 'BANK' && question && (
          <button type="button" className="adm-btn" disabled={busy} onClick={onCorrect}>Correct</button>
        )}
        {kind === 'NONE' ? (
          <span className="report-meta">Not shown to other students</span>
        ) : pulled ? (
          <button type="button" className="adm-btn" disabled={busy} onClick={onRestore}>Put back in use</button>
        ) : (
          <button type="button" className="adm-btn red" disabled={busy} onClick={onPull}>Pull from use</button>
        )}
        {open && pulled && (
          <button type="button" className="adm-btn" disabled={busy} onClick={() => onStatus('FIXED')}>Mark fixed</button>
        )}
        {open && (
          <div className="report-quiet">
            <button type="button" className="adm-btn quiet" disabled={busy} onClick={onDismiss}>Dismiss</button>
            {r.status === 'PENDING' && (
              <button type="button" className="adm-btn quiet" disabled={busy} onClick={() => onStatus('REVIEWED')}>
                Mark report as read
              </button>
            )}
          </div>
        )}
      </div>
    </article>
  )
}

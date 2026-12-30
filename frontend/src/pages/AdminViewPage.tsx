import { useEffect, useRef, useState, type SyntheticEvent } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { adminApi } from '../services/admin-api'
import { emailPrefix, errorMessage, initialPracticeType } from '../services/form-helpers'
import { startViewing, stopViewing } from '../services/session'
import { syncQueue } from '../services/sync-queue'
import { PracticePage } from './PracticePage'
import { StudyPlanPage } from './StudyPlanPage'
import { ProgressPage } from './ProgressPage'
import type { ViewAsSession } from '../types/admin'
import '../styles/AdminDashboard.css'

const TABS = ['Practice', 'Study Plan', 'Progress'] as const
type Tab = (typeof TABS)[number]

// The previewed pages are only for looking at: nothing in them may act or navigate.
const block = (e: SyntheticEvent) => {
  e.preventDefault()
  e.stopPropagation()
}

export function AdminViewPage() {
  const { userId = '' } = useParams()
  // Keyed, so that another student is another visit.
  return <StudentView key={userId} userId={userId} />
}

function StudentView({ userId }: { userId: string }) {
  const navigate = useNavigate()
  const [session, setSession] = useState<ViewAsSession | null>(null)
  const [error, setError] = useState('')
  const [ended, setEnded] = useState(false)
  const [tab, setTab] = useState<Tab>('Practice')
  // One request per visit, even when React runs effects twice: the server allows few a day.
  const request = useRef<Promise<ViewAsSession>>()

  useEffect(() => {
    let current = true
    request.current ??= adminApi.viewAs(userId)
    request.current.then(
      (next) => {
        if (!current) return
        // Before the pages below are rendered, so that their first requests are the student's.
        startViewing(next.token, () => setEnded(true))
        setSession(next)
      },
      (err) => {
        if (current) setError(errorMessage(err, 'Could not open the student view.'))
      }
    )
    return () => {
      current = false
      stopViewing()
      // Sends what the admin had waiting, which was held back during the preview.
      syncQueue.flush().catch(() => {})
    }
  }, [userId])

  useEffect(() => {
    if (!session) return
    const timer = setTimeout(() => setEnded(true), Math.max(0, Date.parse(session.expiresAt) - Date.now()))
    return () => clearTimeout(timer)
  }, [session])

  const exit = <button type="button" className="adm-btn filled" onClick={() => navigate('/admin')}>Exit</button>

  if (error || ended) {
    return (
      <div className="view-as-message">
        <p role="alert">{error || 'This view has ended. Exit and open it again to keep looking.'}</p>
        {exit}
      </div>
    )
  }
  if (!session) return <div className="view-as-message" role="status">Opening the student view...</div>

  const { email, displayName, questionMode } = session.user
  return (
    <div className="view-as">
      <div className="view-as-banner" role="region" aria-label="Student view">
        <span>
          Viewing as <strong>{email}</strong>. Read-only. Ends at{' '}
          {new Date(session.expiresAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.
        </span>
        {exit}
      </div>
      <div className="view-as-tabs" role="group" aria-label="Student pages">
        {TABS.map((name) => (
          <button
            key={name}
            type="button"
            className={`admin-tab${tab === name ? ' active' : ''}`}
            aria-pressed={tab === name}
            onClick={() => setTab(name)}
          >
            {name}
          </button>
        ))}
      </div>
      <div
        className="view-as-preview"
        onClickCapture={block}
        onAuxClickCapture={block}
        onDoubleClickCapture={block}
        onSubmitCapture={block}
        onChangeCapture={block}
      >
        {tab === 'Practice' && (
          <PracticePage
            greetingName={displayName || emailPrefix(email)}
            initialType={initialPracticeType(questionMode, false)}
          />
        )}
        {tab === 'Study Plan' && <StudyPlanPage />}
        {tab === 'Progress' && <ProgressPage />}
      </div>
    </div>
  )
}

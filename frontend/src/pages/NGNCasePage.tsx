import { useState, useCallback, useEffect, useRef } from 'react'
import { NGNCaseStudyComponent } from '../components/NGNCaseStudy'
import type { CaseQuestionResult } from '../components/NGNCaseStudy'
import type { NGNCaseStudy } from '../types/content'
import { apiFetch } from '../services/session'
import { api } from '../services/api'
import { syncQueue } from '../services/sync-queue'
import { getStudyDataUser } from '../services/user-study-data'

const NGN_TOPICS = [
  'Heart Failure', 'Diabetic Ketoacidosis', 'Pneumonia', 'Stroke',
  'Sepsis', 'Postoperative Care', 'Maternal Health', 'Pediatric Assessment',
]

export function NGNCasePage() {
  const [caseStudy, setCaseStudy] = useState<NGNCaseStudy | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [selectedTopic, setSelectedTopic] = useState(NGN_TOPICS[0])
  const pickerRef = useRef<HTMLSelectElement>(null)
  const focusPickerRef = useRef(false)

  // The picker is only on the page once the finished case is gone.
  useEffect(() => {
    if (caseStudy || !focusPickerRef.current) return
    focusPickerRef.current = false
    pickerRef.current?.focus()
    window.scrollTo(0, 0)
  }, [caseStudy])

  const startAnother = useCallback(() => {
    focusPickerRef.current = true
    setSelectedTopic((topic) => NGN_TOPICS[(NGN_TOPICS.indexOf(topic) + 1) % NGN_TOPICS.length])
    setCaseStudy(null)
  }, [])

  const generateCase = useCallback(async () => {
    setLoading(true)
    setError('')
    setCaseStudy(null)

    try {
      const res = await apiFetch('/api/ngn/generate', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ topic: selectedTopic }),
      })
      if (!res.ok) throw new Error('Failed to generate case study')
      const data = await res.json()
      setCaseStudy(data as NGNCaseStudy)
    } catch {
      setError('Could not generate case study. Please try again.')
    } finally {
      setLoading(false)
    }
  }, [selectedTopic])

  const handleAnswer = useCallback(async (result: CaseQuestionResult) => {
    if (!caseStudy || !result.scored) return

    const submission = {
      caseId: caseStudy.id,
      questionId: result.questionId,
      topic: caseStudy.topic,
      ncjmmStep: result.ncjmmStep,
      score: result.score,
      maxScore: result.maxScore,
      answeredAt: new Date().toISOString(),
    }

    // Queued before sending, so that closing the tab during the retries does not lose it.
    const student = getStudyDataUser()
    let queued: string | undefined
    try {
      queued = syncQueue.enqueue('case_result', submission, student)
    } catch {
      // Storage is full: it can still be sent.
    }
    try {
      await api.saveCaseResult(submission)
      if (queued) syncQueue.remove(queued, student)
    } catch {
      // It stays queued for the next sync.
    }
  }, [caseStudy])

  return (
    <div className="ngn-page">
      {!caseStudy && (
        <div className="ngn-controls">
          <h2>NGN Case Studies</h2>
          <p>
            Practice Next Generation NCLEX clinical judgment scenarios. They count toward your progress
            and readiness, with partial credit. Repeating the same case doesn't count again.
          </p>
          <div className="ngn-topic-select">
            <select ref={pickerRef} value={selectedTopic} onChange={(e) => setSelectedTopic(e.target.value)}>
              {NGN_TOPICS.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
            <button onClick={generateCase} disabled={loading}>
              {loading ? 'Generating...' : 'Start Case Study'}
            </button>
          </div>
          {error && <div className="practice-error">{error}</div>}
        </div>
      )}

      {caseStudy && (
        <NGNCaseStudyComponent
          caseStudy={caseStudy}
          onAnswer={handleAnswer}
          onStartAnother={startAnother}
        />
      )}
    </div>
  )
}

import { useState, useCallback, useEffect, useRef } from 'react'
import type { FormEvent } from 'react'
import { NGNCaseStudyComponent } from '../components/NGNCaseStudy'
import type { CaseQuestionResult } from '../components/NGNCaseStudy'
import type { NGNCaseStudy } from '../types/content'
import { apiFetch } from '../services/session'
import { api } from '../services/api'
import { syncQueue } from '../services/sync-queue'
import { getStudyDataUser } from '../services/user-study-data'
import { offlineCases } from '../services/offline-cases'
import { NGN_TOPIC_GROUPS, NGN_TOPICS } from '../services/ngn-topics'

const GENERIC_ERROR = 'Could not generate case study. Please try again.'
// The statuses whose message is written for the student.
const EXPLAINED_STATUSES = [400, 429, 502]

export function NGNCasePage() {
  const [caseStudy, setCaseStudy] = useState<NGNCaseStudy | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [selectedTopic, setSelectedTopic] = useState(NGN_TOPICS[0])
  const [ownTopic, setOwnTopic] = useState('')
  const typedRef = useRef(false)
  const pickerRef = useRef<HTMLSelectElement>(null)
  const focusPickerRef = useRef(false)
  const [online, setOnline] = useState(navigator.onLine)
  // The last start couldn't reach the server.
  const [unreachable, setUnreachable] = useState(false)
  const [savedId, setSavedId] = useState('')
  const savedPickerRef = useRef<HTMLSelectElement>(null)
  // The case on screen came from the saved ones.
  const fromSavedRef = useRef(false)
  const savedCases = !caseStudy && (!online || unreachable) ? offlineCases.getCases() : []
  const savedCase = savedCases.find((c) => c.id === savedId) ?? savedCases[0]

  useEffect(() => {
    const update = () => {
      setOnline(navigator.onLine)
      if (navigator.onLine) setUnreachable(false)
    }
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    return () => {
      window.removeEventListener('online', update)
      window.removeEventListener('offline', update)
    }
  }, [])

  // The picker is only on the page once the finished case is gone.
  useEffect(() => {
    if (caseStudy || !focusPickerRef.current) return
    focusPickerRef.current = false
    // Either picker may be the only one on the page.
    const saved = savedPickerRef.current
    ;(fromSavedRef.current ? saved ?? pickerRef.current : pickerRef.current ?? saved)?.focus()
    window.scrollTo(0, 0)
  }, [caseStudy])

  const startAnother = useCallback(() => {
    focusPickerRef.current = true
    if (fromSavedRef.current) {
      const cases = offlineCases.getCases()
      const next = cases[(cases.findIndex((c) => c.id === caseStudy?.id) + 1) % cases.length]
      setSavedId(next?.id ?? '')
    } else if (!typedRef.current) {
      setSelectedTopic((topic) => NGN_TOPICS[(NGN_TOPICS.indexOf(topic) + 1) % NGN_TOPICS.length])
    }
    setCaseStudy(null)
  }, [caseStudy])

  const startSaved = () => {
    if (!savedCase) return
    fromSavedRef.current = true
    setError('')
    setCaseStudy(savedCase)
  }

  const generateCase = useCallback(async (topic: string, typed: boolean) => {
    setLoading(true)
    setError('')
    setUnreachable(false)
    setCaseStudy(null)

    // With cases saved, they are offered instead of an error.
    const cannotReach = () => {
      setUnreachable(true)
      if (offlineCases.getCases().length === 0) setError(GENERIC_ERROR)
    }

    try {
      const res = await apiFetch('/api/ngn/generate', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ topic }),
      })
      if (!res.ok) {
        // The answer of the service worker, and of apiFetch, when the server is out of reach.
        if (res.status === 503 && (await res.json().catch(() => null))?.error === 'offline') {
          cannotReach()
          return
        }
        const body = EXPLAINED_STATUSES.includes(res.status) ? await res.json().catch(() => null) : null
        setError(body?.message || GENERIC_ERROR)
        return
      }
      const data = await res.json()
      typedRef.current = typed
      fromSavedRef.current = false
      if (typed) setOwnTopic((current) => (current.trim() === topic ? '' : current))
      setCaseStudy(data as NGNCaseStudy)
    } catch (e) {
      // fetch rejects with a TypeError when there is no network.
      if (e instanceof TypeError) cannotReach()
      else setError(GENERIC_ERROR)
    } finally {
      setLoading(false)
    }
  }, [])

  const startOwnTopic = (e: FormEvent) => {
    e.preventDefault()
    const topic = ownTopic.trim()
    if (topic && !loading) generateCase(topic, true)
  }

  const handleAnswer = useCallback(async (result: CaseQuestionResult) => {
    if (!caseStudy || !result.scored) return

    const submission = {
      caseId: caseStudy.id,
      questionId: result.questionId,
      topic: caseStudy.topic,
      category: caseStudy.category,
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
            Practice Next Generation NCLEX clinical judgment scenarios. They count toward your progress,
            with partial credit. Repeating the same case doesn't count again.
          </p>
          {(!online || unreachable) && savedCase && (
            <>
              <p role="status">
                {online ? "Couldn't reach the server." : "You're offline."} These case studies are saved on this
                device.
              </p>
              <div className="ngn-topic-select">
                <label htmlFor="ngn-saved">Choose a saved case study</label>
                <select id="ngn-saved" ref={savedPickerRef} value={savedCase.id} onChange={(e) => setSavedId(e.target.value)}>
                  {savedCases.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
                </select>
                <button onClick={startSaved} disabled={loading}>
                  Start Saved Case
                </button>
              </div>
            </>
          )}
          {!online && !savedCase && (
            <p role="status">Case studies need an internet connection. None are saved on this device yet.</p>
          )}
          {online && (
            <>
            <div className="ngn-topic-select">
              <label htmlFor="ngn-topic">Choose a topic</label>
              <select id="ngn-topic" ref={pickerRef} value={selectedTopic} onChange={(e) => setSelectedTopic(e.target.value)}>
                {NGN_TOPIC_GROUPS.map((group) => (
                  <optgroup key={group.label} label={group.label}>
                    {group.topics.map((t) => <option key={t} value={t}>{t}</option>)}
                  </optgroup>
                ))}
              </select>
              <button onClick={() => generateCase(selectedTopic, false)} disabled={loading}>
                Start Case Study
              </button>
            </div>
            <div className="ngn-or">or</div>
            <form className="ngn-topic-select" onSubmit={startOwnTopic}>
              <label htmlFor="ngn-own-topic">Type your own topic</label>
              <input
                id="ngn-own-topic"
                type="text"
                value={ownTopic}
                onChange={(e) => setOwnTopic(e.target.value)}
                placeholder="e.g. Postpartum Hemorrhage"
                maxLength={100}
              />
              <button type="submit" disabled={loading || !ownTopic.trim()}>
                Start My Topic
              </button>
            </form>
            </>
          )}
          {loading && (
            <p className="ngn-loading" role="status">
              Writing your case study. This can take a minute or two.
            </p>
          )}
          {error && <div className="practice-error" role="alert">{error}</div>}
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

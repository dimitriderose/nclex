import { useState, useCallback, useEffect, useRef } from 'react'
import type { FormEvent } from 'react'
import { NGNCaseStudyComponent } from '../components/NGNCaseStudy'
import { PlaceHeader } from '../components/PlaceHeader'
import type { CaseQuestionResult } from '../components/NGNCaseStudy'
import type { NGNCaseStudy } from '../types/content'
import { useConnection } from '../hooks/useConnection'
import { onReconnect } from '../services/connection'
import { apiFetch } from '../services/session'
import { api } from '../services/api'
import { syncQueue } from '../services/sync-queue'
import { getStudyDataUser } from '../services/user-study-data'
import { offlineCases } from '../services/offline-cases'
import { NGN_TOPIC_GROUPS, NGN_TOPICS } from '../services/ngn-topics'

const GENERIC_ERROR = 'Could not generate case study. Please try again.'
// The statuses whose message is written for the student.
const EXPLAINED_STATUSES = [400, 429]
const CANT_WRITE = "New case studies can't be written right now."

export function NGNCasePage() {
  const [caseStudy, setCaseStudy] = useState<NGNCaseStudy | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  // The server answered that the case couldn't be written: only the AI is out.
  const [cantWrite, setCantWrite] = useState(false)
  const [selectedTopic, setSelectedTopic] = useState(NGN_TOPICS[0])
  const [ownTopic, setOwnTopic] = useState('')
  const typedRef = useRef(false)
  const pickerRef = useRef<HTMLSelectElement>(null)
  const caseRefs = useRef(new Map<string, HTMLButtonElement>())
  const returningRef = useRef(false)
  // The ready row to focus on the way back, if any.
  const nextIdRef = useRef<string>()
  const connection = useConnection()
  // With the server down the page stays as it is: only a failed start says so.
  const online = connection !== 'offline'
  // The last start couldn't reach the server. It is said until something else is started.
  const [unreachable, setUnreachable] = useState(false)
  // The built-in cases: the saved copy until a fresh list arrives. Null when there is neither.
  const [readyCases, setReadyCases] = useState<NGNCaseStudy[] | null>(() => {
    const saved = offlineCases.getCases()
    return saved.length > 0 ? saved : null
  })
  const [loadFailed, setLoadFailed] = useState(false)
  // The case on screen is a built-in one.
  const builtInRef = useRef(false)
  // Counts starts, so that the answer for a case that is no longer wanted is dropped.
  const startRef = useRef(0)

  // The offline download also saves the cases, possibly after this page read them.
  const readSaved = useCallback(() => {
    const saved = offlineCases.getCases()
    if (saved.length > 0) setReadyCases(saved)
  }, [])

  const loadReady = useCallback(async () => {
    setLoadFailed(false)
    const cases = await offlineCases.refresh()
    if (cases) setReadyCases(cases)
    else {
      setLoadFailed(true)
      readSaved()
    }
  }, [readSaved])

  useEffect(() => {
    if (navigator.onLine) loadReady()
    return onReconnect(() => { loadReady() })
  }, [loadReady])

  useEffect(() => {
    if (!online) readSaved()
  }, [online, readSaved])

  // The list and picker are only on the page once the finished case is gone.
  useEffect(() => {
    if (caseStudy || !returningRef.current) return
    returningRef.current = false
    const row = caseRefs.current.get(nextIdRef.current ?? '')
    // Offline there is no picker.
    const target = row ?? pickerRef.current ?? caseRefs.current.values().next().value
    if (!target) {
      window.scrollTo(0, 0)
      return
    }
    target.focus({ preventScroll: true })
    target.scrollIntoView?.({ block: 'center' })
  }, [caseStudy])

  const startAnother = useCallback(() => {
    returningRef.current = true
    nextIdRef.current = undefined
    if (builtInRef.current && readyCases?.length) {
      // A case pulled meanwhile is not found, which leads to the first.
      const index = readyCases.findIndex((c) => c.id === caseStudy?.id)
      nextIdRef.current = readyCases[(index + 1) % readyCases.length].id
    } else if (!builtInRef.current && !typedRef.current) {
      setSelectedTopic((topic) => NGN_TOPICS[(NGN_TOPICS.indexOf(topic) + 1) % NGN_TOPICS.length])
    }
    setCaseStudy(null)
  }, [caseStudy, readyCases])

  const startReady = (ready: NGNCaseStudy) => {
    startRef.current += 1
    builtInRef.current = true
    setLoading(false)
    setError('')
    setCantWrite(false)
    setUnreachable(false)
    setCaseStudy(ready)
    window.scrollTo(0, 0)
  }

  const generateCase = useCallback(async (topic: string, typed: boolean) => {
    const start = ++startRef.current
    const dropped = () => startRef.current !== start
    setLoading(true)
    setError('')
    setCantWrite(false)
    setUnreachable(false)

    try {
      const res = await apiFetch('/api/ngn/generate', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ topic }),
      })
      if (!res.ok) {
        const body = await res.json?.().catch(() => null)
        if (dropped()) return
        // 'offline' is the answer of the service worker, and of apiFetch, when the server is out of
        // reach. A gateway's page has nothing to read.
        if (body?.error === 'offline' || ([502, 503, 504].includes(res.status) && !body)) setUnreachable(true)
        else if (res.status === 502 && body.message) setCantWrite(true)
        else setError((EXPLAINED_STATUSES.includes(res.status) && body?.message) || GENERIC_ERROR)
        return
      }
      const data = await res.json()
      if (dropped()) return
      typedRef.current = typed
      builtInRef.current = false
      if (typed) setOwnTopic((current) => (current.trim() === topic ? '' : current))
      setCaseStudy(data as NGNCaseStudy)
      // The form it was asked from is below the ready cases.
      window.scrollTo(0, 0)
    } catch (e) {
      if (dropped()) return
      // fetch rejects with a TypeError when there is no network.
      if (e instanceof TypeError) setUnreachable(true)
      else setError(GENERIC_ERROR)
    } finally {
      if (!dropped()) setLoading(false)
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
      {!caseStudy && <PlaceHeader place="practice" />}
      {!caseStudy && (
        <div className="ngn-controls">
          <div>
            <p>
              Practice Next Generation NCLEX clinical judgment scenarios. They count toward your progress,
              with partial credit. Repeating the same case doesn't count again.
            </p>
          </div>

          <section className="ngn-ready" aria-labelledby="ngn-ready-title">
            <h3 id="ngn-ready-title">Ready now</h3>
            {!online && (
              <p role="status">
                {readyCases?.length
                  ? "You're offline. These case studies are saved on this device. New cases need a connection."
                  : 'Case studies need an internet connection. None are saved on this device yet.'}
              </p>
            )}
            {online && !readyCases && !loadFailed && <p role="status">Loading ready cases...</p>}
            {online && !readyCases && loadFailed && (
              <div className="ngn-load-failed">
                <p role="alert">Couldn't load the ready cases.</p>
                <button type="button" onClick={loadReady}>Try again</button>
              </div>
            )}
            {online && readyCases?.length === 0 && <p>No ready cases right now.</p>}
            {!!readyCases?.length && (
              <ul className="ngn-case-list">
                {readyCases.map((c) => (
                  <li key={c.id}>
                    <button
                      type="button"
                      ref={(el) => {
                        if (el) caseRefs.current.set(c.id, el)
                        else caseRefs.current.delete(c.id)
                      }}
                      onClick={() => startReady(c)}
                    >
                      <strong>{c.title}</strong>
                      <span>{c.topic}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {online && (
            <section className="ngn-new" aria-labelledby="ngn-new-title">
              <h3 id="ngn-new-title">Write a new case</h3>
              <p>Claude writes it for you. This takes a minute or two.</p>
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
              {loading && (
                <p className="ngn-loading" role="status">
                  Writing your case study. This can take a minute or two.
                  {!!readyCases?.length && ' Opening a ready case stops waiting for it.'}
                </p>
              )}
            </section>
          )}

          {/* Outside the section above, which is gone while offline. */}
          {unreachable && (
            <div className="practice-error" role="alert">
              {readyCases?.length
                ? "Couldn't reach the server, so your new case wasn't written. You can still open a ready case above."
                : GENERIC_ERROR}
            </div>
          )}
          {error && <div className="practice-error" role="alert">{error}</div>}
          {cantWrite && (
            <div className="practice-error" role="alert">
              {CANT_WRITE}
              {!!readyCases?.length && ' The ones listed here still work.'}
            </div>
          )}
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

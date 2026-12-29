import { useState, useCallback, useRef, useEffect } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { QuestionCard } from '../components/QuestionCard'
import type { AnswerResult } from '../components/QuestionCard'
import { questionService } from '../services/question-service'
import { offlineBank } from '../services/offline-bank'
import { syncQueue } from '../services/sync-queue'
import { getStudyDataUser, plannedProgress, watchForStudyDataClear } from '../services/user-study-data'
import { api } from '../services/api'
import type { GeneratedQuestion, QuestionType } from '../types/content'

const TOPICS = [
  'Pharmacological Therapies', 'Management of Care', 'Safety and Infection Control',
  'Physiological Adaptation', 'Reduction of Risk Potential', 'Basic Care and Comfort',
  'Health Promotion and Maintenance', 'Psychosocial Integrity',
]

const QUESTION_TYPES: { value: QuestionType; label: string }[] = [
  { value: 'mc', label: 'Multiple Choice' },
  { value: 'sata', label: 'Select All That Apply' },
  { value: 'dosage', label: 'Dosage Calculation' },
  { value: 'pharmacology', label: 'Pharmacology' },
]

// Prefetch queue tuning: fill to QUEUE_TARGET on (re)selection, top back up in the
// background once the queue drops to QUEUE_REPLENISH_THRESHOLD remaining (after serving
// the current question, so the user always has a couple buffered while we fetch more).
const QUEUE_TARGET = 5
const QUEUE_REPLENISH_THRESHOLD = 2

interface PracticePageProps {
  /** Set when practice was started from the study plan. */
  planned?: { topic: string; count: number }
}

export function PracticePage({ planned }: PracticePageProps) {
  const [question, setQuestion] = useState<GeneratedQuestion | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [selectedTopic, setSelectedTopic] = useState(planned && TOPICS.includes(planned.topic) ? planned.topic : TOPICS[0])
  const [selectedType, setSelectedType] = useState<QuestionType>('mc')
  const [questionsAnswered, setQuestionsAnswered] = useState(0)
  // location.key survives reload and browser Back, and is new for each click on the plan's link
  const location = useLocation()
  const [progress] = useState(() => plannedProgress(`${location.key}:${planned?.topic}:${planned?.count}`))
  const [plannedAnswered, setPlannedAnswered] = useState(progress.read)
  // A save can finish after the student has left the page, when state updates no longer run
  const plannedRef = useRef(plannedAnswered)

  // The prefetch queue lives in a ref (not state) — it's mutated by async fetches and
  // read synchronously when serving "Next Question", and queue contents alone shouldn't
  // trigger re-renders (only `question`/`loading`/`error` need to).
  const queueRef = useRef<GeneratedQuestion[]>([])
  const replenishingRef = useRef(false)
  // Guards against a stale async batch (from a topic/type the user has since changed away
  // from) landing in the queue after the fact.
  const queueKeyRef = useRef('')

  const queueKey = `${selectedTopic}::${selectedType}`

  const fillQueue = useCallback(async (topic: string, questionType: QuestionType, count: number) => {
    if (count <= 0) return
    try {
      const batch = await questionService.generateBatch({
        topics: [topic],
        questionTypes: [questionType],
        count,
        difficulty: 'medium',
      })
      // Stale response — the user switched topic/type while this was in flight.
      if (queueKeyRef.current !== `${topic}::${questionType}`) return
      // QuestionBankService can return fewer than requested (Claude generation failures
      // are swallowed server-side) — append whatever came back rather than assuming the
      // queue is always fully topped up; the "always have N" guarantee degrades gracefully
      // to "have whatever the bank could produce" instead of silently breaking.
      if (batch.length > 0) {
        queueRef.current = [...queueRef.current, ...batch]
      }
    } catch {
      // Swallow — the single-question generate()/offline-bank fallback in
      // generateQuestion() remains the error path when the queue runs dry.
    }
  }, [])

  const replenishIfLow = useCallback((topic: string, questionType: QuestionType) => {
    if (replenishingRef.current) return
    if (queueRef.current.length > QUEUE_REPLENISH_THRESHOLD) return

    const needed = QUEUE_TARGET - queueRef.current.length
    if (needed <= 0) return

    replenishingRef.current = true
    fillQueue(topic, questionType, needed).finally(() => {
      replenishingRef.current = false
    })
  }, [fillQueue])

  const generateQuestion = useCallback(async () => {
    setError('')

    // Serve instantly from the prefetch queue when possible — no spinner in the common case.
    const queued = queueRef.current.shift()
    if (queued) {
      setQuestion(queued)
      replenishIfLow(selectedTopic, selectedType)
      return
    }

    setLoading(true)
    setQuestion(null)

    try {
      const q = await questionService.generate({
        topic: selectedTopic,
        questionType: selectedType,
        difficulty: 'medium',
      })
      setQuestion(q)
    } catch {
      // Try offline bank
      const offlineQ = offlineBank.getRandomQuestion(selectedTopic)
      if (offlineQ) {
        setQuestion(offlineQ)
      } else {
        setError('Could not generate a question. Check your connection or try a different topic.')
      }
    } finally {
      setLoading(false)
    }
  }, [selectedTopic, selectedType, replenishIfLow])

  // On topic/type selection, (re)fill the queue from scratch for the new combination —
  // discard whatever was queued for the previous selection (it no longer matches) and
  // prefetch a fresh batch so the first "Next Question" for this combo is instant too.
  useEffect(() => {
    queueKeyRef.current = queueKey
    queueRef.current = []
    replenishingRef.current = true
    fillQueue(selectedTopic, selectedType, QUEUE_TARGET).finally(() => {
      replenishingRef.current = false
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queueKey])

  const handleAnswer = useCallback(async (result: AnswerResult) => {
    setQuestionsAnswered((prev) => prev + 1)

    const historyEntry = {
      topic: result.topic,
      correct: result.correct,
      timestamp: new Date().toISOString(),
      ncjmmStep: result.ncjmmStep,
      score: result.score,
      timeTaken: result.timeTaken,
    }

    const cleared = watchForStudyDataClear()
    const student = getStudyDataUser()

    // Records the attempt server-side (attempt history and auto-flagging of wrong answers).
    // Queued before sending, so that closing the tab does not lose it.
    const attempt = { questionId: result.questionId, correct: result.correct, attemptedAt: historyEntry.timestamp }
    let queued: string | undefined
    try {
      queued = syncQueue.enqueue('attempt_record', attempt, student)
    } catch {
      // Storage is full: it can still be sent.
    }
    const dequeue = () => {
      if (queued && !cleared()) syncQueue.remove(queued, student)
    }
    questionService.recordAttempt(attempt.questionId, attempt.correct, attempt.attemptedAt).then(dequeue, (e) => {
      // Refused for good, e.g. the question has no bank id. Otherwise it stays queued.
      const status = (e as { status?: number } | undefined)?.status
      if (status === 400 || status === 404) dequeue()
    })

    const queueHistory = () => {
      if (!cleared()) syncQueue.enqueue('history_append', historyEntry, student)
    }
    // Offline, the retries would only delay queueing it.
    if (!navigator.onLine) {
      queueHistory()
    } else {
      try {
        await api.appendHistory(historyEntry)
      } catch {
        queueHistory()
      }
    }
    // Counted once the answer is saved, so the plan already includes it when the student goes back.
    if (result.topic === planned?.topic) {
      plannedRef.current += 1
      setPlannedAnswered(plannedRef.current)
      progress.save(plannedRef.current)
    }
  }, [planned?.topic, progress])

  return (
    <div className="practice-page">
      {planned && planned.topic === selectedTopic && (
        <div className="practice-planned" role="status">
          <span>
            {plannedAnswered >= planned.count
              ? `Done: ${plannedAnswered} ${planned.topic} questions answered.`
              : `Study plan: ${plannedAnswered} of ${planned.count} ${planned.topic} questions`}
          </span>
          <Link to="/plan">{plannedAnswered >= planned.count ? 'See your updated plan' : 'Back to plan'}</Link>
        </div>
      )}

      <div className="practice-controls">
        <select value={selectedTopic} onChange={(e) => setSelectedTopic(e.target.value)}>
          {TOPICS.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
        <select value={selectedType} onChange={(e) => setSelectedType(e.target.value as QuestionType)}>
          {QUESTION_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
        </select>
        <button onClick={generateQuestion} disabled={loading}>
          {loading ? 'Generating...' : 'New Question'}
        </button>
        <span className="questions-count">{questionsAnswered} answered this session</span>
      </div>

      {error && <div className="practice-error">{error}</div>}

      {question && (
        <>
          <QuestionCard
            key={question.id}
            question={question}
            onAnswer={handleAnswer}
          />
          <div className="practice-next">
            <button onClick={generateQuestion} disabled={loading}>
              {loading ? 'Generating...' : 'Next Question'}
            </button>
          </div>
        </>
      )}

      {!question && !loading && !error && (
        <div className="practice-empty">
          <h2>Ready to Practice?</h2>
          <p>Select a topic and question type, then click "New Question" to start.</p>
        </div>
      )}
    </div>
  )
}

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

type PracticeType = QuestionType | 'mixed'

const TYPE_CHOICES: { value: PracticeType; label: string }[] = [...QUESTION_TYPES, { value: 'mixed', label: 'Mixed' }]

const randomTypeIndex = () => Math.floor(Math.random() * QUESTION_TYPES.length)

// The server deals the types out in the order given, so a mixed batch starts at a random one;
// otherwise small top-ups would rarely reach the last.
function batchTypes(selection: PracticeType): QuestionType[] {
  if (selection !== 'mixed') return [selection]
  const types = QUESTION_TYPES.map((t) => t.value)
  const start = randomTypeIndex()
  return [...types.slice(start), ...types.slice(0, start)]
}

// Prefetch queue tuning: fill to QUEUE_TARGET on (re)selection, top back up in the
// background once the queue drops to QUEUE_REPLENISH_THRESHOLD remaining (after serving
// the current question, so the user always has a couple buffered while we fetch more).
const QUEUE_TARGET = 5
const QUEUE_REPLENISH_THRESHOLD = 2

const MAX_EXCLUDE_IDS = 500
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

interface PracticePageProps {
  /** Set when practice was started from the study plan. */
  planned?: { topic: string; count: number }
  initialType?: PracticeType
  greetingName?: string
}

export function PracticePage({ planned, initialType = 'mc', greetingName }: PracticePageProps) {
  const [question, setQuestion] = useState<GeneratedQuestion | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [selectedTopic, setSelectedTopic] = useState(planned && TOPICS.includes(planned.topic) ? planned.topic : TOPICS[0])
  const [selectedType, setSelectedType] = useState<PracticeType>(initialType)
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
  // Ids shown this session, oldest first.
  const shownRef = useRef(new Set<string>())

  const queueKey = `${selectedTopic}::${selectedType}`

  const excludeIds = useCallback(() => {
    // Offline questions can have other ids, and one of those would fail the whole request.
    const ids = [...shownRef.current, ...queueRef.current.map((q) => q.id)].filter((id) => UUID.test(id))
    return ids.length > 0 ? ids.slice(-MAX_EXCLUDE_IDS) : undefined
  }, [])

  const show = useCallback((next: GeneratedQuestion) => {
    // Re-added so that the question just shown is always last.
    shownRef.current.delete(next.id)
    shownRef.current.add(next.id)
    queueRef.current = queueRef.current.filter((q) => q.id !== next.id)
    setQuestion(next)
  }, [])

  const fillQueue = useCallback(async (topic: string, selection: PracticeType, count: number) => {
    if (count <= 0) return
    try {
      const batch = await questionService.generateBatch({
        topics: [topic],
        questionTypes: batchTypes(selection),
        count,
        difficulty: 'medium',
        excludeIds: excludeIds(),
      })
      // Stale response — the user switched topic/type while this was in flight.
      if (queueKeyRef.current !== `${topic}::${selection}`) return
      // QuestionBankService can return fewer than requested (Claude generation failures
      // are swallowed server-side) — append whatever came back rather than assuming the
      // queue is always fully topped up; the "always have N" guarantee degrades gracefully
      // to "have whatever the bank could produce" instead of silently breaking.
      // Checked on arrival: a question may have been shown while this was in flight.
      const taken = new Set([...shownRef.current, ...queueRef.current.map((q) => q.id)])
      const fresh = batch.filter((q) => {
        if (taken.has(q.id)) return false
        taken.add(q.id)
        return true
      })
      if (fresh.length > 0) {
        queueRef.current = [...queueRef.current, ...fresh]
      }
    } catch {
      // Swallow — the single-question generate()/offline-bank fallback in
      // generateQuestion() remains the error path when the queue runs dry.
    }
  }, [excludeIds])

  const replenishIfLow = useCallback((topic: string, selection: PracticeType) => {
    if (replenishingRef.current) return
    if (queueRef.current.length > QUEUE_REPLENISH_THRESHOLD) return

    const needed = QUEUE_TARGET - queueRef.current.length
    if (needed <= 0) return

    replenishingRef.current = true
    fillQueue(topic, selection, needed).finally(() => {
      replenishingRef.current = false
    })
  }, [fillQueue])

  const generateQuestion = useCallback(async () => {
    setError('')

    // Serve instantly from the prefetch queue when possible — no spinner in the common case.
    const queued = queueRef.current.shift()
    if (queued) {
      show(queued)
      replenishIfLow(selectedTopic, selectedType)
      return
    }

    setLoading(true)
    setQuestion(null)

    try {
      const q = await questionService.generate({
        topic: selectedTopic,
        questionType: selectedType === 'mixed' ? QUESTION_TYPES[randomTypeIndex()].value : selectedType,
        difficulty: 'medium',
        excludeIds: excludeIds(),
      })
      show(q)
    } catch {
      // Try offline bank
      const offlineQ = offlineBank.getRandomQuestion(selectedTopic, [...shownRef.current])
      if (offlineQ) {
        show(offlineQ)
      } else {
        setError('Could not generate a question. Check your connection or try a different topic.')
      }
    } finally {
      setLoading(false)
    }
  }, [selectedTopic, selectedType, replenishIfLow, excludeIds, show])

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

      {greetingName && <h2 className="practice-greeting">Hi, {greetingName}</h2>}

      <div className="practice-controls">
        <select value={selectedTopic} onChange={(e) => setSelectedTopic(e.target.value)}>
          {TOPICS.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
        <select value={selectedType} onChange={(e) => setSelectedType(e.target.value as PracticeType)}>
          {TYPE_CHOICES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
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

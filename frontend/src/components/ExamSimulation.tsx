import { useState, useEffect, useRef, useCallback } from 'react'
import { examApi } from '../services/exam-api'
import type {
  ExamStartResponse,
  ExamQuestion,
  ExamResults,
  ExamHistoryItem,
  ExamStatus,
  CurrentExam,
  QuestionReviewEntry,
} from '../services/exam-api'
import { NCJMM_STEPS } from '../types/content'
import { AddFlashcardButton } from './AddFlashcardButton'
import { ReportQuestion } from './ReportQuestion'
import './ExamSimulation.css'

const MIN_QUESTIONS = 85
const MAX_QUESTIONS = 150

function ncjmmLabel(step: string): string {
  return NCJMM_STEPS.find((s) => s.key === step)?.label || step
}

const STATUS_LABELS: Record<ExamStatus, string> = {
  IN_PROGRESS: 'In progress',
  COMPLETED: 'Completed',
  TIMED_OUT: 'Timed out',
  ABANDONED: 'Abandoned',
}

const ENDED_MESSAGE = "That exam was ended when a new one was started, so it can't be resumed."

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback
}

function isConflict(err: unknown): boolean {
  return err instanceof Error && (err as Error & { status?: number }).status === 409
}

function formatDuration(seconds: number): string {
  const minutes = Math.ceil(seconds / 60)
  const hours = Math.floor(minutes / 60)
  return hours > 0 ? `${hours}h ${minutes % 60}m` : `${minutes}m`
}

type CurrentExamCheck =
  | { status: 'loading' }
  | { status: 'failed'; message: string }
  | { status: 'loaded'; exam: CurrentExam | null }

export function ExamSimulation() {
  const [phase, setPhase] = useState<'start' | 'exam' | 'results' | 'review' | 'history'>('start')
  const [sessionId, setSessionId] = useState<string | null>(null)
  const [currentQuestion, setCurrentQuestion] = useState<ExamQuestion | null>(null)
  const [selectedAnswer, setSelectedAnswer] = useState<string | null>(null)
  const [questionsAnswered, setQuestionsAnswered] = useState(0)
  const [, setCurrentDifficulty] = useState(0.5)
  const [timeLimitMinutes, setTimeLimitMinutes] = useState(300)
  const [elapsedSeconds, setElapsedSeconds] = useState(0)
  const [results, setResults] = useState<ExamResults | null>(null)
  const [history, setHistory] = useState<ExamHistoryItem[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [questionStartTime, setQuestionStartTime] = useState<number>(Date.now())
  const [current, setCurrent] = useState<CurrentExamCheck>({ status: 'loading' })
  const [checkCount, setCheckCount] = useState(0)
  const [confirmingNew, setConfirmingNew] = useState(false)
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const timeUpHandledRef = useRef(false)
  const newExamButtonRef = useRef<HTMLButtonElement>(null)
  const restoreFocusRef = useRef(false)
  const [confirmingEnd, setConfirmingEnd] = useState(false)
  const endExamButtonRef = useRef<HTMLButtonElement>(null)
  const restoreEndFocusRef = useRef(false)
  // The timer can end an exam while another request for it is still on its way.
  const attemptRef = useRef(0)
  const requestRef = useRef(0)

  /** Marks the start of a request, so that a late response can be told apart. */
  const beginRequest = useCallback(() => {
    const attempt = attemptRef.current
    const request = ++requestRef.current
    setLoading(true)
    return {
      isStale: () => attemptRef.current !== attempt,
      // Only the newest request may clear `loading`.
      done: () => {
        if (requestRef.current === request) setLoading(false)
      },
    }
  }, [])

  // Look for an exam to resume every time the start screen is shown.
  useEffect(() => {
    if (phase !== 'start') return
    let cancelled = false
    examApi.getCurrentExam().then(
      (exam) => {
        if (!cancelled) setCurrent({ status: 'loaded', exam })
      },
      (err: unknown) => {
        if (!cancelled) setCurrent({ status: 'failed', message: errorMessage(err, 'Request failed') })
      }
    )
    return () => {
      cancelled = true
    }
  }, [phase, checkCount])

  const recheckCurrentExam = useCallback(() => {
    setCurrent({ status: 'loading' })
    setConfirmingNew(false)
    setCheckCount((n) => n + 1)
  }, [])

  const goToStart = useCallback((message: string | null = null) => {
    setError(null)
    setNotice(message)
    setSelectedAnswer(null)
    recheckCurrentExam()
    setPhase('start')
  }, [recheckCurrentExam])

  useEffect(() => {
    if (!confirmingNew && restoreFocusRef.current) {
      restoreFocusRef.current = false
      newExamButtonRef.current?.focus()
    }
  }, [confirmingNew])

  useEffect(() => {
    if (!confirmingEnd && restoreEndFocusRef.current) {
      restoreEndFocusRef.current = false
      endExamButtonRef.current?.focus()
    }
  }, [confirmingEnd])

  const showResults = useCallback((data: ExamResults) => {
    // The exam is over, so anything still in flight for it no longer matters.
    attemptRef.current += 1
    setLoading(false)
    // Another tab replaced this exam, so it has no result to show.
    if (data.status === 'ABANDONED') {
      goToStart(ENDED_MESSAGE)
      return
    }
    setResults(data)
    setError(null)
    setNotice(null)
    setSelectedAnswer(null)
    setPhase('results')
  }, [goToStart])

  const enterExam = (exam: {
    sessionId: string
    question: ExamQuestion | null
    questionsAnswered: number
    difficulty: number
    timeLimitMinutes: number
    elapsedSeconds: number
  }) => {
    timeUpHandledRef.current = false
    restoreEndFocusRef.current = false
    setConfirmingEnd(false)
    setSessionId(exam.sessionId)
    setCurrentQuestion(exam.question)
    setQuestionsAnswered(exam.questionsAnswered)
    setCurrentDifficulty(exam.difficulty)
    setTimeLimitMinutes(exam.timeLimitMinutes)
    setElapsedSeconds(exam.elapsedSeconds)
    setSelectedAnswer(null)
    setQuestionStartTime(Date.now())
    setError(null)
    setNotice(null)
    setPhase('exam')
  }

  const finish = useCallback(async (id: string) => {
    const request = beginRequest()
    setError(null)
    try {
      const data = await examApi.finishExam(id)
      if (!request.isStale()) showResults(data)
    } catch (err: unknown) {
      if (!request.isStale()) setError(errorMessage(err, 'Failed to finish exam'))
    } finally {
      request.done()
    }
  }, [beginRequest, showResults])

  const handleFinish = useCallback(async () => {
    if (sessionId) await finish(sessionId)
  }, [sessionId, finish])

  /** Shows whatever the server says the exam is at now. */
  const loadExam = async (id: string, isStale: () => boolean) => {
    const state = await examApi.getExamState(id)
    if (isStale()) return state
    if (state.status !== 'IN_PROGRESS') {
      showResults(state)
    } else if (state.expired) {
      const data = await examApi.finishExam(id)
      if (!isStale()) showResults(data)
    } else {
      enterExam({
        sessionId: id,
        question: state.nextQuestion,
        questionsAnswered: state.totalQuestions,
        difficulty: state.currentDifficulty,
        timeLimitMinutes: state.timeLimitMinutes,
        elapsedSeconds: state.elapsedSeconds,
      })
    }
    return state
  }

  // Timer
  useEffect(() => {
    if (phase === 'exam' && sessionId) {
      timerRef.current = setInterval(() => {
        setElapsedSeconds((prev) => Math.min(prev + 1, timeLimitMinutes * 60))
      }, 1000)
    }
    return () => {
      if (timerRef.current) clearInterval(timerRef.current)
    }
  }, [phase, sessionId, timeLimitMinutes])

  useEffect(() => {
    if (phase !== 'exam' || elapsedSeconds < timeLimitMinutes * 60 || timeUpHandledRef.current) return
    timeUpHandledRef.current = true
    handleFinish()
  }, [phase, elapsedSeconds, timeLimitMinutes, handleFinish])

  const formatTime = (seconds: number): string => {
    const h = Math.floor(seconds / 3600)
    const m = Math.floor((seconds % 3600) / 60)
    const s = seconds % 60
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  }

  const getRemainingTime = (): number => {
    return Math.max(0, timeLimitMinutes * 60 - elapsedSeconds)
  }

  const handleStart = async () => {
    const request = beginRequest()
    setError(null)
    setNotice(null)
    try {
      const data: ExamStartResponse = await examApi.startExam()
      if (request.isStale()) return
      enterExam({
        sessionId: data.sessionId,
        question: data.currentQuestion,
        questionsAnswered: 0,
        difficulty: data.currentDifficulty,
        timeLimitMinutes: data.timeLimitMinutes,
        elapsedSeconds: data.elapsedSeconds,
      })
    } catch (err: unknown) {
      if (request.isStale()) return
      setError(errorMessage(err, 'Failed to start exam'))
      // The old exam may have been ended before the request failed.
      recheckCurrentExam()
    } finally {
      request.done()
    }
  }

  const handleResume = async (id: string, failure = 'Failed to resume exam') => {
    const request = beginRequest()
    setError(null)
    setNotice(null)
    try {
      await loadExam(id, request.isStale)
    } catch (err: unknown) {
      if (!request.isStale()) setError(errorMessage(err, failure))
    } finally {
      request.done()
    }
  }

  /** The server refused the answer because the exam is no longer on that question. */
  const reloadAfterConflict = async (id: string, isStale: () => boolean) => {
    const state = await loadExam(id, isStale)
    if (isStale() || state.status !== 'IN_PROGRESS' || state.expired) return
    const saved = state.totalQuestions > questionsAnswered
    setNotice(
      `${saved ? 'An answer to that question was already saved.' : 'Your answer was not saved.'} ` +
        `You're now on question ${state.totalQuestions + 1}.`
    )
  }

  const handleAnswer = async () => {
    if (!sessionId || !currentQuestion || !selectedAnswer) return
    const request = beginRequest()
    setError(null)
    setNotice(null)
    const timeSpent = Math.round((Date.now() - questionStartTime) / 1000)
    try {
      const data = await examApi.submitAnswer(
        sessionId,
        currentQuestion.questionId,
        selectedAnswer,
        timeSpent
      )
      if (request.isStale()) return
      if (data.examContinues === false) {
        showResults(data as unknown as ExamResults)
        return
      }
      setCurrentQuestion(data.nextQuestion ?? null)
      setQuestionsAnswered(data.questionsAnswered)
      setCurrentDifficulty(data.currentDifficulty)
      setElapsedSeconds(data.elapsedSeconds)
      setSelectedAnswer(null)
      setQuestionStartTime(Date.now())
    } catch (err: unknown) {
      if (request.isStale()) return
      if (!isConflict(err)) {
        setError(errorMessage(err, 'Failed to submit answer'))
        return
      }
      try {
        await reloadAfterConflict(sessionId, request.isStale)
      } catch (reloadError: unknown) {
        if (!request.isStale()) setError(errorMessage(reloadError, 'Failed to reload the exam'))
      }
    } finally {
      request.done()
    }
  }

  const handleViewHistory = async () => {
    const request = beginRequest()
    setError(null)
    try {
      const data = await examApi.getExamHistory()
      if (request.isStale()) return
      setHistory(data)
      setNotice(null)
      setPhase('history')
    } catch (err: unknown) {
      if (!request.isStale()) setError(errorMessage(err, 'Failed to load history'))
    } finally {
      request.done()
    }
  }

  // ── Start Screen ──────────────────────────────────────────────

  if (phase === 'start') {
    const exam = current.status === 'loaded' ? current.exam : null
    const historyButton = (
      <button className="btn-secondary" onClick={handleViewHistory}>
        View History
      </button>
    )

    let actions
    if (current.status === 'failed') {
      actions = (
        <>
          <p className="exam-error" role="alert">
            Couldn't check for an exam in progress: {current.message}
          </p>
          <div className="exam-actions">
            <button className="btn-primary" onClick={recheckCurrentExam}>
              Try again
            </button>
            {historyButton}
          </div>
        </>
      )
    } else if (!exam) {
      const checking = current.status === 'loading'
      actions = (
        <>
          {checking && <p className="exam-notice" role="status">Checking for an exam in progress…</p>}
          <div className="exam-actions">
            <button className="btn-primary" onClick={handleStart} disabled={loading || checking}>
              {loading ? 'Starting...' : 'Begin Exam'}
            </button>
            {historyButton}
          </div>
        </>
      )
    } else if (exam.expired) {
      actions = (
        <>
          <div className="exam-resume">
            <h3>Time ran out on your last exam</h3>
            <p>You answered {exam.questionsAnswered} questions.</p>
          </div>
          <div className="exam-actions">
            <button className="btn-primary" onClick={() => finish(exam.sessionId)} disabled={loading}>
              See Results
            </button>
            <button className="btn-secondary" onClick={handleStart} disabled={loading}>
              Start a New Exam
            </button>
            {historyButton}
          </div>
        </>
      )
    } else {
      actions = (
        <>
          <div className="exam-resume">
            <h3>You have an exam in progress</h3>
            <p>
              Questions answered: {exam.questionsAnswered}. Time left:{' '}
              {formatDuration(Math.max(0, exam.timeLimitMinutes * 60 - exam.elapsedSeconds))}.
              The clock keeps running while you're away.
            </p>
          </div>
          {confirmingNew ? (
            <div className="exam-confirm" role="group" aria-labelledby="exam-confirm-text">
              <p id="exam-confirm-text">
                Starting a new exam ends the current one. It can't be resumed.
              </p>
              <div className="exam-actions">
                <button
                  className="btn-secondary"
                  autoFocus
                  onClick={() => {
                    restoreFocusRef.current = true
                    setConfirmingNew(false)
                  }}
                  disabled={loading}
                >
                  Keep Current Exam
                </button>
                <button className="btn-danger" onClick={handleStart} disabled={loading}>
                  {loading ? 'Starting...' : 'End It and Start New'}
                </button>
              </div>
            </div>
          ) : (
            <div className="exam-actions">
              <button className="btn-primary" onClick={() => handleResume(exam.sessionId)} disabled={loading}>
                Resume Exam
              </button>
              <button
                className="btn-secondary"
                ref={newExamButtonRef}
                onClick={() => setConfirmingNew(true)}
                disabled={loading}
              >
                Start a New Exam
              </button>
              {historyButton}
            </div>
          )}
        </>
      )
    }

    return (
      <div className="exam-container">
        <div className="exam-start-card">
          <h2>NCLEX-RN Exam Simulation</h2>
          <div className="exam-info">
            <div className="info-item">
              <span className="info-label">Questions</span>
              <span className="info-value">{MIN_QUESTIONS}–{MAX_QUESTIONS} (CAT)</span>
            </div>
            <div className="info-item">
              <span className="info-label">Time Limit</span>
              <span className="info-value">5 hours</span>
            </div>
            <div className="info-item">
              <span className="info-label">Algorithm</span>
              <span className="info-value">Adaptive</span>
            </div>
          </div>
          <p className="exam-description">
            This simulation mirrors the real NCLEX-RN exam. Questions adapt to your ability level.
            The exam ends when the algorithm can predict pass/fail with 95% confidence, or at {MAX_QUESTIONS} questions.
          </p>
          {notice && <p className="exam-notice" role="alert">{notice}</p>}
          {error && <p className="exam-error" role="alert">{error}</p>}
          {actions}
        </div>
      </div>
    )
  }

  // ── Exam Screen ───────────────────────────────────────────────

  if (phase === 'exam') {
    const remaining = getRemainingTime()
    const progress = questionsAnswered / MAX_QUESTIONS * 100
    const isLowTime = remaining < 30 * 60 // less than 30 min

    return (
      <div className="exam-container">
        {/* Header Bar */}
        <div className="exam-header">
          <div className="exam-timer-section">
            <span className={`exam-timer ${isLowTime ? 'timer-warning' : ''}`}>
              {formatTime(remaining)}
            </span>
            <span className="timer-label">remaining</span>
          </div>
          <div className="exam-question-count">
            Question {questionsAnswered + 1} of {MIN_QUESTIONS}–{MAX_QUESTIONS}
          </div>
          {currentQuestion && (
            <div className="exam-difficulty-badge">
              {currentQuestion.difficultyLabel}
            </div>
          )}
        </div>

        {/* Progress Bar */}
        <div className="exam-progress">
          <div className="exam-progress-bar" style={{ width: `${Math.min(100, progress)}%` }} />
          <div className="progress-markers">
            <span className="marker" style={{ left: `${MIN_QUESTIONS / MAX_QUESTIONS * 100}%` }}>
              {MIN_QUESTIONS}
            </span>
            <span className="marker" style={{ left: '100%' }}>{MAX_QUESTIONS}</span>
          </div>
        </div>

        {notice && <p className="exam-notice" role="status">{notice}</p>}

        {/* Question */}
        {currentQuestion ? (
          <div className="exam-question-card">
            <div className="question-topic">{currentQuestion.topic}</div>
            <p className="question-stem">{currentQuestion.stem}</p>
            <div className="question-options">
              {currentQuestion.options.map((option) => (
                <button
                  key={option.id}
                  className={`option-btn ${selectedAnswer === option.id ? 'selected' : ''}`}
                  onClick={() => setSelectedAnswer(option.id)}
                >
                  <span className="option-letter">{option.id}</span>
                  <span className="option-text">{option.text}</span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="exam-question-card exam-unloaded">
            <p className="exam-notice" role="status">
              The next question couldn't be loaded. Your answers so far are saved.
            </p>
            <button
              className="btn-primary"
              onClick={() => sessionId && handleResume(sessionId)}
              disabled={loading || confirmingEnd}
            >
              {loading && !confirmingEnd ? 'Loading...' : 'Try again'}
            </button>
          </div>
        )}

        {error && <p className="exam-error" role="alert">{error}</p>}

        {/* Actions */}
        {confirmingEnd ? (
          <div className="exam-confirm exam-end-confirm" role="group" aria-labelledby="exam-end-text">
            <p id="exam-end-text">
              If you end the exam now, it can't be resumed.
              {questionsAnswered < MIN_QUESTIONS &&
                ` You've answered fewer than ${MIN_QUESTIONS} questions, so there will be no pass prediction.`}
            </p>
            <div className="exam-actions">
              <button
                className="btn-secondary"
                autoFocus
                onClick={() => {
                  restoreEndFocusRef.current = true
                  setConfirmingEnd(false)
                }}
                disabled={loading}
              >
                Keep Going
              </button>
              <button className="btn-danger" onClick={handleFinish} disabled={loading}>
                {loading ? 'Ending...' : 'End Exam'}
              </button>
            </div>
          </div>
        ) : (
          <div className="exam-footer">
            {currentQuestion && (
              <button
                className="btn-primary"
                onClick={handleAnswer}
                disabled={!selectedAnswer || loading}
              >
                {loading ? 'Submitting...' : 'Next'}
              </button>
            )}
            <button
              className="btn-danger"
              ref={endExamButtonRef}
              onClick={() => setConfirmingEnd(true)}
              disabled={loading}
            >
              End Exam
            </button>
          </div>
        )}
      </div>
    )
  }

  // ── Results Screen ────────────────────────────────────────────

  if (phase === 'results' && results) {
    const passed = results.passPrediction
    const answered = results.totalQuestions
    return (
      <div className="exam-container">
        <div className="exam-results-card">
          {passed === null ? (
            <div className="result-banner none">
              <h2>No prediction</h2>
              <p>
                You answered {answered} {answered === 1 ? 'question' : 'questions'}. A prediction needs
                at least {MIN_QUESTIONS}. On the real exam, stopping or running out of time before{' '}
                {MIN_QUESTIONS} counts as a fail.
              </p>
            </div>
          ) : (
            <div className={`result-banner ${passed ? 'pass' : 'fail'}`}>
              <h2>{passed ? 'PASS' : 'BELOW PASSING'}</h2>
              <span className="confidence">
                {Math.round((results.confidenceLevel || 0) * 100)}% confidence
              </span>
            </div>
          )}

          <p className="exam-taken">Taken on {new Date(results.startedAt).toLocaleDateString()}</p>

          <div className="results-grid">
            <div className="result-stat">
              <span className="stat-value">{results.totalQuestions}</span>
              <span className="stat-label">Questions</span>
            </div>
            <div className="result-stat">
              <span className="stat-value">{results.correctCount}</span>
              <span className="stat-label">Correct</span>
            </div>
            <div className="result-stat">
              <span className="stat-value">{Math.round(results.accuracy || 0)}%</span>
              <span className="stat-label">Accuracy</span>
            </div>
            <div className="result-stat">
              <span className="stat-value">
                {results.timeAnalysis
                  ? Math.round(results.timeAnalysis.totalTimeMinutes)
                  : 0}m
              </span>
              <span className="stat-label">Time Used</span>
            </div>
          </div>

          {/* Topic Breakdown */}
          {Object.keys(results.topicBreakdown ?? {}).length > 0 && (
            <div className="topic-breakdown">
              <h3>Topic Breakdown</h3>
              {Object.entries(results.topicBreakdown).map(([topic, data]) => (
                <div key={topic} className="topic-row">
                  <span className="topic-name">{topic}</span>
                  <div className="topic-bar-container">
                    <div
                      className="topic-bar"
                      style={{ width: `${data.accuracy || 0}%` }}
                    />
                  </div>
                  <span className="topic-pct">{Math.round(data.accuracy || 0)}%</span>
                  <span className="topic-count">{data.total} Qs</span>
                </div>
              ))}
            </div>
          )}

          {/* Difficulty Analysis */}
          {results.difficultyAnalysis && (
            <div className="difficulty-section">
              <h3>Difficulty Trend</h3>
              <p>
                Started at {Math.round(results.difficultyAnalysis.initial * 100)}%,
                ended at {Math.round(results.difficultyAnalysis.final * 100)}%
                ({results.difficultyAnalysis.trend})
              </p>
            </div>
          )}

          {error && <p className="exam-error" role="alert">{error}</p>}

          <div className="exam-actions">
            <button className="btn-primary" onClick={() => goToStart()}>
              Take Another Exam
            </button>
            {results.questionReview && results.questionReview.length > 0 && (
              <button
                className="btn-secondary"
                onClick={() => {
                  setError(null)
                  setPhase('review')
                }}
              >
                Review Answers
              </button>
            )}
            <button className="btn-secondary" onClick={handleViewHistory}>
              View History
            </button>
          </div>
        </div>
      </div>
    )
  }

  // ── Review Answers Screen ─────────────────────────────────────
  // Closes issue #22: per-question ✓/✗, stem, selected vs. correct answer, rationale for
  // misses, and topic/NCJMM badges — sourced from buildExamResults' questionReview array.

  if (phase === 'review' && results) {
    const review = results.questionReview ?? []
    return (
      <div className="exam-container">
        <div className="exam-review-card">
          <div className="exam-review-header">
            <h2>Review Answers</h2>
            <span className="review-summary-count">
              {results.correctCount} / {results.totalQuestions} correct
            </span>
          </div>

          <div className="review-answer-list">
            {review.map((entry, index) => (
              <QuestionReviewRow key={`${entry.questionId}-${index}`} entry={entry} index={index} />
            ))}
          </div>

          <div className="exam-actions">
            <button className="btn-primary" onClick={() => setPhase('results')}>
              Back to Results
            </button>
            <button className="btn-secondary" onClick={() => goToStart()}>
              Take Another Exam
            </button>
          </div>
        </div>
      </div>
    )
  }

  // ── History Screen ────────────────────────────────────────────

  if (phase === 'history') {
    return (
      <div className="exam-container">
        <div className="exam-history-card">
          <h2>Exam History</h2>
          {history.length === 0 ? (
            <p className="no-history">No exam sessions yet.</p>
          ) : (
            <div className="history-list">
              {history.map((item) => (
                <div key={item.sessionId} className="history-item">
                  <div className="history-result">
                    {(item.status === 'COMPLETED' || item.status === 'TIMED_OUT') &&
                      (item.passPrediction === null ? (
                        <span className="badge none">No prediction</span>
                      ) : (
                        <span className={`badge ${item.passPrediction ? 'pass' : 'fail'}`}>
                          {item.passPrediction ? 'PASS' : 'FAIL'}
                        </span>
                      ))}
                    <span className="history-status">{STATUS_LABELS[item.status] ?? item.status}</span>
                  </div>
                  <div className="history-details">
                    <span>{item.totalQuestions} questions</span>
                    <span>{item.correctCount} correct</span>
                    <span>{Math.round(item.elapsedSeconds / 60)}m</span>
                    <span>{new Date(item.startedAt).toLocaleDateString()}</span>
                  </div>
                  {(item.status === 'COMPLETED' || item.status === 'TIMED_OUT') && (
                    <button
                      className="btn-secondary history-view"
                      aria-label={`View Results for exam on ${new Date(item.startedAt).toLocaleString()}`}
                      onClick={() => handleResume(item.sessionId, 'Failed to load results')}
                      disabled={loading}
                    >
                      View Results
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
          {error && <p className="exam-error" role="alert">{error}</p>}
          <button
            className="btn-secondary"
            onClick={() => {
              // A result still loading must not pull the student away again.
              attemptRef.current += 1
              setLoading(false)
              goToStart()
            }}
          >
            Back
          </button>
        </div>
      </div>
    )
  }

  return <div className="exam-container"><p>Loading...</p></div>
}

/**
 * One row in the post-exam "Review Answers" screen — ✓/✗ indicator, stem, the user's
 * selected answer vs. the correct answer, rationale (only surfaced for misses, per the
 * plan spec), and topic + NCJMM step badges. Entries from the bank-shortfall/placeholder
 * path (no joined question content) degrade gracefully: stem/options/rationale render as
 * empty/absent rather than throwing.
 */
function QuestionReviewRow({ entry, index }: { entry: QuestionReviewEntry; index: number }) {
  const correctOptionIds = entry.correctAnswer?.correctOptionIds ?? []
  const findOption = (id: string) => entry.options?.find((o) => o.id === id)
  const selectedOption = findOption(entry.selectedAnswer)
  const correctOption = correctOptionIds.length > 0 ? findOption(correctOptionIds[0]) : undefined
  const withdrawn = entry.notice === 'WITHDRAWN'
  const corrected = entry.notice === 'CORRECTED'
  const explain = !withdrawn && (corrected || !entry.correct)

  return (
    <div className={`review-answer-row ${entry.correct ? 'correct' : 'incorrect'}`}>
      <div className="review-answer-row-header">
        <span className={`review-indicator ${entry.correct ? 'correct' : 'incorrect'}`} aria-label={entry.correct ? 'Correct' : 'Incorrect'}>
          {entry.correct ? '✓' : '✗'}
        </span>
        <span className="review-question-number">Question {index + 1}</span>
        {entry.topic && <span className="review-badge review-badge-topic">{entry.topic}</span>}
        {entry.ncjmmStep && <span className="review-badge review-badge-ncjmm">{ncjmmLabel(entry.ncjmmStep)}</span>}
      </div>

      {entry.stem && <p className="review-stem">{entry.stem}</p>}
      {withdrawn && <p>This question was withdrawn after a report. Ignore its marking.</p>}
      {corrected && <p>This question was corrected after you answered, so your mark may not match the answer below.</p>}

      <div className="review-answer-comparison">
        <div className="review-answer-line">
          <span className="review-answer-label">Your answer:</span>
          <span className={`review-answer-value ${entry.correct ? 'correct' : 'incorrect'}`}>
            {selectedOption ? `${selectedOption.id}. ${selectedOption.text}` : entry.selectedAnswer || '—'}
          </span>
        </div>
        {explain && (
          <div className="review-answer-line">
            <span className="review-answer-label">Correct answer:</span>
            <span className="review-answer-value correct">
              {correctOption ? `${correctOption.id}. ${correctOption.text}` : '—'}
            </span>
          </div>
        )}
      </div>

      {explain && entry.rationale && (
        <div className="review-rationale">
          <strong>Rationale:</strong> {entry.rationale}
          <AddFlashcardButton topic={entry.topic} rationale={entry.rationale} stem={entry.stem} />
        </div>
      )}

      {!withdrawn && entry.stem?.trim() && (
        <ReportQuestion
          topic={entry.topic || 'Unknown'}
          questionData={{
            id: entry.questionId,
            stem: entry.stem,
            options: entry.options,
            correctAnswer: entry.correctAnswer,
            rationale: entry.rationale,
            topic: entry.topic,
            ncjmmStep: entry.ncjmmStep,
          }}
        />
      )}
    </div>
  )
}

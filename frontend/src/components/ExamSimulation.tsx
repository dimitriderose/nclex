import { useState, useEffect, useRef, useCallback } from 'react'
import { refreshReviewCopy } from '../services/review-store'
import type { ReactNode } from 'react'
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
import { DIFFICULTY_LABELS, NCJMM_STEPS } from '../types/content'
import { formatScore } from '../services/format-score'
import { selectAllCounts, selectAllTally, selectAllTitle } from '../services/select-all'
import { AnswerMark, answerRowClass, type AnswerMarkKind } from './AnswerMark'
import { ResultIcon, resultKind } from './ResultIcon'
import { AddFlashcardButton } from './AddFlashcardButton'
import { ReportQuestion } from './ReportQuestion'
import './ExamSimulation.css'
import { useConnection } from '../hooks/useConnection'
import { useReloadOnReconnect } from '../hooks/useReloadOnReconnect'
import { connectionLoss, type Connection } from '../services/connection'
import { usePlaceHold } from '../hooks/usePlaceHold'

const MIN_QUESTIONS = 85
const MAX_QUESTIONS = 150
const ADAPTIVE_RANGE = `${MIN_QUESTIONS}–${MAX_QUESTIONS}`
/** Null is adaptive. */
const LENGTH_CHOICES = [null, 85, 100, 125, 150]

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

function scoreText(correct: number, answered: number): string {
  return answered > 0 ? `${formatScore(correct)} of ${answered} right` : 'No questions answered'
}

function hasAnswer(question: ExamQuestion, answers: string[]): boolean {
  if (question.type !== 'DOSAGE') return answers.length > 0
  const dose = Number(answers[0])
  return Number.isFinite(dose) && dose > 0
}

function isConflict(err: unknown): boolean {
  return err instanceof Error && (err as Error & { status?: number }).status === 409
}

function formatDuration(seconds: number): string {
  const minutes = Math.ceil(seconds / 60)
  const hours = Math.floor(minutes / 60)
  return hours > 0 ? `${hours}h ${minutes % 60}m` : `${minutes}m`
}

type Lost = Exclude<Connection, 'online'>

/** What failed for want of a connection, and is done again when it is back. */
type Unsent = { lost: Lost } & (
  | { what: 'answer'; questionId: string; answers: string[] }
  | { what: 'finish' | 'time-up' | 'load' }
)

const lostWords = (lost: Lost) => (lost === 'offline' ? "You're offline." : "Can't reach the server.")

type CurrentExamCheck =
  | { status: 'loading' }
  | { status: 'failed'; message: string; lost: Lost | null }
  | { status: 'loaded'; exam: CurrentExam | null }

const failedCheck = (err: unknown): CurrentExamCheck => (
  { status: 'failed', message: errorMessage(err, 'Request failed'), lost: connectionLoss(err) }
)

/** `header` sits above the start screen only. */
export function ExamSimulation({ header }: { header?: ReactNode }) {
  const [phase, setPhase] = useState<'start' | 'exam' | 'results' | 'review' | 'history'>('start')
  const [sessionId, setSessionId] = useState<string | null>(null)
  const [currentQuestion, setCurrentQuestion] = useState<ExamQuestion | null>(null)
  // Option ids, or the one typed dose.
  const [selectedAnswers, setSelectedAnswers] = useState<string[]>([])
  const [lengthChoice, setLengthChoice] = useState<number | null>(null)
  /** The length of the exam being taken. */
  const [examLength, setExamLength] = useState<number | null>(null)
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
  usePlaceHold('exam-in-progress', phase === 'exam')
  const connection = useConnection()
  const [unsent, setUnsent] = useState<Unsent | null>(null)

  // The last question is often answered from far down the page.
  useEffect(() => {
    if (phase === 'results') document.documentElement.scrollTop = 0
  }, [phase])
  // The timer can end an exam while another request for it is still on its way.
  const attemptRef = useRef(0)
  const requestRef = useRef(0)

  /** Marks the start of a request, so that a late response can be told apart. */
  const beginRequest = useCallback(() => {
    const attempt = attemptRef.current
    const request = ++requestRef.current
    setLoading(true)
    setUnsent(null)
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
        if (!cancelled) setCurrent(failedCheck(err))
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
    // A response still on its way must not pull the student away again.
    attemptRef.current += 1
    setLoading(false)
    setError(null)
    setUnsent(null)
    setNotice(message)
    setSelectedAnswers([])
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
    // The server has now added what was missed to Review.
    refreshReviewCopy()
    // Another tab replaced this exam, so it has no result to show.
    if (data.status === 'ABANDONED') {
      goToStart(ENDED_MESSAGE)
      return
    }
    setResults(data)
    setUnsent(null)
    setError(null)
    setNotice(null)
    setSelectedAnswers([])
    setPhase('results')
  }, [goToStart])

  const enterExam = (exam: {
    sessionId: string
    question: ExamQuestion | null
    questionsAnswered: number
    difficulty: number
    timeLimitMinutes: number
    elapsedSeconds: number
    questionCount: number | null
  }) => {
    setExamLength(exam.questionCount)
    timeUpHandledRef.current = false
    restoreEndFocusRef.current = false
    setConfirmingEnd(false)
    setSessionId(exam.sessionId)
    setCurrentQuestion(exam.question)
    setQuestionsAnswered(exam.questionsAnswered)
    setCurrentDifficulty(exam.difficulty)
    setTimeLimitMinutes(exam.timeLimitMinutes)
    setElapsedSeconds(exam.elapsedSeconds)
    setSelectedAnswers([])
    setQuestionStartTime(Date.now())
    setError(null)
    setUnsent(null)
    setNotice(null)
    setPhase('exam')
  }

  const finish = useCallback(async (id: string, what: 'finish' | 'time-up' = 'finish') => {
    const request = beginRequest()
    setError(null)
    try {
      const data = await examApi.finishExam(id)
      if (!request.isStale()) showResults(data)
    } catch (err: unknown) {
      // The server may have ended the exam before the response was lost.
      refreshReviewCopy()
      if (request.isStale()) return
      const lost = connectionLoss(err)
      if (!lost) setError(errorMessage(err, 'Failed to finish exam'))
      else {
        setUnsent({ what, lost })
        // On the start screen, where this is "See Results".
        setCurrent((now) => (now.status === 'loaded' && now.exam?.expired ? failedCheck(err) : now))
      }
    } finally {
      request.done()
    }
  }, [beginRequest, showResults])

  const handleFinish = useCallback(async () => {
    if (sessionId) await finish(sessionId)
  }, [sessionId, finish])

  const handleTimeUp = useCallback(async () => {
    if (sessionId) await finish(sessionId, 'time-up')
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
        questionCount: state.questionCount,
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
    handleTimeUp()
  }, [phase, elapsedSeconds, timeLimitMinutes, handleTimeUp])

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
      const data: ExamStartResponse = await examApi.startExam(lengthChoice)
      // An exam this one replaced has put its misses in Review.
      refreshReviewCopy()
      if (request.isStale()) return
      enterExam({
        sessionId: data.sessionId,
        question: data.currentQuestion,
        questionsAnswered: 0,
        difficulty: data.currentDifficulty,
        timeLimitMinutes: data.timeLimitMinutes,
        elapsedSeconds: data.elapsedSeconds,
        questionCount: data.questionCount,
      })
    } catch (err: unknown) {
      // The old exam may have been ended before the request failed.
      refreshReviewCopy()
      if (request.isStale()) return
      // For want of a connection, the screen says so in place of the buttons.
      if (connectionLoss(err)) {
        setCurrent(failedCheck(err))
        return
      }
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
      if (request.isStale()) return
      const lost = connectionLoss(err)
      if (!lost) setError(errorMessage(err, failure))
      else if (phase === 'exam') setUnsent({ what: 'load', lost })
      else setCurrent(failedCheck(err))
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
    if (!sessionId || !currentQuestion || !hasAnswer(currentQuestion, selectedAnswers)) return
    const request = beginRequest()
    setError(null)
    setNotice(null)
    const timeSpent = Math.round((Date.now() - questionStartTime) / 1000)
    const failed = (err: unknown, fallback: string) => {
      const lost = connectionLoss(err)
      if (lost) setUnsent({ what: 'answer', lost, questionId: currentQuestion.questionId, answers: selectedAnswers })
      else setError(errorMessage(err, fallback))
    }
    try {
      const data = await examApi.submitAnswer(
        sessionId,
        currentQuestion.questionId,
        selectedAnswers,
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
      setSelectedAnswers([])
      setQuestionStartTime(Date.now())
    } catch (err: unknown) {
      if (request.isStale()) return
      if (!isConflict(err)) {
        failed(err, 'Failed to submit answer')
        return
      }
      try {
        await reloadAfterConflict(sessionId, request.isStale)
      } catch (reloadError: unknown) {
        if (!request.isStale()) failed(reloadError, 'Failed to reload the exam')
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
      if (request.isStale()) return
      if (phase === 'start' && connectionLoss(err)) setCurrent(failedCheck(err))
      else setError(errorMessage(err, 'Failed to load history'))
    } finally {
      request.done()
    }
  }

  // Once for each return, and only what the student was still waiting for.
  useReloadOnReconnect(unsent || (phase === 'start' && current.status === 'failed' && current.lost), () => {
    if (phase === 'start') {
      setUnsent(null)
      recheckCurrentExam()
      return
    }
    if (!unsent || phase !== 'exam' || loading) return
    setUnsent(null)
    if (unsent.what === 'time-up') handleTimeUp()
    // "Keep Going" or "End Exam" since then says what they want now.
    else if (unsent.what === 'finish') {
      if (confirmingEnd) handleFinish()
    } else if (confirmingEnd || !sessionId) return
    else if (unsent.what === 'load') {
      if (!currentQuestion) handleResume(sessionId)
    } else if (
      unsent.what === 'answer' &&
      currentQuestion?.questionId === unsent.questionId &&
      selectedAnswers.join() === unsent.answers.join()
    ) handleAnswer()
  })

  // ── Start Screen ──────────────────────────────────────────────

  if (phase === 'start') {
    const exam = current.status === 'loaded' ? current.exam : null
    const historyButton = (
      <button className="btn-secondary" onClick={handleViewHistory} disabled={loading}>
        View History
      </button>
    )

    const lengthPicker = (
      <fieldset className="exam-length" disabled={loading}>
        <legend>Exam length</legend>
        <div className="exam-length-options">
          {LENGTH_CHOICES.map((count) => (
            <label key={count ?? 'adaptive'} className="exam-length-option">
              <input
                type="radio"
                name="exam-length"
                checked={lengthChoice === count}
                onChange={() => setLengthChoice(count)}
              />
              {count === null ? `Adaptive (${ADAPTIVE_RANGE})` : `${count} questions`}
            </label>
          ))}
        </div>
      </fieldset>
    )
    // The facts above describe the exam in progress until a new one is being chosen.
    const shownLength = exam && !exam.expired && !confirmingNew ? exam.questionCount : lengthChoice

    // Why nothing can be started: not connected, or the last try found it so.
    const away: Lost | null =
      connection !== 'online' ? connection : current.status === 'failed' ? current.lost : null

    let actions
    if (away) {
      actions = (
        <>
          <p className="exam-away" role="alert">
            {lostWords(away)}{' '}
            {away === 'offline' ? 'Exams need a connection.' : "Exams can't start until it's back."}
          </p>
          <p className="exam-away">If you already started one, its clock is still running.</p>
          <div className="exam-actions">
            <button className="btn-primary" onClick={recheckCurrentExam} disabled={current.status === 'loading'}>
              Try again
            </button>
          </div>
        </>
      )
    } else if (current.status === 'failed') {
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
          {lengthPicker}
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
          {lengthPicker}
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
            <p>
              Length:{' '}
              {exam.questionCount === null
                ? `adaptive (${ADAPTIVE_RANGE} questions)`
                : `${exam.questionCount} questions`}
              .
            </p>
          </div>
          {confirmingNew ? (
            <div className="exam-confirm" role="group" aria-labelledby="exam-confirm-text">
              <p id="exam-confirm-text">
                Starting a new exam ends the current one. It can't be resumed.
              </p>
              {lengthPicker}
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
        {header}
        <div className="exam-start-card">
          <h2>Practice exam</h2>
          <p className="exam-description">
            {shownLength === null
              ? 'Adapts to your answers, like the real NCLEX-RN. You have 5 hours.'
              : `Adapts to your answers. It runs to ${shownLength} questions. You have 5 hours.`}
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
    const progress = questionsAnswered / (examLength ?? MAX_QUESTIONS) * 100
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
            Question {questionsAnswered + 1} of {examLength ?? ADAPTIVE_RANGE}
          </div>
        </div>

        {/* Progress Bar */}
        <div className="exam-progress">
          <div className="exam-progress-bar" style={{ width: `${Math.min(100, progress)}%` }} />
          <div className="progress-markers">
            {examLength === null && (
              <span className="marker" style={{ left: `${MIN_QUESTIONS / MAX_QUESTIONS * 100}%` }}>
                {MIN_QUESTIONS}
              </span>
            )}
            <span className="marker" style={{ left: '100%' }}>{examLength ?? MAX_QUESTIONS}</span>
          </div>
        </div>

        {notice && <p className="exam-notice" role="status">{notice}</p>}

        {/* Question */}
        {currentQuestion ? (
          <div className="exam-question-card">
            <p className="question-stem">{currentQuestion.stem}</p>
            {currentQuestion.type === 'SATA' && <p className="exam-sata-hint">Select all that apply.</p>}
            {currentQuestion.type === 'DOSAGE' ? (
              <div className="exam-dosage">
                <label htmlFor="exam-dose">Your answer</label>
                <div className="exam-dosage-row">
                  {/* Not type="number", where scrolling the page can change the dose. */}
                  <input
                    id="exam-dose"
                    type="text"
                    autoComplete="off"
                    inputMode="decimal"
                    aria-describedby="exam-dose-unit"
                    value={selectedAnswers[0] ?? ''}
                    onChange={(e) => {
                      const typed = e.target.value.trim()
                      if (/^\d*\.?\d*$/.test(typed)) setSelectedAnswers(typed ? [typed] : [])
                    }}
                    disabled={loading}
                  />
                  <span id="exam-dose-unit">{currentQuestion.unit}</span>
                </div>
              </div>
            ) : (
              <div className="question-options">
                {currentQuestion.options.map((option) => {
                  const selected = selectedAnswers.includes(option.id)
                  const sata = currentQuestion.type === 'SATA'
                  return (
                    <button
                      key={option.id}
                      className={`option-btn ${selected ? 'selected' : ''}`}
                      aria-pressed={sata ? selected : undefined}
                      onClick={() =>
                        setSelectedAnswers((prev) => {
                          if (!sata) return [option.id]
                          return prev.includes(option.id)
                            ? prev.filter((id) => id !== option.id)
                            : [...prev, option.id]
                        })
                      }
                      disabled={loading}
                    >
                      <span className="option-letter">{option.id}</span>
                      <span className="option-text">{option.text}</span>
                    </button>
                  )
                })}
              </div>
            )}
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
        {unsent && (
          <p className="exam-lost" role="alert">
            {lostWords(connection === 'online' ? unsent.lost : connection)}
            {/* At time up no clock is left to speak of. */}
            {unsent.what !== 'time-up' && ' Your answer is still here, and the clock is still running.'}
          </p>
        )}

        {/* Actions */}
        {confirmingEnd ? (
          <div className="exam-confirm exam-end-confirm" role="group" aria-labelledby="exam-end-text">
            <p id="exam-end-text">
              If you end the exam now, it can't be resumed.
              {questionsAnswered < MIN_QUESTIONS &&
                ` On the real exam, stopping before ${MIN_QUESTIONS} questions counts as a fail.`}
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
                disabled={!hasAnswer(currentQuestion, selectedAnswers) || loading}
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
    return (
      <div className="exam-container">
        <div className="exam-results-card">
          <div className="result-banner">
            <h2>{scoreText(results.correctCount, results.totalQuestions)}</h2>
          </div>

          <p className="exam-taken">Taken on {new Date(results.startedAt).toLocaleDateString()}</p>

          <div className="result-time">
            <span className="stat-value">
              {results.timeAnalysis ? Math.round(results.timeAnalysis.totalTimeMinutes) : 0}m
            </span>
            <span className="stat-label">Time Used</span>
          </div>

          <ScoreBreakdown
            title="Topic Breakdown"
            rows={Object.entries(results.topicBreakdown ?? {}).map(([topic, data]) => ({ name: topic, ...data }))}
          />
          <ScoreBreakdown
            title="Clinical Judgment Steps"
            rows={Object.entries(results.stepBreakdown ?? {}).map(([step, data]) => ({ name: ncjmmLabel(step), ...data }))}
          />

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
            <button className="btn-secondary" onClick={handleViewHistory} disabled={loading}>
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
              {scoreText(results.correctCount, results.totalQuestions)}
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
                    <span className="history-status">{STATUS_LABELS[item.status] ?? item.status}</span>
                  </div>
                  <div className="history-details">
                    <span>{scoreText(item.correctCount, item.totalQuestions)}</span>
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
          <button className="btn-secondary" onClick={() => goToStart()}>
            Back
          </button>
        </div>
      </div>
    )
  }

  return <div className="exam-container"><p>Loading...</p></div>
}

/** A results section with one score per row. Hidden when there are none. */
function ScoreBreakdown({ title, rows }: { title: string; rows: { name: string; correct: number; total: number }[] }) {
  if (rows.length === 0) return null
  return (
    <div className="topic-breakdown">
      <h3>{title}</h3>
      {rows.map((row) => (
        <div key={row.name} className="exam-topic-row">
          <span className="exam-topic-name">{row.name}</span>
          {row.total > 0 ? (
            <span className="exam-topic-score">{scoreText(row.correct, row.total)}</span>
          ) : (
            <span className="exam-topic-score exam-topic-empty">No questions</span>
          )}
        </div>
      ))}
    </div>
  )
}

/**
 * One row in the post-exam "Review Answers" screen — result icon, stem, the options or the
 * answers marked, rationale (only surfaced for misses, per the
 * plan spec), and topic, difficulty + NCJMM step badges. Entries from the bank-shortfall/placeholder
 * path (no joined question content) degrade gracefully: stem/options/rationale render as
 * empty/absent rather than throwing.
 */
function QuestionReviewRow({ entry, index }: { entry: QuestionReviewEntry; index: number }) {
  const correctOptionIds = entry.correctAnswer?.correctOptionIds ?? []
  const chosen = entry.selectedAnswers ?? []
  const isDosage = entry.type === 'DOSAGE'
  const calculation = entry.correctAnswer?.calculation
  /** An option that is no longer there shows as its id. */
  const optionLine = (id: string) => {
    const option = entry.options?.find((o) => o.id === id)
    return option ? `${option.id}. ${option.text}` : id
  }
  const dose = (value: string | number) => `${value} ${calculation?.unit ?? ''}`.trim()
  const chosenLines = isDosage ? chosen.map(dose) : chosen.map(optionLine)
  const correctLines = isDosage
    ? calculation ? [dose(calculation.correctAnswer)] : []
    : correctOptionIds.map(optionLine)
  const withdrawn = entry.notice === 'WITHDRAWN'
  const corrected = entry.notice === 'CORRECTED'
  const explain = !withdrawn && (corrected || !entry.correct)
  // A dose within tolerance can be right and still differ from the correct one.
  const showCorrect = explain || (isDosage && !withdrawn)
  const credit = entry.credit ?? (entry.correct ? 1 : 0)
  const kind = resultKind(credit)
  // A withdrawn question has no key to mark against, and a typed dose has no options.
  const marked = !withdrawn && !isDosage && correctOptionIds.length > 0 && !!entry.options?.length
  const selectAll = entry.type === 'SATA'
  const tally = marked && selectAll ? selectAllTally(correctOptionIds, chosen) : null
  // The mark kept from the day it was answered, which the key or the rule may have left behind.
  const points = tally ? credit * tally.of : 0
  const byTheRule = !!tally && Math.abs(points - tally.points) < 1e-6
  const imperfect = !!tally && (tally.wrong > 0 || tally.missed > 0)
  const markOf = (id: string): AnswerMarkKind | undefined => {
    const right = correctOptionIds.includes(id)
    if (chosen.includes(id)) return right ? 'picked' : 'wrong'
    if (!right) return undefined
    return selectAll && chosen.length > 0 ? 'missed' : 'right'
  }

  return (
    <div className={`review-answer-row ${kind === 'right' ? 'correct' : kind === 'wrong' ? 'incorrect' : 'partial'}`}>
      <div className="review-answer-row-header">
        <ResultIcon kind={kind} label={kind === 'right' ? 'Correct' : kind === 'wrong' ? 'Incorrect' : 'Partly right'} />
        <span className="review-question-number">Question {index + 1}</span>
        {entry.topic && <span className="review-badge review-badge-topic">{entry.topic}</span>}
        {entry.difficulty && <span className="review-badge review-badge-difficulty">{DIFFICULTY_LABELS[entry.difficulty]}</span>}
        {entry.ncjmmStep && <span className="review-badge review-badge-ncjmm">{ncjmmLabel(entry.ncjmmStep)}</span>}
      </div>

      {tally && (
        <div className="review-result">
          <p className={`review-result-title ${kind}`}>{selectAllTitle(points, tally.of)}</p>
          {!corrected && byTheRule && imperfect && (
            <>
              <p>{selectAllCounts(tally)}</p>
              <p className="review-sata-rule">+1 for each right pick, −1 for each wrong pick, never below 0.</p>
            </>
          )}
          {!corrected && !byTheRule && (
            <p className="review-sata-rule">Answered before part points: every right option, and no other, had to be picked.</p>
          )}
        </div>
      )}

      {entry.stem && <p className="review-stem">{entry.stem}</p>}
      {withdrawn && <p>This question was withdrawn after a report. Ignore its marking.</p>}
      {corrected && <p>This question was corrected after you answered, so your mark may not match the answer below.</p>}

      {marked ? (
        <ul className="review-options">
          {/* A single answer shows only what was picked and what was right. */}
          {(selectAll
            ? entry.options
            : entry.options.filter((o) => markOf(o.id)).sort((a, b) => Number(chosen.includes(b.id)) - Number(chosen.includes(a.id))))
            .map((option) => {
              const markKind = markOf(option.id)
              return selectAll ? (
                <li key={option.id} className={`${answerRowClass(markKind)} review-option`}>
                  <span className="review-option-letter">{option.id}</span>
                  <span className="review-option-text">{option.text}</span>
                  {markKind && <AnswerMark kind={markKind} />}
                </li>
              ) : (
                <li key={option.id} className={`${answerRowClass(markKind)} review-pick`}>
                  {markKind && <AnswerMark kind={markKind} />}
                  <span>{option.text}</span>
                </li>
              )
            })}
        </ul>
      ) : (
        <div className="review-answer-comparison">
          <div className="review-answer-line">
            <span className="review-answer-label">Your answer:</span>
            <AnswerLines lines={chosenLines} tone={entry.correct ? 'correct' : 'incorrect'} />
          </div>
          {showCorrect && (
            <div className="review-answer-line">
              <span className="review-answer-label">Correct answer:</span>
              <AnswerLines lines={correctLines} tone="correct" />
            </div>
          )}
        </div>
      )}
      {marked && chosen.length === 0 && <p>You didn't pick an answer.</p>}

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
            type: entry.type?.toLowerCase(),
            calculation,
          }}
        />
      )}
    </div>
  )
}

function AnswerLines({ lines, tone }: { lines: string[]; tone: 'correct' | 'incorrect' }) {
  return (
    <span className={`review-answer-value ${tone}`}>
      {lines.length > 0 ? lines.map((line, i) => <span key={i} className="review-answer-option">{line}</span>) : '—'}
    </span>
  )
}

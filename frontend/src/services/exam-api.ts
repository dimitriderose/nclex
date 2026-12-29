import { apiFetch } from './session'

const BASE_URL = '/api'

/** A request the server refused. The status tells a conflict (409) from other failures. */
export class ExamApiError extends Error {
  readonly status: number

  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

async function authedFetch(path: string, options: RequestInit = {}): Promise<Response> {
  const response = await apiFetch(`${BASE_URL}${path}`, {
    ...options,
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...options.headers,
    },
  })

  if (!response.ok) {
    const body = await response.json().catch(() => ({ message: 'Request failed' }))
    throw new ExamApiError(body.message || 'Request failed', response.status)
  }

  return response
}

export interface ExamStartResponse {
  sessionId: string
  status: string
  timeLimitMinutes: number
  elapsedSeconds: number
  currentQuestion: ExamQuestion
  totalQuestions: number
  currentDifficulty: number
}

export interface ExamQuestion {
  questionId: string
  questionNumber: number
  topic: string
  difficulty: number
  difficultyLabel: string
  stem: string
  options: { id: string; text: string }[]
  type: string
  maxQuestions: number
  minQuestions: number
}

export interface AnswerResponse {
  correct: boolean
  questionsAnswered: number
  currentDifficulty: number
  /** Null while the exam continues if the answer was saved but no question could be loaded. */
  nextQuestion?: ExamQuestion | null
  elapsedSeconds: number
  examContinues: boolean
  // Exam results fields (when examContinues is false)
  passPrediction?: boolean | null
  confidenceLevel?: number | null
  accuracy?: number
  topicBreakdown?: Record<string, { correct: number; total: number; accuracy: number }>
  timeAnalysis?: { avgTimePerQuestion: number; totalTimeMinutes: number; remainingMinutes: number }
  difficultyAnalysis?: { initial: number; average: number; final: number; trend: string }
  questionReview?: QuestionReviewEntry[]
}

// One entry per answered question on the post-exam "Review Answers" screen — sourced from
// ExamSimulationService.buildQuestionReview. `correctAnswer` mirrors the bank's
// correct_answer JSONB shape ({ correctOptionIds: [...] }); entries from the bank-shortfall
// /placeholder path degrade gracefully (empty stem/options/rationale/correctAnswer).
export interface QuestionReviewEntry {
  questionId: string
  correct: boolean
  stem: string
  options: { id: string; text: string }[]
  selectedAnswer: string
  correctAnswer: { correctOptionIds?: string[] } & Record<string, unknown>
  rationale: string
  topic: string
  ncjmmStep: string
  // Set when the question was pulled or corrected after a report.
  notice?: 'WITHDRAWN' | 'CORRECTED' | ''
}

export interface ExamResults {
  sessionId: string
  status: string
  /** Null, like confidenceLevel, when the exam ended with too few answers to predict. */
  passPrediction: boolean | null
  confidenceLevel: number | null
  totalQuestions: number
  correctCount: number
  accuracy: number
  topicBreakdown: Record<string, { correct: number; total: number; accuracy: number }>
  elapsedSeconds: number
  timeLimitMinutes: number
  timeAnalysis: { avgTimePerQuestion: number; totalTimeMinutes: number; remainingMinutes: number }
  difficultyAnalysis: { initial: number; average: number; final: number; trend: string }
  startedAt: string
  completedAt: string
  examContinues: boolean
  questionReview: QuestionReviewEntry[]
}

export type ExamStatus = 'IN_PROGRESS' | 'COMPLETED' | 'TIMED_OUT' | 'ABANDONED'

/** The exam that can be resumed. `expired` means only its results are left to see. */
export interface CurrentExam {
  sessionId: string
  status: ExamStatus
  questionsAnswered: number
  elapsedSeconds: number
  timeLimitMinutes: number
  startedAt: string
  expired: boolean
}

interface ExamStateBase {
  sessionId: string
  totalQuestions: number
  correctCount: number
  currentDifficulty: number
  elapsedSeconds: number
  timeLimitMinutes: number
  startedAt: string
}

export type ExamState =
  | (ExamStateBase & { status: 'IN_PROGRESS'; expired: false; nextQuestion: ExamQuestion | null })
  | (ExamStateBase & { status: 'IN_PROGRESS'; expired: true })
  | (ExamResults & { status: Exclude<ExamStatus, 'IN_PROGRESS'>; currentDifficulty: number })

export interface ExamHistoryItem {
  sessionId: string
  status: ExamStatus
  totalQuestions: number
  correctCount: number
  passPrediction: boolean | null
  confidenceLevel: number | null
  startedAt: string
  completedAt: string
  elapsedSeconds: number
}

export const examApi = {
  async startExam(): Promise<ExamStartResponse> {
    const res = await authedFetch('/exam/start', { method: 'POST' })
    return res.json()
  },

  async submitAnswer(
    sessionId: string,
    questionId: string,
    selectedAnswer: string,
    timeSpentSeconds: number
  ): Promise<AnswerResponse> {
    const res = await authedFetch(`/exam/${sessionId}/answer`, {
      method: 'POST',
      body: JSON.stringify({ questionId, selectedAnswer, timeSpentSeconds }),
    })
    return res.json()
  },

  async finishExam(sessionId: string): Promise<ExamResults> {
    const res = await authedFetch(`/exam/${sessionId}/finish`, { method: 'POST' })
    return res.json()
  },

  async getCurrentExam(): Promise<CurrentExam | null> {
    const res = await authedFetch('/exam/current')
    const body: { exam: CurrentExam | null } = await res.json()
    return body.exam
  },

  async getExamState(sessionId: string): Promise<ExamState> {
    const res = await authedFetch(`/exam/${sessionId}`)
    return res.json()
  },

  async getExamHistory(): Promise<ExamHistoryItem[]> {
    const res = await authedFetch('/exam/history')
    return res.json()
  },
}

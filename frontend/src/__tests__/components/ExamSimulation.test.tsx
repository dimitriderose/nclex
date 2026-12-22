import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { ExamSimulation } from '../../components/ExamSimulation'
import { api } from '../../services/api'

// Mock CSS import
vi.mock('../../components/ExamSimulation.css', () => ({}))

// Mock exam-api
const mockStartExam = vi.fn()
const mockSubmitAnswer = vi.fn()
const mockFinishExam = vi.fn()
const mockGetExamHistory = vi.fn()

vi.mock('../../services/exam-api', () => ({
  examApi: {
    startExam: (...args: unknown[]) => mockStartExam(...args),
    submitAnswer: (...args: unknown[]) => mockSubmitAnswer(...args),
    finishExam: (...args: unknown[]) => mockFinishExam(...args),
    getExamHistory: (...args: unknown[]) => mockGetExamHistory(...args),
  },
}))

const mockExamStart = {
  sessionId: 'exam-1',
  status: 'IN_PROGRESS',
  timeLimitMinutes: 300,
  currentQuestion: {
    questionId: 'q1',
    questionNumber: 1,
    topic: 'Pharmacology',
    difficulty: 0.5,
    difficultyLabel: 'Medium',
    stem: 'What is the action of metoprolol?',
    options: [
      { id: 'A', text: 'Beta blocker' },
      { id: 'B', text: 'ACE inhibitor' },
      { id: 'C', text: 'Calcium channel blocker' },
      { id: 'D', text: 'Diuretic' },
    ],
    type: 'mc',
    maxQuestions: 145,
    minQuestions: 75,
  },
  totalQuestions: 145,
  currentDifficulty: 0.5,
}

describe('ExamSimulation', () => {
  beforeEach(() => {
    mockStartExam.mockReset()
    mockSubmitAnswer.mockReset()
    mockFinishExam.mockReset()
    mockGetExamHistory.mockReset()
  })

  // ── Start Screen ─────────────────────────────────────────────

  it('renders start screen with exam info', () => {
    render(<ExamSimulation />)
    expect(screen.getByText('NCLEX-RN Exam Simulation')).toBeInTheDocument()
    expect(screen.getByText(/75–145/)).toBeInTheDocument()
    expect(screen.getByText(/5 hours/)).toBeInTheDocument()
    expect(screen.getByText(/Adaptive/)).toBeInTheDocument()
  })

  it('has no report button during the timed exam', async () => {
    mockStartExam.mockResolvedValue(mockExamStart)
    render(<ExamSimulation />)
    fireEvent.click(screen.getByRole('button', { name: /begin exam/i }))

    await screen.findByText(mockExamStart.currentQuestion.stem)
    expect(screen.queryByRole('button', { name: 'Report question' })).not.toBeInTheDocument()
  })

  it('renders Begin Exam button', () => {
    render(<ExamSimulation />)
    expect(screen.getByRole('button', { name: /begin exam/i })).toBeInTheDocument()
  })

  it('renders View History button', () => {
    render(<ExamSimulation />)
    expect(screen.getByRole('button', { name: /view history/i })).toBeInTheDocument()
  })

  it('starts exam on Begin Exam click', async () => {
    mockStartExam.mockResolvedValue(mockExamStart)
    render(<ExamSimulation />)

    fireEvent.click(screen.getByRole('button', { name: /begin exam/i }))

    await waitFor(() => {
      expect(screen.getByText('What is the action of metoprolol?')).toBeInTheDocument()
    })
    expect(mockStartExam).toHaveBeenCalledOnce()
  })

  it('shows Starting... while loading', async () => {
    mockStartExam.mockReturnValue(new Promise(() => {})) // never resolves
    render(<ExamSimulation />)

    fireEvent.click(screen.getByRole('button', { name: /begin exam/i }))
    expect(screen.getByText('Starting...')).toBeInTheDocument()
  })

  it('shows error when exam start fails', async () => {
    mockStartExam.mockRejectedValue(new Error('Server unavailable'))
    render(<ExamSimulation />)

    fireEvent.click(screen.getByRole('button', { name: /begin exam/i }))

    await waitFor(() => {
      expect(screen.getByText('Server unavailable')).toBeInTheDocument()
    })
  })

  it('shows generic error for non-Error throws', async () => {
    mockStartExam.mockRejectedValue('some string error')
    render(<ExamSimulation />)

    fireEvent.click(screen.getByRole('button', { name: /begin exam/i }))

    await waitFor(() => {
      expect(screen.getByText('Failed to start exam')).toBeInTheDocument()
    })
  })

  // ── Exam Screen ──────────────────────────────────────────────

  it('displays question with options after start', async () => {
    mockStartExam.mockResolvedValue(mockExamStart)
    render(<ExamSimulation />)

    fireEvent.click(screen.getByRole('button', { name: /begin exam/i }))

    await waitFor(() => {
      expect(screen.getByText('What is the action of metoprolol?')).toBeInTheDocument()
    })

    expect(screen.getByText('Beta blocker')).toBeInTheDocument()
    expect(screen.getByText('ACE inhibitor')).toBeInTheDocument()
    expect(screen.getByText('Calcium channel blocker')).toBeInTheDocument()
    expect(screen.getByText('Diuretic')).toBeInTheDocument()
  })

  it('shows question count and difficulty', async () => {
    mockStartExam.mockResolvedValue(mockExamStart)
    render(<ExamSimulation />)

    fireEvent.click(screen.getByRole('button', { name: /begin exam/i }))

    await waitFor(() => {
      expect(screen.getByText(/Question 1 of 75–145/)).toBeInTheDocument()
    })
    expect(screen.getByText('Medium')).toBeInTheDocument()
  })

  it('Next button is disabled when no answer selected', async () => {
    mockStartExam.mockResolvedValue(mockExamStart)
    render(<ExamSimulation />)

    fireEvent.click(screen.getByRole('button', { name: /begin exam/i }))

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /next/i })).toBeDisabled()
    })
  })

  it('enables Next button when an answer is selected', async () => {
    mockStartExam.mockResolvedValue(mockExamStart)
    render(<ExamSimulation />)

    fireEvent.click(screen.getByRole('button', { name: /begin exam/i }))

    await waitFor(() => {
      expect(screen.getByText('Beta blocker')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByText('Beta blocker'))
    expect(screen.getByRole('button', { name: /next/i })).not.toBeDisabled()
  })

  it('submits answer and loads next question', async () => {
    mockStartExam.mockResolvedValue(mockExamStart)
    mockSubmitAnswer.mockResolvedValue({
      correct: true,
      questionsAnswered: 1,
      currentDifficulty: 0.55,
      nextQuestion: {
        questionId: 'q2',
        questionNumber: 2,
        topic: 'Safety',
        difficulty: 0.55,
        difficultyLabel: 'Medium',
        stem: 'What is the priority nursing action?',
        options: [
          { id: 'A', text: 'Call the physician' },
          { id: 'B', text: 'Assess the patient' },
        ],
        type: 'mc',
        maxQuestions: 145,
        minQuestions: 75,
      },
      elapsedSeconds: 45,
      examContinues: true,
    })

    render(<ExamSimulation />)
    fireEvent.click(screen.getByRole('button', { name: /begin exam/i }))

    await waitFor(() => {
      expect(screen.getByText('Beta blocker')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByText('Beta blocker'))
    fireEvent.click(screen.getByRole('button', { name: /next/i }))

    await waitFor(() => {
      expect(screen.getByText('What is the priority nursing action?')).toBeInTheDocument()
    })
  })

  it('shows results when exam ends after answer', async () => {
    mockStartExam.mockResolvedValue(mockExamStart)
    mockSubmitAnswer.mockResolvedValue({
      correct: true,
      questionsAnswered: 75,
      currentDifficulty: 0.7,
      elapsedSeconds: 3600,
      examContinues: false,
      passPrediction: true,
      confidenceLevel: 0.95,
      totalQuestions: 75,
      correctCount: 60,
      accuracy: 80,
      topicBreakdown: {},
      timeAnalysis: { avgTimePerQuestion: 48, totalTimeMinutes: 60, remainingMinutes: 240 },
      difficultyAnalysis: { initial: 0.5, average: 0.6, final: 0.7, trend: 'increasing' },
    })

    render(<ExamSimulation />)
    fireEvent.click(screen.getByRole('button', { name: /begin exam/i }))

    await waitFor(() => {
      expect(screen.getByText('Beta blocker')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByText('Beta blocker'))
    fireEvent.click(screen.getByRole('button', { name: /next/i }))

    await waitFor(() => {
      expect(screen.getByText('PASS')).toBeInTheDocument()
    })
  })

  it('shows End Exam button during exam', async () => {
    mockStartExam.mockResolvedValue(mockExamStart)
    render(<ExamSimulation />)

    fireEvent.click(screen.getByRole('button', { name: /begin exam/i }))

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /end exam/i })).toBeInTheDocument()
    })
  })

  it('shows error when answer submission fails', async () => {
    mockStartExam.mockResolvedValue(mockExamStart)
    mockSubmitAnswer.mockRejectedValue(new Error('Submission failed'))
    render(<ExamSimulation />)

    fireEvent.click(screen.getByRole('button', { name: /begin exam/i }))

    await waitFor(() => {
      expect(screen.getByText('Beta blocker')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByText('Beta blocker'))
    fireEvent.click(screen.getByRole('button', { name: /next/i }))

    await waitFor(() => {
      expect(screen.getByText('Submission failed')).toBeInTheDocument()
    })
  })

  // ── History Screen ───────────────────────────────────────────

  it('shows empty history message', async () => {
    mockGetExamHistory.mockResolvedValue([])
    render(<ExamSimulation />)

    fireEvent.click(screen.getByRole('button', { name: /view history/i }))

    await waitFor(() => {
      expect(screen.getByText(/no exam sessions yet/i)).toBeInTheDocument()
    })
  })

  it('shows history items', async () => {
    mockGetExamHistory.mockResolvedValue([
      {
        sessionId: 's1',
        status: 'COMPLETED',
        totalQuestions: 75,
        correctCount: 60,
        passPrediction: true,
        confidenceLevel: 0.95,
        startedAt: '2026-01-15T10:00:00Z',
        completedAt: '2026-01-15T11:00:00Z',
        elapsedSeconds: 3600,
      },
    ])
    render(<ExamSimulation />)

    fireEvent.click(screen.getByRole('button', { name: /view history/i }))

    await waitFor(() => {
      expect(screen.getByText('PASS')).toBeInTheDocument()
    })
    expect(screen.getByText('75 questions')).toBeInTheDocument()
    expect(screen.getByText('60 correct')).toBeInTheDocument()
  })

  it('shows Back button in history and returns to start', async () => {
    mockGetExamHistory.mockResolvedValue([])
    render(<ExamSimulation />)

    fireEvent.click(screen.getByRole('button', { name: /view history/i }))

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /back/i })).toBeInTheDocument()
    })

    fireEvent.click(screen.getByRole('button', { name: /back/i }))
    expect(screen.getByText('NCLEX-RN Exam Simulation')).toBeInTheDocument()
  })

  it('handles history load error', async () => {
    mockGetExamHistory.mockRejectedValue(new Error('History load failed'))
    render(<ExamSimulation />)

    fireEvent.click(screen.getByRole('button', { name: /view history/i }))

    await waitFor(() => {
      expect(screen.getByText('History load failed')).toBeInTheDocument()
    })
  })

  // ── Results Screen ───────────────────────────────────────────

  it('shows Take Another Exam button on results', async () => {
    mockStartExam.mockResolvedValue(mockExamStart)
    mockSubmitAnswer.mockResolvedValue({
      correct: true,
      questionsAnswered: 75,
      currentDifficulty: 0.7,
      elapsedSeconds: 3600,
      examContinues: false,
      passPrediction: false,
      confidenceLevel: 0.9,
      totalQuestions: 75,
      correctCount: 30,
      accuracy: 40,
      topicBreakdown: {},
      timeAnalysis: { avgTimePerQuestion: 48, totalTimeMinutes: 60, remainingMinutes: 240 },
    })

    render(<ExamSimulation />)
    fireEvent.click(screen.getByRole('button', { name: /begin exam/i }))

    await waitFor(() => {
      expect(screen.getByText('Beta blocker')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByText('Beta blocker'))
    fireEvent.click(screen.getByRole('button', { name: /next/i }))

    await waitFor(() => {
      expect(screen.getByText('BELOW PASSING')).toBeInTheDocument()
    })

    expect(screen.getByRole('button', { name: /take another exam/i })).toBeInTheDocument()
  })

  // ── Review Answers screen ────────────────────────────────────

  describe('Review Answers screen', () => {
    const correctEntry = {
      questionId: 'q1',
      correct: true,
      stem: 'What is the action of metoprolol?',
      options: [
        { id: 'A', text: 'Beta blocker' },
        { id: 'B', text: 'ACE inhibitor' },
      ],
      selectedAnswer: 'A',
      correctAnswer: { correctOptionIds: ['A'] },
      rationale: 'Metoprolol is a beta blocker used to manage hypertension.',
      topic: 'Pharmacology',
      ncjmmStep: 'recognize_cues',
    }

    const incorrectEntry = {
      questionId: 'q2',
      correct: false,
      stem: 'What is the priority nursing action for a hypotensive patient?',
      options: [
        { id: 'A', text: 'Call the physician' },
        { id: 'B', text: 'Assess the patient' },
      ],
      selectedAnswer: 'A',
      correctAnswer: { correctOptionIds: ['B'] },
      rationale: 'Assessment should precede escalation per the nursing process.',
      topic: 'Safety',
      ncjmmStep: 'take_action',
    }

    const degradedEntry = {
      questionId: 'q3',
      correct: false,
      stem: '',
      options: [],
      selectedAnswer: '',
      correctAnswer: {},
      rationale: '',
      topic: '',
      ncjmmStep: '',
    }

    function resultsWithReview(questionReview: unknown[], overrides: Record<string, unknown> = {}) {
      return {
        correct: true,
        questionsAnswered: 75,
        currentDifficulty: 0.7,
        elapsedSeconds: 3600,
        examContinues: false,
        passPrediction: true,
        confidenceLevel: 0.95,
        totalQuestions: questionReview.length,
        correctCount: questionReview.filter((e) => (e as { correct: boolean }).correct).length,
        accuracy: 50,
        topicBreakdown: {},
        timeAnalysis: { avgTimePerQuestion: 48, totalTimeMinutes: 60, remainingMinutes: 240 },
        difficultyAnalysis: { initial: 0.5, average: 0.6, final: 0.7, trend: 'increasing' },
        questionReview,
        ...overrides,
      }
    }

    async function finishExamWithReview(questionReview: unknown[], overrides: Record<string, unknown> = {}) {
      mockStartExam.mockResolvedValue(mockExamStart)
      mockSubmitAnswer.mockResolvedValue(resultsWithReview(questionReview, overrides))

      render(<ExamSimulation />)
      fireEvent.click(screen.getByRole('button', { name: /begin exam/i }))

      await waitFor(() => {
        expect(screen.getByText('Beta blocker')).toBeInTheDocument()
      })

      fireEvent.click(screen.getByText('Beta blocker'))
      fireEvent.click(screen.getByRole('button', { name: /next/i }))

      await waitFor(() => {
        expect(screen.getByText('PASS')).toBeInTheDocument()
      })
    }

    it('shows Review Answers button only when questionReview is non-empty', async () => {
      await finishExamWithReview([correctEntry, incorrectEntry])
      expect(screen.getByRole('button', { name: /review answers/i })).toBeInTheDocument()
    })

    it('hides Review Answers button when questionReview is empty', async () => {
      await finishExamWithReview([])
      expect(screen.queryByRole('button', { name: /review answers/i })).not.toBeInTheDocument()
    })

    it('hides Review Answers button when questionReview is undefined', async () => {
      mockStartExam.mockResolvedValue(mockExamStart)
      mockSubmitAnswer.mockResolvedValue({
        correct: true,
        questionsAnswered: 75,
        currentDifficulty: 0.7,
        elapsedSeconds: 3600,
        examContinues: false,
        passPrediction: true,
        confidenceLevel: 0.95,
        totalQuestions: 75,
        correctCount: 60,
        accuracy: 80,
        topicBreakdown: {},
        timeAnalysis: { avgTimePerQuestion: 48, totalTimeMinutes: 60, remainingMinutes: 240 },
        // questionReview intentionally omitted
      })

      render(<ExamSimulation />)
      fireEvent.click(screen.getByRole('button', { name: /begin exam/i }))

      await waitFor(() => {
        expect(screen.getByText('Beta blocker')).toBeInTheDocument()
      })

      fireEvent.click(screen.getByText('Beta blocker'))
      fireEvent.click(screen.getByRole('button', { name: /next/i }))

      await waitFor(() => {
        expect(screen.getByText('PASS')).toBeInTheDocument()
      })

      expect(screen.queryByRole('button', { name: /review answers/i })).not.toBeInTheDocument()
    })

    it('opens the review screen with the correct/total header', async () => {
      await finishExamWithReview([correctEntry, incorrectEntry])

      fireEvent.click(screen.getByRole('button', { name: /review answers/i }))

      await waitFor(() => {
        expect(screen.getByText('Review Answers')).toBeInTheDocument()
      })
      expect(screen.getByText('1 / 2 correct')).toBeInTheDocument()
    })

    it('renders one review row per question entry', async () => {
      await finishExamWithReview([correctEntry, incorrectEntry])

      fireEvent.click(screen.getByRole('button', { name: /review answers/i }))

      await waitFor(() => {
        expect(screen.getByText('Review Answers')).toBeInTheDocument()
      })
      expect(screen.getByText('Question 1')).toBeInTheDocument()
      expect(screen.getByText('Question 2')).toBeInTheDocument()
    })

    it('renders a correct entry without a correct-answer or rationale section', async () => {
      await finishExamWithReview([correctEntry])
      fireEvent.click(screen.getByRole('button', { name: /review answers/i }))

      await waitFor(() => {
        expect(screen.getByText('Review Answers')).toBeInTheDocument()
      })

      expect(screen.getByLabelText('Correct')).toBeInTheDocument()
      expect(screen.getByText('What is the action of metoprolol?')).toBeInTheDocument()

      const yourAnswerLabel = screen.getByText('Your answer:')
      const row = yourAnswerLabel.closest('.review-answer-row') as HTMLElement
      expect(row.querySelector('.review-answer-value.correct')).toHaveTextContent('A. Beta blocker')

      expect(screen.queryByText('Correct answer:')).not.toBeInTheDocument()
      expect(screen.queryByText(/Rationale:/)).not.toBeInTheDocument()
      expect(screen.queryByText(correctEntry.rationale)).not.toBeInTheDocument()
    })

    it('renders an incorrect entry showing both the chosen and correct answer', async () => {
      await finishExamWithReview([incorrectEntry])
      fireEvent.click(screen.getByRole('button', { name: /review answers/i }))

      await waitFor(() => {
        expect(screen.getByText('Review Answers')).toBeInTheDocument()
      })

      expect(screen.getByLabelText('Incorrect')).toBeInTheDocument()
      expect(screen.getByText(incorrectEntry.stem)).toBeInTheDocument()

      const yourAnswerLabel = screen.getByText('Your answer:')
      const row = yourAnswerLabel.closest('.review-answer-row') as HTMLElement
      expect(row.querySelector('.review-answer-value.incorrect')).toHaveTextContent('A. Call the physician')

      expect(screen.getByText('Correct answer:')).toBeInTheDocument()
      expect(row.querySelector('.review-answer-comparison .review-answer-value.correct')).toHaveTextContent('B. Assess the patient')
    })

    it('offers a flashcard under the rationale of a miss', async () => {
      await finishExamWithReview([incorrectEntry])
      fireEvent.click(screen.getByRole('button', { name: /review answers/i }))

      await waitFor(() => {
        expect(screen.getByText('Review Answers')).toBeInTheDocument()
      })

      expect(screen.getByText('Rationale:')).toBeInTheDocument()
      expect(screen.getByText(new RegExp(incorrectEntry.rationale))).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Add to flashcard +' })).toBeInTheDocument()
    })

    it('renders the rationale for an incorrect entry', async () => {
      await finishExamWithReview([incorrectEntry])
      fireEvent.click(screen.getByRole('button', { name: /review answers/i }))

      await waitFor(() => {
        expect(screen.getByText('Review Answers')).toBeInTheDocument()
      })

      expect(screen.getByText('Rationale:')).toBeInTheDocument()
      expect(screen.getByText(new RegExp(incorrectEntry.rationale))).toBeInTheDocument()
    })

    it('maps NCJMM step keys to human-readable badge labels', async () => {
      await finishExamWithReview([incorrectEntry])
      fireEvent.click(screen.getByRole('button', { name: /review answers/i }))

      await waitFor(() => {
        expect(screen.getByText('Review Answers')).toBeInTheDocument()
      })

      expect(screen.getByText('Safety')).toBeInTheDocument()
      expect(screen.getByText('Take Action')).toBeInTheDocument()
      expect(screen.queryByText('take_action')).not.toBeInTheDocument()
    })

    it('renders fallback placeholders for a degraded entry with a missing selected answer', async () => {
      await finishExamWithReview([degradedEntry])
      fireEvent.click(screen.getByRole('button', { name: /review answers/i }))

      await waitFor(() => {
        expect(screen.getByText('Review Answers')).toBeInTheDocument()
      })

      const yourAnswerLabel = screen.getByText('Your answer:')
      const row = yourAnswerLabel.closest('.review-answer-row') as HTMLElement
      expect(row.querySelector('.review-answer-value.incorrect')).toHaveTextContent('—')
    })

    it('renders a fallback placeholder for a degraded entry with missing correct-answer options', async () => {
      await finishExamWithReview([degradedEntry])
      fireEvent.click(screen.getByRole('button', { name: /review answers/i }))

      await waitFor(() => {
        expect(screen.getByText('Review Answers')).toBeInTheDocument()
      })

      const yourAnswerLabel = screen.getByText('Your answer:')
      const row = yourAnswerLabel.closest('.review-answer-row') as HTMLElement
      expect(row.querySelector('.review-answer-comparison .review-answer-value.correct')).toHaveTextContent('—')
    })

    it('omits the stem and rationale elements for a degraded entry with empty text fields', async () => {
      await finishExamWithReview([degradedEntry])
      fireEvent.click(screen.getByRole('button', { name: /review answers/i }))

      await waitFor(() => {
        expect(screen.getByText('Review Answers')).toBeInTheDocument()
      })

      const yourAnswerLabel = screen.getByText('Your answer:')
      const row = yourAnswerLabel.closest('.review-answer-row') as HTMLElement
      expect(row.querySelector('.review-stem')).toBeNull()
      expect(row.querySelector('.review-rationale')).toBeNull()
    })

    it('omits the topic and NCJMM badges for a degraded entry with empty classification fields', async () => {
      await finishExamWithReview([degradedEntry])
      fireEvent.click(screen.getByRole('button', { name: /review answers/i }))

      await waitFor(() => {
        expect(screen.getByText('Review Answers')).toBeInTheDocument()
      })

      expect(screen.getByText('Question 1')).toBeInTheDocument()
      expect(screen.getByLabelText('Incorrect')).toBeInTheDocument()

      const yourAnswerLabel = screen.getByText('Your answer:')
      const row = yourAnswerLabel.closest('.review-answer-row') as HTMLElement
      expect(row.querySelector('.review-badge-topic')).toBeNull()
      expect(row.querySelector('.review-badge-ncjmm')).toBeNull()
    })

    it('offers a report button that sends the question without the student answer', async () => {
      const submit = vi.spyOn(api, 'submitReport').mockResolvedValue({})
      await finishExamWithReview([incorrectEntry])
      fireEvent.click(screen.getByRole('button', { name: /review answers/i }))
      fireEvent.click(await screen.findByRole('button', { name: 'Report question' }))
      fireEvent.click(screen.getByRole('radio', { name: 'Wrong rationale' }))
      fireEvent.click(screen.getByRole('button', { name: 'Submit Report' }))

      expect(await screen.findByRole('status')).toBeInTheDocument()
      const { questionId, stem, options, correctAnswer, rationale, topic, ncjmmStep } = incorrectEntry
      expect(submit).toHaveBeenCalledWith(expect.objectContaining({
        questionTopic: topic,
        questionData: { id: questionId, stem, options, correctAnswer, rationale, topic, ncjmmStep },
      }))
      submit.mockRestore()
    })

    it('has no report button for an entry without a stem', async () => {
      await finishExamWithReview([degradedEntry])
      fireEvent.click(screen.getByRole('button', { name: /review answers/i }))

      await screen.findByText('Question 1')
      expect(screen.queryByRole('button', { name: 'Report question' })).not.toBeInTheDocument()
    })

    it('navigates back to results via "Back to Results"', async () => {
      await finishExamWithReview([correctEntry, incorrectEntry])
      fireEvent.click(screen.getByRole('button', { name: /review answers/i }))

      await waitFor(() => {
        expect(screen.getByText('Review Answers')).toBeInTheDocument()
      })

      fireEvent.click(screen.getByRole('button', { name: /back to results/i }))

      await waitFor(() => {
        expect(screen.getByText('PASS')).toBeInTheDocument()
      })
      // The review screen's heading is gone (the results screen still has a "Review Answers" button)
      expect(screen.queryByRole('heading', { name: 'Review Answers' })).not.toBeInTheDocument()
      expect(screen.queryByText(/correct$/)).not.toBeInTheDocument()
    })

    it('returns to the start screen from the review screen', async () => {
      await finishExamWithReview([correctEntry, incorrectEntry])
      fireEvent.click(screen.getByRole('button', { name: /review answers/i }))

      await waitFor(() => {
        expect(screen.getByText('Review Answers')).toBeInTheDocument()
      })

      fireEvent.click(screen.getByRole('button', { name: /take another exam/i }))

      await waitFor(() => {
        expect(screen.getByText('NCLEX-RN Exam Simulation')).toBeInTheDocument()
      })
    })
  })
})

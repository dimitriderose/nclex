import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'
import { ExamSimulation } from '../../components/ExamSimulation'
import { api } from '../../services/api'

// Mock CSS import
vi.mock('../../components/ExamSimulation.css', () => ({}))
const { refreshReviewCopy } = vi.hoisted(() => ({ refreshReviewCopy: vi.fn() }))
vi.mock('../../services/review-store', () => ({ refreshReviewCopy }))

// Mock exam-api
const mockStartExam = vi.fn()
const mockSubmitAnswer = vi.fn()
const mockFinishExam = vi.fn()
const mockGetExamHistory = vi.fn()
const mockGetCurrentExam = vi.fn()
const mockGetExamState = vi.fn()

vi.mock('../../services/exam-api', () => ({
  examApi: {
    startExam: (...args: unknown[]) => mockStartExam(...args),
    submitAnswer: (...args: unknown[]) => mockSubmitAnswer(...args),
    finishExam: (...args: unknown[]) => mockFinishExam(...args),
    getExamHistory: (...args: unknown[]) => mockGetExamHistory(...args),
    getCurrentExam: (...args: unknown[]) => mockGetCurrentExam(...args),
    getExamState: (...args: unknown[]) => mockGetExamState(...args),
  },
}))

const mockExamStart = {
  sessionId: 'exam-1',
  status: 'IN_PROGRESS',
  timeLimitMinutes: 300,
  elapsedSeconds: 0,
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
    type: 'MC',
    maxQuestions: 150,
    minQuestions: 85,
  },
  totalQuestions: 150,
  currentDifficulty: 0.5,
  questionCount: null,
}

async function clickBegin() {
  const button = screen.getByRole('button', { name: /begin exam/i })
  await waitFor(() => expect(button).toBeEnabled())
  // Inside act, so that an already resolved start is applied before the test goes on.
  await act(async () => {
    fireEvent.click(button)
  })
}

/** Ends the exam through its confirmation. */
async function endExam() {
  fireEvent.click(screen.getByRole('button', { name: 'End Exam' }))
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'End Exam' }))
  })
}

/** Renders the start screen and waits for its check for an exam in progress. */
async function renderChecked() {
  await act(async () => {
    render(<ExamSimulation />)
  })
}

describe('ExamSimulation', () => {
  beforeEach(() => {
    mockStartExam.mockReset()
    mockSubmitAnswer.mockReset()
    mockFinishExam.mockReset()
    mockGetExamHistory.mockReset()
    mockGetCurrentExam.mockReset().mockResolvedValue(null)
    mockGetExamState.mockReset()
  })

  // ── Start Screen ─────────────────────────────────────────────

  it('renders start screen with exam info', async () => {
    await renderChecked()
    expect(screen.getByRole('heading', { name: 'Practice exam' })).toBeInTheDocument()
    expect(screen.getByText('Adapts to your answers, like the real NCLEX-RN. You have 5 hours.')).toBeInTheDocument()
  })

  it('has no report button during the timed exam', async () => {
    mockStartExam.mockResolvedValue(mockExamStart)
    render(<ExamSimulation />)
    await clickBegin()

    await screen.findByText(mockExamStart.currentQuestion.stem)
    expect(screen.queryByRole('button', { name: 'Report question' })).not.toBeInTheDocument()
  })

  it('renders Begin Exam button', async () => {
    await renderChecked()
    expect(screen.getByRole('button', { name: /begin exam/i })).toBeInTheDocument()
  })

  it('renders View History button', async () => {
    await renderChecked()
    expect(screen.getByRole('button', { name: /view history/i })).toBeInTheDocument()
  })

  it('starts exam on Begin Exam click', async () => {
    mockStartExam.mockResolvedValue(mockExamStart)
    render(<ExamSimulation />)

    await clickBegin()

    await waitFor(() => {
      expect(screen.getByText('What is the action of metoprolol?')).toBeInTheDocument()
    })
    expect(mockStartExam).toHaveBeenCalledOnce()
  })

  it('shows Starting... while loading', async () => {
    mockStartExam.mockReturnValue(new Promise(() => {})) // never resolves
    render(<ExamSimulation />)

    await clickBegin()
    expect(screen.getByText('Starting...')).toBeInTheDocument()
  })

  it('shows error when exam start fails', async () => {
    mockStartExam.mockRejectedValue(new Error('Server unavailable'))
    render(<ExamSimulation />)

    await clickBegin()

    await waitFor(() => {
      expect(screen.getByText('Server unavailable')).toBeInTheDocument()
    })
  })

  it('shows generic error for non-Error throws', async () => {
    mockStartExam.mockRejectedValue('some string error')
    render(<ExamSimulation />)

    await clickBegin()

    await waitFor(() => {
      expect(screen.getByText('Failed to start exam')).toBeInTheDocument()
    })
  })

  // ── Exam Screen ──────────────────────────────────────────────

  it('displays question with options after start', async () => {
    mockStartExam.mockResolvedValue(mockExamStart)
    render(<ExamSimulation />)

    await clickBegin()

    await waitFor(() => {
      expect(screen.getByText('What is the action of metoprolol?')).toBeInTheDocument()
    })

    expect(screen.getByText('Beta blocker')).toBeInTheDocument()
    expect(screen.getByText('ACE inhibitor')).toBeInTheDocument()
    expect(screen.getByText('Calcium channel blocker')).toBeInTheDocument()
    expect(screen.getByText('Diuretic')).toBeInTheDocument()
  })

  it('shows the question count, without its difficulty or topic', async () => {
    mockStartExam.mockResolvedValue(mockExamStart)
    render(<ExamSimulation />)

    await clickBegin()

    await waitFor(() => {
      expect(screen.getByText(/Question 1 of 85–150/)).toBeInTheDocument()
    })
    expect(screen.queryByText('Medium')).not.toBeInTheDocument()
    expect(document.querySelector('.question-topic')).toBeNull()
  })

  it('Next button is disabled when no answer selected', async () => {
    mockStartExam.mockResolvedValue(mockExamStart)
    render(<ExamSimulation />)

    await clickBegin()

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /next/i })).toBeDisabled()
    })
  })

  it('enables Next button when an answer is selected', async () => {
    mockStartExam.mockResolvedValue(mockExamStart)
    render(<ExamSimulation />)

    await clickBegin()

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
        type: 'MC',
        maxQuestions: 150,
        minQuestions: 85,
      },
      elapsedSeconds: 45,
      examContinues: true,
    })

    render(<ExamSimulation />)
    await clickBegin()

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
      questionsAnswered: 85,
      currentDifficulty: 0.7,
      elapsedSeconds: 3600,
      examContinues: false,
      totalQuestions: 85,
      correctCount: 60,
      accuracy: 80,
      topicBreakdown: {},
      timeAnalysis: { avgTimePerQuestion: 48, totalTimeMinutes: 60, remainingMinutes: 240 },
    })

    render(<ExamSimulation />)
    await clickBegin()

    await waitFor(() => {
      expect(screen.getByText('Beta blocker')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByText('Beta blocker'))
    fireEvent.click(screen.getByRole('button', { name: /next/i }))

    await waitFor(() => {
      expect(screen.getByText('60 of 85 right')).toBeInTheDocument()
    })
  })

  it('shows End Exam button during exam', async () => {
    mockStartExam.mockResolvedValue(mockExamStart)
    render(<ExamSimulation />)

    await clickBegin()

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /end exam/i })).toBeInTheDocument()
    })
  })

  it('shows error when answer submission fails', async () => {
    mockStartExam.mockResolvedValue(mockExamStart)
    mockSubmitAnswer.mockRejectedValue(new Error('Submission failed'))
    render(<ExamSimulation />)

    await clickBegin()

    await waitFor(() => {
      expect(screen.getByText('Beta blocker')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByText('Beta blocker'))
    fireEvent.click(screen.getByRole('button', { name: /next/i }))

    await waitFor(() => {
      expect(screen.getByText('Submission failed')).toBeInTheDocument()
    })
  })

  // ── Exam length ──────────────────────────────────────────────

  it('states the exam length on the start card and marks it on the progress bar', async () => {
    mockStartExam.mockResolvedValue(mockExamStart)
    await renderChecked()
    expect(screen.getByText(/like the real NCLEX-RN/)).toBeInTheDocument()
    expect(document.body).not.toHaveTextContent(/pass\/fail|confidence/i)

    await clickBegin()

    expect(screen.getByText('85')).toHaveStyle({ left: `${85 / 150 * 100}%` })
    expect(screen.getByText('150')).toHaveStyle({ left: '100%' })
  })

  // ── Scores ───────────────────────────────────────────────────

  describe('results show only the score', () => {
    const ended = (correctCount: number, totalQuestions: number) => ({
      sessionId: 'exam-1',
      status: 'COMPLETED',
      totalQuestions,
      correctCount,
      accuracy: 50,
      topicBreakdown: { Safety: { correct: 1, total: 2, accuracy: 50 } },
      timeAnalysis: { avgTimePerQuestion: 48, totalTimeMinutes: 60, remainingMinutes: 240 },
      questionReview: [],
      examContinues: false,
    })

    const expectNoVerdict = () => {
      expect(document.body).not.toHaveTextContent(/PASS|FAIL/)
      expect(document.body).not.toHaveTextContent(/confidence|prediction/i)
    }

    it.each([
      [48, 85, '48 of 85 right'],
      [1, 1, '1 of 1 right'],
      [0, 12, '0 of 12 right'],
      [0, 0, 'No questions answered'],
    ])('heads the results for %i right of %i with "%s"', async (correct, total, heading) => {
      mockStartExam.mockResolvedValue(mockExamStart)
      mockFinishExam.mockResolvedValue(ended(correct, total))
      render(<ExamSimulation />)
      await clickBegin()
      await endExam()

      expect(screen.getByRole('heading', { name: heading }).closest('.result-banner')).toBeInTheDocument()
      expect(screen.getByText('60m')).toBeInTheDocument()
      expect(screen.getByText('Time Used')).toBeInTheDocument()
      expect(screen.getByText('Topic Breakdown')).toBeInTheDocument()
      for (const removed of ['Questions', 'Correct', 'Accuracy', 'Difficulty Trend']) {
        expect(screen.queryByText(removed)).not.toBeInTheDocument()
      }
      expectNoVerdict()
    })

    it.each([
      [48, 85, '48 of 85 right'],
      [0, 0, 'No questions answered'],
    ])('shows %i right of %i in history as "%s"', async (correct, total, text) => {
      mockGetExamHistory.mockResolvedValue([
        { ...ended(correct, total), startedAt: '2026-01-15T10:00:00Z', completedAt: '', elapsedSeconds: 3600 },
      ])
      render(<ExamSimulation />)
      fireEvent.click(screen.getByRole('button', { name: /view history/i }))

      expect(await screen.findByText(text)).toBeInTheDocument()
      expect(screen.getByText('Completed')).toBeInTheDocument()
      expect(screen.getByText('60m')).toBeInTheDocument()
      expect(screen.getByText(new Date('2026-01-15T10:00:00Z').toLocaleDateString())).toBeInTheDocument()
      expectNoVerdict()
    })
  })

  // ── Ending the exam ──────────────────────────────────────────

  describe('ending the exam', () => {
    async function start(overrides: Record<string, unknown> = {}) {
      mockStartExam.mockResolvedValue({ ...mockExamStart, ...overrides })
      await renderChecked()
      await clickBegin()
    }

    const openPanel = () => fireEvent.click(screen.getByRole('button', { name: 'End Exam' }))

    it('fetches Review again once the exam has ended, not while it goes on', async () => {
      mockFinishExam.mockResolvedValue({ status: 'COMPLETED', totalQuestions: 0 })
      mockSubmitAnswer.mockResolvedValue({
        questionsAnswered: 1,
        elapsedSeconds: 60,
        examContinues: true,
        nextQuestion: mockExamStart.currentQuestion,
      })
      await start()
      refreshReviewCopy.mockClear()
      fireEvent.click(screen.getByText('Beta blocker'))
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Next' }))
      })
      expect(refreshReviewCopy).not.toHaveBeenCalled()

      await endExam()

      expect(refreshReviewCopy).toHaveBeenCalledOnce()
    })

    it('fetches Review again after a start, which may have ended an older exam', async () => {
      refreshReviewCopy.mockClear()
      await start()

      expect(refreshReviewCopy).toHaveBeenCalledOnce()
    })

    it('fetches Review again when a start fails, as an older exam may have been ended', async () => {
      refreshReviewCopy.mockClear()
      mockStartExam.mockRejectedValue(new Error('Lost'))
      await renderChecked()
      await clickBegin()

      expect(refreshReviewCopy).toHaveBeenCalledOnce()
    })

    it('fetches Review again when a finish fails, as the exam may have ended', async () => {
      mockFinishExam.mockRejectedValue(new Error('Lost'))
      await start()
      refreshReviewCopy.mockClear()

      await endExam()

      expect(refreshReviewCopy).toHaveBeenCalledOnce()
    })

    it('opens the results at the top', async () => {
      mockFinishExam.mockResolvedValue({
        sessionId: 'exam-1', status: 'COMPLETED', totalQuestions: 0, correctCount: 0,
        startedAt: '2026-01-01T00:00:00Z',
      })
      await start()
      document.documentElement.scrollTop = 600

      await endExam()

      expect(screen.getByRole('button', { name: 'Take Another Exam' })).toBeInTheDocument()
      expect(document.documentElement.scrollTop).toBe(0)
    })

    it('asks first, with focus on the safe choice', async () => {
      const confirm = vi.spyOn(window, 'confirm')
      await start()
      openPanel()

      expect(screen.getByRole('group')).toHaveTextContent("it can't be resumed")
      expect(screen.getByRole('group')).toHaveTextContent(
        'On the real exam, stopping before 85 questions counts as a fail.'
      )
      expect(screen.getByRole('button', { name: 'Keep Going' })).toHaveFocus()
      expect(screen.getByRole('button', { name: 'End Exam' })).toHaveClass('btn-danger')
      expect(screen.queryByRole('button', { name: 'Next' })).not.toBeInTheDocument()
      expect(mockFinishExam).not.toHaveBeenCalled()
      expect(confirm).not.toHaveBeenCalled()
      confirm.mockRestore()
    })

    it.each([
      [84, true],
      [85, false],
    ])('after %i answers, warns that stopping early is a fail: %s', async (answered, warns) => {
      mockStartExam.mockResolvedValue(mockExamStart)
      mockSubmitAnswer.mockResolvedValue({
        questionsAnswered: answered,
        elapsedSeconds: 60,
        examContinues: true,
        nextQuestion: mockExamStart.currentQuestion,
      })
      await renderChecked()
      await clickBegin()
      fireEvent.click(screen.getByText('Beta blocker'))
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Next' }))
      })
      openPanel()

      expect(screen.queryByText(/counts as a fail/) !== null).toBe(warns)
      expect(screen.getByRole('group')).toHaveTextContent("it can't be resumed")
    })

    it('keeps the selected answer and returns focus on Keep Going', async () => {
      await start()
      fireEvent.click(screen.getByText('Beta blocker'))
      openPanel()
      fireEvent.click(screen.getByRole('button', { name: 'Keep Going' }))

      expect(screen.queryByRole('group')).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'End Exam' })).toHaveFocus()
      expect(screen.getByRole('button', { name: /Beta blocker/ })).toHaveClass('selected')
      expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled()
    })

    it('shows the error and allows another try when ending fails', async () => {
      mockFinishExam.mockRejectedValueOnce(new Error('Finish failed')).mockResolvedValueOnce({
        status: 'COMPLETED',
        totalQuestions: 90,
        correctCount: 70,
      })
      await start()
      await endExam()

      expect(screen.getByRole('alert')).toHaveTextContent('Finish failed')
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'End Exam' }))
      })
      expect(screen.getByText('70 of 90 right')).toBeInTheDocument()
    })

    it('still finishes when time runs out with the panel open, and closes it for the next exam', async () => {
      mockFinishExam.mockResolvedValue({ status: 'TIMED_OUT', totalQuestions: 0 })
      mockStartExam.mockResolvedValueOnce({ ...mockExamStart, elapsedSeconds: 300 * 60 - 2 })
      await renderChecked()
      vi.useFakeTimers()
      try {
        await act(async () => {
          fireEvent.click(screen.getByRole('button', { name: 'Begin Exam' }))
        })
        openPanel()
        for (let second = 0; second < 3; second++) {
          await act(async () => {
            await vi.advanceTimersByTimeAsync(1000)
          })
        }
      } finally {
        vi.useRealTimers()
      }
      expect(mockFinishExam).toHaveBeenCalledOnce()
      expect(screen.getByRole('heading', { name: 'No questions answered' })).toBeInTheDocument()

      mockStartExam.mockResolvedValueOnce(mockExamStart)
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Take Another Exam' }))
      })
      await clickBegin()

      expect(screen.queryByRole('button', { name: 'Keep Going' })).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Next' })).toBeInTheDocument()
    })
  })

  // ── Answer saved without a next question ─────────────────────

  describe('when the next question cannot be loaded', () => {
    const state = {
      sessionId: 'exam-1',
      status: 'IN_PROGRESS',
      expired: false,
      totalQuestions: 1,
      currentDifficulty: 0.5,
      elapsedSeconds: 130,
      timeLimitMinutes: 300,
      questionCount: null,
      nextQuestion: { ...mockExamStart.currentQuestion, questionId: 'q2', stem: 'The reloaded question' },
    }

    async function answerWithoutNext() {
      mockStartExam.mockResolvedValue(mockExamStart)
      mockSubmitAnswer.mockResolvedValue({
        correct: true,
        questionsAnswered: 1,
        currentDifficulty: 0.55,
        nextQuestion: null,
        elapsedSeconds: 120,
        examContinues: true,
      })
      await renderChecked()
      await clickBegin()
      fireEvent.click(screen.getByText('Beta blocker'))
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Next' }))
      })
    }

    const retry = () => act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    })

    it('stays in the exam and says the answers are saved', async () => {
      await answerWithoutNext()

      expect(screen.getByRole('status')).toHaveTextContent(
        "The next question couldn't be loaded. Your answers so far are saved."
      )
      expect(screen.queryByText(mockExamStart.currentQuestion.stem)).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Next' })).not.toBeInTheDocument()
      expect(screen.getByText('Question 2 of 85–150')).toBeInTheDocument()
      expect(screen.getByText('4:58:00')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'End Exam' })).toBeEnabled()
    })

    it('loads the exam again, allowing another try if that fails', async () => {
      mockGetExamState.mockRejectedValueOnce(new Error('Bad gateway')).mockResolvedValueOnce(state)
      await answerWithoutNext()

      await retry()
      expect(screen.getByRole('alert')).toHaveTextContent('Bad gateway')
      await retry()

      expect(mockGetExamState).toHaveBeenLastCalledWith('exam-1')
      expect(screen.getByText('The reloaded question')).toBeInTheDocument()
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      expect(screen.getByText('4:57:50')).toBeInTheDocument()
    })

    it('shows that Try again is running', async () => {
      let respond: (value: unknown) => void = () => {}
      mockGetExamState.mockReturnValue(new Promise((resolve) => { respond = resolve }))
      await answerWithoutNext()

      await retry()
      expect(screen.getByRole('button', { name: 'Loading...' })).toBeDisabled()
      await act(async () => respond({ ...state, nextQuestion: null }))

      expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled()
    })

    it('is entered by resuming an exam with no question, and can be ended there', async () => {
      mockGetCurrentExam.mockResolvedValue({
        sessionId: 'exam-1',
        status: 'IN_PROGRESS',
        questionsAnswered: 1,
        elapsedSeconds: 130,
        timeLimitMinutes: 300,
        startedAt: '2026-01-15T10:00:00Z',
        expired: false,
        questionCount: null,
      })
      mockGetExamState.mockResolvedValue({ ...state, nextQuestion: null })
      mockFinishExam.mockResolvedValue({ status: 'COMPLETED', totalQuestions: 1, correctCount: 1 })
      await renderChecked()
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Resume Exam' }))
      })

      expect(screen.getByRole('status')).toHaveTextContent(
        "The next question couldn't be loaded. Your answers so far are saved."
      )
      expect(screen.getByText('Question 2 of 85–150')).toBeInTheDocument()
      await endExam()

      expect(mockFinishExam).toHaveBeenCalledWith('exam-1')
      expect(screen.getByRole('heading', { name: '1 of 1 right' })).toBeInTheDocument()
    })

    it('can still be ended', async () => {
      mockFinishExam.mockResolvedValue({ status: 'COMPLETED', totalQuestions: 1, correctCount: 1 })
      await answerWithoutNext()
      await endExam()

      expect(screen.getByRole('heading', { name: '1 of 1 right' })).toBeInTheDocument()
    })

    it('keeps the timer running', async () => {
      mockStartExam.mockResolvedValue(mockExamStart)
      mockSubmitAnswer.mockResolvedValue({ questionsAnswered: 1, elapsedSeconds: 120, examContinues: true })
      await renderChecked()
      vi.useFakeTimers()
      try {
        await act(async () => {
          fireEvent.click(screen.getByRole('button', { name: 'Begin Exam' }))
        })
        fireEvent.click(screen.getByText('Beta blocker'))
        await act(async () => {
          fireEvent.click(screen.getByRole('button', { name: 'Next' }))
        })
        for (let second = 0; second < 2; second++) {
          await act(async () => {
            await vi.advanceTimersByTimeAsync(1000)
          })
        }
      } finally {
        vi.useRealTimers()
      }

      expect(screen.getByText('4:57:58')).toBeInTheDocument()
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
        totalQuestions: 85,
        correctCount: 60,
        startedAt: '2026-01-15T10:00:00Z',
        completedAt: '2026-01-15T11:00:00Z',
        elapsedSeconds: 3600,
      },
    ])
    render(<ExamSimulation />)

    fireEvent.click(screen.getByRole('button', { name: /view history/i }))

    await waitFor(() => {
      expect(screen.getByText('60 of 85 right')).toBeInTheDocument()
    })
  })

  it('shows Back button in history and returns to start', async () => {
    mockGetExamHistory.mockResolvedValue([])
    render(<ExamSimulation />)

    fireEvent.click(screen.getByRole('button', { name: /view history/i }))

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /back/i })).toBeInTheDocument()
    })

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /back/i }))
    })
    expect(screen.getByRole('heading', { name: 'Practice exam' })).toBeInTheDocument()
  })

  it('handles history load error', async () => {
    mockGetExamHistory.mockRejectedValue(new Error('History load failed'))
    render(<ExamSimulation />)

    fireEvent.click(screen.getByRole('button', { name: /view history/i }))

    await waitFor(() => {
      expect(screen.getByText('History load failed')).toBeInTheDocument()
    })
  })

  describe('View History while something is loading', () => {
    const historyButton = () => screen.getByRole('button', { name: 'View History' })
    const pending = () => new Promise(() => {})
    const inProgress = {
      sessionId: 'exam-1', questionsAnswered: 3, timeLimitMinutes: 300, elapsedSeconds: 60, expired: false,
    }

    it.each([
      ['Begin Exam', null, mockStartExam, ['Begin Exam']],
      ['Resume Exam', inProgress, mockGetExamState, ['Resume Exam']],
      ['See Results', { ...inProgress, expired: true }, mockFinishExam, ['See Results']],
      ['Start a New Exam on an expired one', { ...inProgress, expired: true }, mockStartExam, ['Start a New Exam']],
    ])('is disabled after %s', async (_, exam, request, clicks) => {
      mockGetCurrentExam.mockResolvedValue(exam)
      request.mockReturnValue(pending())
      await renderChecked()
      expect(historyButton()).toBeEnabled()

      for (const name of clicks) fireEvent.click(screen.getByRole('button', { name }))

      expect(historyButton()).toBeDisabled()
      fireEvent.click(historyButton())
      expect(mockGetExamHistory).not.toHaveBeenCalled()
    })

    it('can be used again once the request fails', async () => {
      mockStartExam.mockRejectedValue(new Error('No luck'))
      await renderChecked()
      await clickBegin()

      expect(screen.getByRole('alert')).toHaveTextContent('No luck')
      expect(historyButton()).toBeEnabled()
    })

    it('asks for the history only once from the results screen', async () => {
      mockGetCurrentExam.mockResolvedValue({ ...inProgress, expired: true })
      mockFinishExam.mockResolvedValue({ status: 'COMPLETED', correctCount: 8, totalQuestions: 12 })
      mockGetExamHistory.mockReturnValue(pending())
      await renderChecked()
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'See Results' }))
      })

      fireEvent.click(historyButton())

      expect(historyButton()).toBeDisabled()
      fireEvent.click(historyButton())
      expect(mockGetExamHistory).toHaveBeenCalledTimes(1)
    })
  })

  // ── Results Screen ───────────────────────────────────────────

  describe('reopening a past exam', () => {
    const item = (sessionId: string, status: string, startedAt: string) => ({
      sessionId, status, startedAt, completedAt: startedAt, totalQuestions: 90, correctCount: 60,
      elapsedSeconds: 3600,
    })
    const STARTED = '2026-11-05T15:00:00Z'
    const results = {
      sessionId: 'done', status: 'COMPLETED', totalQuestions: 90,
      correctCount: 60, accuracy: 66.7, topicBreakdown: {}, elapsedSeconds: 3600, timeLimitMinutes: 300,
      timeAnalysis: { avgTimePerQuestion: 40, totalTimeMinutes: 60, remainingMinutes: 240 },
      difficultyAnalysis: { initial: 0.5, average: 0.5, final: 0.6, trend: 'increasing' },
      startedAt: STARTED, completedAt: STARTED, examContinues: false, currentDifficulty: 0.6,
      questionReview: [{
        questionId: 'q1', correct: true, stem: 'Past stem', options: [], type: 'MC',
      selectedAnswers: ['A'],
        correctAnswer: { correctOptionIds: ['A'] }, rationale: '', topic: 'T', ncjmmStep: 'take_action',
      }],
    }
    const viewButtons = () => screen.queryAllByRole('button', { name: /view results/i })
    const onDate = `Taken on ${new Date(STARTED).toLocaleDateString()}`

    async function openHistory(...items: ReturnType<typeof item>[]) {
      mockGetExamHistory.mockResolvedValue(items)
      await renderChecked()
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /view history/i }))
      })
    }

    const click = async (element: HTMLElement) => {
      await act(async () => {
        fireEvent.click(element)
      })
    }

    it('is offered for completed and timed out exams only, named by date', async () => {
      await openHistory(
        item('done', 'COMPLETED', STARTED),
        item('late', 'TIMED_OUT', '2026-10-01T15:00:00Z'),
        item('gone', 'ABANDONED', STARTED),
        item('open', 'IN_PROGRESS', STARTED)
      )
      expect(viewButtons()).toHaveLength(2)
      expect(viewButtons()[0]).toHaveAccessibleName(`View Results for exam on ${new Date(STARTED).toLocaleString()}`)
    })

    it('opens the results, with the date and the answer review', async () => {
      mockGetExamState.mockResolvedValue(results)
      await openHistory(item('done', 'COMPLETED', STARTED))
      await click(viewButtons()[0])

      expect(mockGetExamState).toHaveBeenCalledWith('done')
      expect(screen.getByRole('heading', { name: '60 of 90 right' })).toBeInTheDocument()
      expect(document.body).not.toHaveTextContent(/PASS|FAIL|prediction|confidence/i)
      expect(screen.getByText(onDate)).toBeInTheDocument()
      await click(screen.getByRole('button', { name: 'Review Answers' }))
      expect(screen.getByText('Past stem')).toBeInTheDocument()
    })

    it('says when the results cannot be loaded, and clears that on Back', async () => {
      mockGetExamState.mockRejectedValue('nope')
      await openHistory(item('done', 'COMPLETED', STARTED))
      await click(viewButtons()[0])

      expect(screen.getByRole('alert')).toHaveTextContent('Failed to load results')
      expect(viewButtons()[0]).toBeEnabled()
      await click(screen.getByRole('button', { name: 'Back' }))
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })

    it('stays on the start screen if the student goes back while it loads', async () => {
      let answer: (value: unknown) => void = () => {}
      mockGetExamState.mockReturnValue(new Promise((resolve) => { answer = resolve }))
      await openHistory(item('done', 'COMPLETED', STARTED), item('late', 'TIMED_OUT', STARTED))
      await click(viewButtons()[0])
      viewButtons().forEach((button) => expect(button).toBeDisabled())

      await click(screen.getByRole('button', { name: 'Back' }))
      expect(screen.getByRole('button', { name: /begin exam/i })).toBeEnabled()
      await act(async () => answer(results))

      expect(screen.getByRole('button', { name: /begin exam/i })).toBeInTheDocument()
      expect(screen.queryByText(onDate)).not.toBeInTheDocument()
    })

    it('stays on the start screen if the student takes another exam while history loads', async () => {
      mockGetExamState.mockResolvedValue(results)
      await openHistory(item('done', 'COMPLETED', STARTED))
      await click(viewButtons()[0])
      let answer: (value: unknown) => void = () => {}
      mockGetExamHistory.mockReturnValue(new Promise((resolve) => { answer = resolve }))
      await click(screen.getByRole('button', { name: 'View History' }))

      await click(screen.getByRole('button', { name: 'Take Another Exam' }))
      expect(screen.getByRole('button', { name: /begin exam/i })).toBeEnabled()
      await act(async () => answer([item('done', 'COMPLETED', STARTED)]))

      expect(screen.getByRole('button', { name: /begin exam/i })).toBeInTheDocument()
      expect(screen.queryByRole('heading', { name: 'Exam History' })).not.toBeInTheDocument()
    })
  })

  it('shows Take Another Exam button on results', async () => {
    mockStartExam.mockResolvedValue(mockExamStart)
    mockSubmitAnswer.mockResolvedValue({
      correct: true,
      questionsAnswered: 85,
      currentDifficulty: 0.7,
      elapsedSeconds: 3600,
      examContinues: false,
      totalQuestions: 85,
      correctCount: 30,
      accuracy: 40,
      topicBreakdown: {},
      timeAnalysis: { avgTimePerQuestion: 48, totalTimeMinutes: 60, remainingMinutes: 240 },
    })

    render(<ExamSimulation />)
    await clickBegin()

    await waitFor(() => {
      expect(screen.getByText('Beta blocker')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByText('Beta blocker'))
    fireEvent.click(screen.getByRole('button', { name: /next/i }))

    await waitFor(() => {
      expect(screen.getByText('30 of 85 right')).toBeInTheDocument()
    })

    expect(screen.getByRole('button', { name: /take another exam/i })).toBeInTheDocument()
  })

  it.each([
    ['shows', { 'Management of Care': { correct: 1, total: 2, accuracy: 50 } }, 1],
    ['hides', {}, 0],
  ])('%s the topic breakdown depending on whether it has topics', async (_, topicBreakdown, count) => {
    mockStartExam.mockResolvedValue(mockExamStart)
    mockFinishExam.mockResolvedValue({ ...mockExamStart, status: 'COMPLETED', correctCount: 60, topicBreakdown })
    render(<ExamSimulation />)
    await clickBegin()
    await screen.findByRole('button', { name: 'End Exam' })
    await endExam()

    await screen.findByText('60 of 150 right')
    expect(screen.queryAllByText('Topic Breakdown')).toHaveLength(count)
    expect(screen.queryAllByText('Management of Care')).toHaveLength(count)
  })

  it('lists each topic with its score, in the order received', async () => {
    const topicBreakdown = {
      'Pharmacological and Parenteral Therapies': { correct: 10, total: 17, accuracy: 58.8 },
      'Management of Care': { correct: 0, total: 1, accuracy: 0 },
    }
    mockStartExam.mockResolvedValue(mockExamStart)
    mockFinishExam.mockResolvedValue({ ...mockExamStart, status: 'COMPLETED', correctCount: 10, topicBreakdown })
    render(<ExamSimulation />)
    await clickBegin()
    await endExam()

    const heading = await screen.findByRole('heading', { name: 'Topic Breakdown' })
    const rows = [...heading.parentElement!.children].slice(1)
    expect(rows.map((row) => [...row.children].map((cell) => cell.textContent))).toEqual([
      ['Pharmacological and Parenteral Therapies', '10 of 17 right'],
      ['Management of Care', '0 of 1 right'],
    ])
    expect(heading.parentElement).not.toHaveTextContent(/%|Qs/)
  })

  it('says "No questions" for a topic the exam never reached', async () => {
    const topicBreakdown = {
      'Management of Care': { correct: 0, total: 2, accuracy: 0 },
      'Basic Care and Comfort': { correct: 0, total: 0, accuracy: 0 },
    }
    mockStartExam.mockResolvedValue(mockExamStart)
    mockFinishExam.mockResolvedValue({ ...mockExamStart, status: 'COMPLETED', correctCount: 0, topicBreakdown })
    render(<ExamSimulation />)
    await clickBegin()
    await endExam()

    const empty = await screen.findByText('No questions')
    expect(empty).toHaveClass('exam-topic-empty')
    expect(empty.parentElement).toHaveTextContent('Basic Care and Comfort')
    expect(screen.getByText('0 of 2 right')).not.toHaveClass('exam-topic-empty')
    expect(screen.queryByText('No questions answered')).not.toBeInTheDocument()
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
      type: 'MC',
      selectedAnswers: ['A'],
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
      type: 'MC',
      selectedAnswers: ['A'],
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
      type: '',
      selectedAnswers: [],
      correctAnswer: {},
      rationale: '',
      topic: '',
      ncjmmStep: '',
    }

    function resultsWithReview(questionReview: unknown[], overrides: Record<string, unknown> = {}) {
      return {
        correct: true,
        questionsAnswered: 85,
        currentDifficulty: 0.7,
        elapsedSeconds: 3600,
        examContinues: false,
        totalQuestions: questionReview.length,
        correctCount: questionReview.filter((e) => (e as { correct: boolean }).correct).length,
        accuracy: 50,
        topicBreakdown: {},
        timeAnalysis: { avgTimePerQuestion: 48, totalTimeMinutes: 60, remainingMinutes: 240 },
        questionReview,
        ...overrides,
      }
    }

    async function finishExamWithReview(questionReview: unknown[], overrides: Record<string, unknown> = {}) {
      mockStartExam.mockResolvedValue(mockExamStart)
      mockSubmitAnswer.mockResolvedValue(resultsWithReview(questionReview, overrides))

      render(<ExamSimulation />)
      await clickBegin()

      await waitFor(() => {
        expect(screen.getByText('Beta blocker')).toBeInTheDocument()
      })

      fireEvent.click(screen.getByText('Beta blocker'))
      fireEvent.click(screen.getByRole('button', { name: /next/i }))

      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'Take Another Exam' })).toBeInTheDocument()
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
        questionsAnswered: 85,
        currentDifficulty: 0.7,
        elapsedSeconds: 3600,
        examContinues: false,
        totalQuestions: 85,
        correctCount: 60,
        accuracy: 80,
        topicBreakdown: {},
        timeAnalysis: { avgTimePerQuestion: 48, totalTimeMinutes: 60, remainingMinutes: 240 },
        // questionReview intentionally omitted
      })

      render(<ExamSimulation />)
      await clickBegin()

      await waitFor(() => {
        expect(screen.getByText('Beta blocker')).toBeInTheDocument()
      })

      fireEvent.click(screen.getByText('Beta blocker'))
      fireEvent.click(screen.getByRole('button', { name: /next/i }))

      await waitFor(() => {
        expect(screen.getByText('60 of 85 right')).toBeInTheDocument()
      })

      expect(screen.queryByRole('button', { name: /review answers/i })).not.toBeInTheDocument()
    })

    it('opens the review screen with the correct/total header', async () => {
      await finishExamWithReview([correctEntry, incorrectEntry])

      fireEvent.click(screen.getByRole('button', { name: /review answers/i }))

      await waitFor(() => {
        expect(screen.getByText('Review Answers')).toBeInTheDocument()
      })
      expect(screen.getByText('1 of 2 right')).toBeInTheDocument()
    })

    const pickBoxes = () => [...document.querySelectorAll('.review-pick')].map((box) => box.textContent)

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

      expect(pickBoxes()).toEqual(['You pickedBeta blocker'])

      expect(screen.queryByText('Right answer')).not.toBeInTheDocument()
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

      expect(pickBoxes()).toEqual(['Wrong pickCall the physician', 'Right answerAssess the patient'])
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
      // An older server sends no difficulty.
      expect(document.querySelector('.review-badge-difficulty')).toBeNull()
    })

    it('shows the difficulty of a reviewed question as a plain word', async () => {
      await finishExamWithReview([{ ...incorrectEntry, difficulty: 'hard' as const }])
      fireEvent.click(screen.getByRole('button', { name: /review answers/i }))

      expect(await screen.findByText('Hard')).toHaveClass('review-badge-difficulty')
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
        questionData: { id: questionId, stem, options, correctAnswer, rationale, topic, ncjmmStep, type: 'mc' },
      }))
      submit.mockRestore()
    })

    it('has no report button for an entry without a stem', async () => {
      await finishExamWithReview([degradedEntry])
      fireEvent.click(screen.getByRole('button', { name: /review answers/i }))

      await screen.findByText('Question 1')
      expect(screen.queryByRole('button', { name: 'Report question' })).not.toBeInTheDocument()
    })

    it('shows no answer, rationale or buttons for a withdrawn question', async () => {
      await finishExamWithReview([{ ...incorrectEntry, notice: 'WITHDRAWN', correctAnswer: {}, rationale: '' }])
      fireEvent.click(screen.getByRole('button', { name: /review answers/i }))

      expect(await screen.findByText('This question was withdrawn after a report. Ignore its marking.')).toBeInTheDocument()
      expect(screen.queryByText('Correct answer:')).not.toBeInTheDocument()
      expect(screen.queryByText('Rationale:')).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /flashcard|report question/i })).not.toBeInTheDocument()
    })

    it.each([true, false])('shows the current answer of a corrected question marked %s', async (correct) => {
      await finishExamWithReview([{ ...incorrectEntry, correct, notice: 'CORRECTED' }])
      fireEvent.click(screen.getByRole('button', { name: /review answers/i }))

      expect(await screen.findByText(/corrected after you answered/)).toBeInTheDocument()
      expect(screen.getByText('Right answer')).toBeInTheDocument()
      expect(screen.getByText('Rationale:').parentElement).toHaveTextContent(incorrectEntry.rationale)
    })

    it('navigates back to results via "Back to Results"', async () => {
      await finishExamWithReview([correctEntry, incorrectEntry])
      fireEvent.click(screen.getByRole('button', { name: /review answers/i }))

      await waitFor(() => {
        expect(screen.getByText('Review Answers')).toBeInTheDocument()
      })

      fireEvent.click(screen.getByRole('button', { name: /back to results/i }))

      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'Take Another Exam' })).toBeInTheDocument()
      })
      // The review screen's heading is gone (the results screen still has a "Review Answers" button)
      expect(screen.queryByRole('heading', { name: 'Review Answers' })).not.toBeInTheDocument()
      expect(screen.queryByText('Question 1')).not.toBeInTheDocument()
    })

    it('returns to the start screen from the review screen', async () => {
      await finishExamWithReview([correctEntry, incorrectEntry])
      fireEvent.click(screen.getByRole('button', { name: /review answers/i }))

      await waitFor(() => {
        expect(screen.getByText('Review Answers')).toBeInTheDocument()
      })

      fireEvent.click(screen.getByRole('button', { name: /take another exam/i }))

      await waitFor(() => {
        expect(screen.getByRole('heading', { name: 'Practice exam' })).toBeInTheDocument()
      })
    })
  })

  // ── Resuming an exam ─────────────────────────────────────────

  describe('resuming an exam', () => {
    const current = {
      sessionId: 'exam-1',
      status: 'IN_PROGRESS',
      questionsAnswered: 12,
      elapsedSeconds: 3600,
      timeLimitMinutes: 300,
      startedAt: '2026-01-15T10:00:00Z',
      expired: false,
    }

    const question = (id: string, stem: string) => ({ ...mockExamStart.currentQuestion, questionId: id, stem })

    const liveState = (overrides: Record<string, unknown> = {}) => ({
      sessionId: 'exam-1',
      status: 'IN_PROGRESS',
      expired: false,
      totalQuestions: 12,
      correctCount: 8,
      currentDifficulty: 0.6,
      elapsedSeconds: 3600,
      timeLimitMinutes: 300,
      startedAt: '2026-01-15T10:00:00Z',
      nextQuestion: question('q13', 'The thirteenth question'),
      ...overrides,
    })

    const results = (overrides: Record<string, unknown> = {}) => ({
      sessionId: 'exam-1',
      status: 'TIMED_OUT',
      totalQuestions: 12,
      correctCount: 8,
      accuracy: 66,
      topicBreakdown: {},
      questionReview: [],
      examContinues: false,
      ...overrides,
    })

    const conflict = () => Object.assign(new Error('That question is no longer the current one'), { status: 409 })

    async function resume() {
      mockGetCurrentExam.mockResolvedValue(current)
      await renderChecked()
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Resume Exam' }))
      })
    }

    async function answer() {
      fireEvent.click(screen.getByText('Beta blocker'))
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /next/i }))
      })
    }

    it('does not let Begin Exam be clicked while checking', () => {
      mockGetCurrentExam.mockReturnValue(new Promise(() => {}))
      render(<ExamSimulation />)

      expect(screen.getByRole('button', { name: 'Begin Exam' })).toBeDisabled()
      expect(screen.getByRole('status')).toHaveTextContent('Checking for an exam in progress')
    })

    it('offers to try again instead of Begin Exam when the check fails', async () => {
      mockGetCurrentExam.mockRejectedValueOnce(new Error('You are offline'))
      render(<ExamSimulation />)

      expect(await screen.findByRole('alert')).toHaveTextContent('You are offline')
      expect(screen.queryByRole('button', { name: 'Begin Exam' })).not.toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
      await waitFor(() => expect(screen.getByRole('button', { name: 'Begin Exam' })).toBeEnabled())
    })

    it('shows the exam in progress with its count and remaining time', async () => {
      mockGetCurrentExam.mockResolvedValue(current)
      render(<ExamSimulation />)

      expect(await screen.findByText('You have an exam in progress')).toBeInTheDocument()
      expect(screen.getByText(/Questions answered: 12\. Time left: 4h 0m\./)).toHaveTextContent('clock keeps running')
      expect(screen.queryByRole('button', { name: 'Begin Exam' })).not.toBeInTheDocument()
    })

    it('restores the question, count and time on resume', async () => {
      mockGetExamState.mockResolvedValue(liveState())
      await resume()

      expect(await screen.findByText('The thirteenth question')).toBeInTheDocument()
      expect(mockGetExamState).toHaveBeenCalledWith('exam-1')
      expect(screen.getByText(/Question 13 of/)).toBeInTheDocument()
      expect(screen.getByText('4:00:00')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /next/i })).toBeDisabled()
      expect(mockStartExam).not.toHaveBeenCalled()
    })

    it('stays on the start screen when resuming fails', async () => {
      mockGetExamState.mockRejectedValue(new Error('Could not load'))
      await resume()

      expect(await screen.findByText('Could not load')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Resume Exam' })).toBeEnabled()
    })

    it('finishes an exam that expired before it was resumed', async () => {
      mockGetExamState.mockResolvedValue(liveState({ expired: true, nextQuestion: undefined }))
      mockFinishExam.mockResolvedValue(results())
      await resume()

      expect(await screen.findByText('8 of 12 right')).toBeInTheDocument()
      expect(mockFinishExam).toHaveBeenCalledWith('exam-1')
    })

    it('shows the results of an exam that was finished elsewhere', async () => {
      mockGetExamState.mockResolvedValue(results({ status: 'COMPLETED' }))
      await resume()

      expect(await screen.findByText('8 of 12 right')).toBeInTheDocument()
      expect(mockFinishExam).not.toHaveBeenCalled()
    })

    it('returns to the start screen if the exam was abandoned', async () => {
      mockGetExamState.mockResolvedValue(results({ status: 'ABANDONED' }))
      await resume()

      expect(await screen.findByRole('alert')).toHaveTextContent("can't be resumed")
      expect(mockGetCurrentExam).toHaveBeenCalledTimes(2)
    })

    it('asks before ending a live exam, and keeps focus on the choice', async () => {
      mockGetCurrentExam.mockResolvedValue(current)
      mockStartExam.mockResolvedValue(mockExamStart)
      render(<ExamSimulation />)

      fireEvent.click(await screen.findByRole('button', { name: 'Start a New Exam' }))
      expect(screen.getByText(/ends the current one/)).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Keep Current Exam' })).toHaveFocus()
      expect(mockStartExam).not.toHaveBeenCalled()

      fireEvent.click(screen.getByRole('button', { name: 'Keep Current Exam' }))
      expect(screen.getByRole('button', { name: 'Start a New Exam' })).toHaveFocus()

      fireEvent.click(screen.getByRole('button', { name: 'Start a New Exam' }))
      fireEvent.click(screen.getByRole('button', { name: 'End It and Start New' }))
      expect(await screen.findByText(mockExamStart.currentQuestion.stem)).toBeInTheDocument()
    })

    it('checks again after a failed start', async () => {
      mockStartExam.mockRejectedValue(new Error('Server unavailable'))
      render(<ExamSimulation />)
      mockGetCurrentExam.mockResolvedValue(current)

      await clickBegin()

      expect(await screen.findByRole('button', { name: 'Resume Exam' })).toBeInTheDocument()
      expect(screen.getByText('Server unavailable')).toBeInTheDocument()
    })

    it('offers the results of an expired exam', async () => {
      mockGetCurrentExam.mockResolvedValue({ ...current, expired: true })
      mockFinishExam.mockResolvedValue(results())
      render(<ExamSimulation />)

      expect(await screen.findByText('Time ran out on your last exam')).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'See Results' }))

      expect(await screen.findByText('8 of 12 right')).toBeInTheDocument()
      expect(mockFinishExam).toHaveBeenCalledWith('exam-1')
    })

    it('starts a new exam over an expired one without asking', async () => {
      mockGetCurrentExam.mockResolvedValue({ ...current, expired: true })
      mockStartExam.mockResolvedValue(mockExamStart)
      render(<ExamSimulation />)

      fireEvent.click(await screen.findByRole('button', { name: 'Start a New Exam' }))

      expect(await screen.findByText(mockExamStart.currentQuestion.stem)).toBeInTheDocument()
    })

    it('does not carry a selected answer into another exam', async () => {
      mockStartExam.mockResolvedValue(mockExamStart)
      mockFinishExam.mockResolvedValue(results({ status: 'COMPLETED' }))
      render(<ExamSimulation />)
      await clickBegin()
      fireEvent.click(await screen.findByText('Beta blocker'))
      await endExam()
      fireEvent.click(await screen.findByRole('button', { name: /take another exam/i }))

      await clickBegin()

      await screen.findByText(mockExamStart.currentQuestion.stem)
      expect(screen.getByRole('button', { name: /next/i })).toBeDisabled()
    })

    it('says an answer was already saved after a conflict that advanced the exam', async () => {
      mockGetExamState
        .mockResolvedValueOnce(liveState())
        .mockResolvedValueOnce(liveState({ totalQuestions: 13, nextQuestion: question('q14', 'The fourteenth') }))
      mockSubmitAnswer.mockRejectedValue(conflict())
      await resume()
      await screen.findByText('The thirteenth question')

      await answer()

      expect(await screen.findByText('The fourteenth')).toBeInTheDocument()
      expect(screen.getByRole('status')).toHaveTextContent(
        "An answer to that question was already saved. You're now on question 14."
      )
      expect(screen.getByRole('button', { name: /next/i })).toBeDisabled()
    })

    it('does not claim the answer was saved when the count did not move', async () => {
      mockGetExamState
        .mockResolvedValueOnce(liveState())
        .mockResolvedValueOnce(liveState({ nextQuestion: question('other', 'A different question') }))
      mockSubmitAnswer.mockRejectedValue(conflict())
      await resume()
      await screen.findByText('The thirteenth question')

      await answer()

      expect(await screen.findByRole('status')).toHaveTextContent("Your answer was not saved. You're now on question 13.")
    })

    it('shows results when the conflict was because the exam ended', async () => {
      mockGetExamState.mockResolvedValueOnce(liveState()).mockResolvedValueOnce(results({ status: 'COMPLETED' }))
      mockSubmitAnswer.mockRejectedValue(conflict())
      await resume()
      await screen.findByText('The thirteenth question')

      await answer()

      expect(await screen.findByText('8 of 12 right')).toBeInTheDocument()
    })

    it('keeps the selection if reloading after a conflict fails', async () => {
      mockGetExamState.mockResolvedValueOnce(liveState()).mockRejectedValueOnce(new Error('Still offline'))
      mockSubmitAnswer.mockRejectedValue(conflict())
      await resume()
      await screen.findByText('The thirteenth question')

      await answer()

      expect(await screen.findByRole('alert')).toHaveTextContent('Still offline')
      expect(screen.getByRole('button', { name: /next/i })).toBeEnabled()
    })

    it('finishes once when the time runs out', async () => {
      mockGetExamState.mockResolvedValue(liveState({ elapsedSeconds: 300 * 60 - 2 }))
      mockFinishExam.mockRejectedValue(new Error('Finish failed'))
      mockGetCurrentExam.mockResolvedValue(current)
      render(<ExamSimulation />)
      const resumeButton = await screen.findByRole('button', { name: 'Resume Exam' })

      vi.useFakeTimers()
      try {
        await act(async () => {
          fireEvent.click(resumeButton)
        })
        for (let second = 0; second < 6; second++) {
          await act(async () => {
            await vi.advanceTimersByTimeAsync(1000)
          })
        }
      } finally {
        vi.useRealTimers()
      }

      expect(mockFinishExam).toHaveBeenCalledOnce()
      expect(screen.getByText('Finish failed')).toBeInTheDocument()
    })

    it('keeps the timer running when ending the exam fails', async () => {
      mockGetExamState.mockResolvedValue(liveState())
      mockFinishExam.mockRejectedValue(new Error('Finish failed'))
      mockGetCurrentExam.mockResolvedValue(current)
      render(<ExamSimulation />)
      const resumeButton = await screen.findByRole('button', { name: 'Resume Exam' })

      vi.useFakeTimers()
      try {
        await act(async () => {
          fireEvent.click(resumeButton)
        })
        await endExam()
        await act(async () => {
          await vi.advanceTimersByTimeAsync(2000)
        })
      } finally {
        vi.useRealTimers()
      }

      expect(screen.getByText('3:59:58')).toBeInTheDocument()
    })

    it.each([
      ['IN_PROGRESS', 'In progress'],
      ['ABANDONED', 'Abandoned'],
      ['TIMED_OUT', 'Timed out'],
    ])('labels a %s exam in history', async (status, label) => {
      mockGetExamHistory.mockResolvedValue([
        {
          sessionId: 's1',
          status,
          totalQuestions: 3,
          correctCount: 1,
          startedAt: '2026-01-15T10:00:00Z',
          completedAt: '',
          elapsedSeconds: 60,
        },
      ])
      render(<ExamSimulation />)
      fireEvent.click(screen.getByRole('button', { name: /view history/i }))

      expect(await screen.findByText(label)).toBeInTheDocument()
      expect(screen.getByText('1 of 3 right')).toBeInTheDocument()
      expect(document.body).not.toHaveTextContent(/PASS|FAIL/)
    })
  })

  it('starts the timer from the elapsed time the server reports', async () => {
    mockStartExam.mockResolvedValue({ ...mockExamStart, elapsedSeconds: 110 })
    render(<ExamSimulation />)

    await clickBegin()

    expect(screen.getByText('4:58:10')).toBeInTheDocument()
  })

  // ── Late responses ───────────────────────────────────────────

  describe('when the time runs out with an answer in flight', () => {
    const limit = 300 * 60

    const results = {
      sessionId: 'exam-1',
      status: 'TIMED_OUT',
      totalQuestions: 12,
      correctCount: 8,
      accuracy: 66,
      topicBreakdown: {},
      questionReview: [],
      examContinues: false,
    }

    const nextAnswer = {
      correct: true,
      questionsAnswered: 13,
      currentDifficulty: 0.6,
      elapsedSeconds: 60,
      examContinues: true,
      nextQuestion: { ...mockExamStart.currentQuestion, questionId: 'old-2', stem: 'Late old question' },
    }

    const secondExam = {
      ...mockExamStart,
      sessionId: 'exam-2',
      currentQuestion: { ...mockExamStart.currentQuestion, questionId: 'new-1', stem: 'New exam question' },
    }

    function deferred() {
      let resolve!: (value: unknown) => void
      let reject!: (reason: unknown) => void
      const promise = new Promise<unknown>((res, rej) => {
        resolve = res
        reject = rej
      })
      return { promise, resolve, reject }
    }

    const conflict = () => Object.assign(new Error('Exam is not in progress'), { status: 409 })

    async function click(name: string | RegExp) {
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name }))
      })
    }

    async function submit() {
      fireEvent.click(screen.getByText('Beta blocker'))
      await click(/next/i)
    }

    /** Starts an exam, submits an answer and lets the clock run out before it returns. */
    async function timeOutDuringAnswer() {
      const answer = deferred()
      mockStartExam.mockResolvedValueOnce({ ...mockExamStart, elapsedSeconds: limit - 2 })
      mockSubmitAnswer.mockReturnValueOnce(answer.promise)
      await renderChecked()
      vi.useFakeTimers()
      try {
        await click('Begin Exam')
        await submit()
        for (let second = 0; second < 3; second++) {
          await act(async () => {
            await vi.advanceTimersByTimeAsync(1000)
          })
        }
      } finally {
        vi.useRealTimers()
      }
      return answer
    }

    async function startSecondExam() {
      mockStartExam.mockResolvedValueOnce(secondExam)
      await click('Take Another Exam')
      await click('Begin Exam')
    }

    const lateResponses: [string, (answer: ReturnType<typeof deferred>) => void][] = [
      ['next question', (answer) => answer.resolve(nextAnswer)],
      ['results', (answer) => answer.resolve({ ...results, correctCount: 0 })],
      ['error', (answer) => answer.reject(new Error('Late failure'))],
      ['conflict', (answer) => answer.reject(conflict())],
    ]

    it.each(lateResponses)('ignores a late %s while the results are shown', async (_, respond) => {
      mockFinishExam.mockResolvedValue(results)
      const answer = await timeOutDuringAnswer()

      await act(async () => respond(answer))

      expect(screen.getByText('8 of 12 right')).toBeInTheDocument()
      expect(screen.queryByText('Late failure')).not.toBeInTheDocument()
      expect(mockGetExamState).not.toHaveBeenCalled()
    })

    it.each(lateResponses)('keeps a late %s out of the next exam', async (_, respond) => {
      mockFinishExam.mockResolvedValue(results)
      const answer = await timeOutDuringAnswer()
      await startSecondExam()

      await act(async () => respond(answer))

      expect(screen.getByText('New exam question')).toBeInTheDocument()
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      expect(mockGetExamState).not.toHaveBeenCalled()
      fireEvent.click(screen.getByText('Beta blocker'))
      expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled()
    })

    it('does not clear the loading state of the next exam', async () => {
      mockFinishExam.mockResolvedValue(results)
      const answer = await timeOutDuringAnswer()
      await startSecondExam()
      mockSubmitAnswer.mockReturnValueOnce(new Promise(() => {}))
      await submit()

      await act(async () => answer.resolve(nextAnswer))

      expect(screen.getByRole('button', { name: 'Submitting...' })).toBeDisabled()
    })

    it('ignores a late finish after the answer already ended the exam', async () => {
      const finish = deferred()
      mockFinishExam.mockReturnValue(finish.promise)
      const answer = await timeOutDuringAnswer()
      await act(async () => answer.resolve(results))
      await startSecondExam()

      await act(async () => finish.resolve(results))

      expect(screen.getByText('New exam question')).toBeInTheDocument()
    })

    it('stays loading until the finish returns when the answer returns first', async () => {
      const finish = deferred()
      mockFinishExam.mockReturnValue(finish.promise)
      const answer = await timeOutDuringAnswer()

      await act(async () => answer.resolve(nextAnswer))
      expect(screen.getByRole('button', { name: 'End Exam' })).toBeDisabled()

      await act(async () => finish.reject(new Error('Finish failed')))
      expect(screen.getByRole('button', { name: 'End Exam' })).toBeEnabled()
    })

    it('ignores a reload after a conflict that returns once the next exam started', async () => {
      const finish = deferred()
      const state = deferred()
      mockFinishExam.mockReturnValue(finish.promise)
      mockGetExamState.mockReturnValue(state.promise)
      const answer = await timeOutDuringAnswer()
      await act(async () => answer.reject(conflict()))
      await act(async () => finish.resolve(results))
      await startSecondExam()

      await act(async () => state.resolve(results))

      expect(screen.getByText('New exam question')).toBeInTheDocument()
    })
  })

  // ── Choosing a length ────────────────────────────────────────

  describe('choosing the exam length', () => {
    const inProgress = {
      sessionId: 'exam-1', status: 'IN_PROGRESS', questionsAnswered: 11, timeLimitMinutes: 300,
      elapsedSeconds: 60, startedAt: '2026-01-15T10:00:00Z', expired: false, questionCount: 100,
    }
    const choice = (name: string) => screen.getByRole('radio', { name })
    const start = (name: string) => act(async () => {
      fireEvent.click(screen.getByRole('button', { name }))
    })

    it('defaults to adaptive and offers the set lengths', async () => {
      await renderChecked()

      const group = screen.getByRole('group', { name: 'Exam length' })
      expect([...group.querySelectorAll('label')].map((l) => l.textContent)).toEqual([
        'Adaptive (85–150)', '85 questions', '100 questions', '125 questions', '150 questions',
      ])
      expect(choice('Adaptive (85–150)')).toBeChecked()
    })

    it('keeps the card true for a set length and starts with it', async () => {
      mockStartExam.mockResolvedValue({ ...mockExamStart, questionCount: 100 })
      await renderChecked()
      fireEvent.click(choice('100 questions'))

      expect(screen.getByText(/It runs to 100 questions\./)).toBeInTheDocument()
      expect(document.body).not.toHaveTextContent(/mirrors|depending on your answers|pass|fail/i)

      await start('Begin Exam')

      expect(mockStartExam).toHaveBeenCalledWith(100)
      expect(screen.getByText('Question 1 of 100')).toBeInTheDocument()
      expect(screen.getByText('100')).toHaveStyle({ left: '100%' })
      expect(screen.queryByText('85')).not.toBeInTheDocument()
      expect(screen.queryByText('150')).not.toBeInTheDocument()
    })

    it('sends null for an adaptive exam', async () => {
      mockStartExam.mockResolvedValue(mockExamStart)
      await renderChecked()
      await start('Begin Exam')

      expect(mockStartExam).toHaveBeenCalledWith(null)
    })

    it.each([
      [100, 'Length: 100 questions.', 'Question 12 of 100'],
      [null, 'Length: adaptive (85–150 questions).', 'Question 12 of 85–150'],
    ])('resumes an exam of length %s, even with no question to show', async (questionCount, length, counter) => {
      mockGetCurrentExam.mockResolvedValue({ ...inProgress, questionCount })
      mockGetExamState.mockResolvedValue({
        ...inProgress, questionCount, totalQuestions: 11, nextQuestion: null, currentDifficulty: 0.5,
      })
      await renderChecked()

      expect(screen.getByText(length)).toBeInTheDocument()
      expect(screen.queryByRole('group', { name: 'Exam length' })).not.toBeInTheDocument()
      await start('Resume Exam')

      expect(screen.getByText(counter)).toBeInTheDocument()
    })

    it('offers the choice when confirming a new exam over one in progress', async () => {
      mockGetCurrentExam.mockResolvedValue(inProgress)
      mockStartExam.mockResolvedValue({ ...mockExamStart, questionCount: 125 })
      await renderChecked()
      expect(screen.getByText('Length: 100 questions.')).toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: 'Start a New Exam' }))
      expect(screen.getByText(/like the real NCLEX-RN/)).toBeInTheDocument()
      fireEvent.click(choice('125 questions'))
      await start('End It and Start New')

      expect(mockStartExam).toHaveBeenCalledWith(125)
    })

    it('offers the choice after an expired exam', async () => {
      mockGetCurrentExam.mockResolvedValue({ ...inProgress, expired: true })
      mockStartExam.mockResolvedValue({ ...mockExamStart, questionCount: 85 })
      await renderChecked()

      fireEvent.click(choice('85 questions'))
      await start('Start a New Exam')

      expect(mockStartExam).toHaveBeenCalledWith(85)
    })
  })

  // ── Question types ───────────────────────────────────────────

  describe('question types', () => {
    const sata = { ...mockExamStart.currentQuestion, type: 'SATA' }
    const dosage = { ...mockExamStart.currentQuestion, type: 'DOSAGE', stem: 'How many mL?', options: [], unit: 'mL' }
    const next = () => screen.getByRole('button', { name: /Next|Submitting/ })
    const option = (name: RegExp) => screen.getByRole('button', { name })
    const submit = () => act(async () => {
      fireEvent.click(next())
    })

    async function start(question: unknown) {
      mockStartExam.mockResolvedValue({ ...mockExamStart, currentQuestion: question })
      await renderChecked()
      await clickBegin()
    }

    const answered = (nextQuestion: unknown) => ({
      questionsAnswered: 1, elapsedSeconds: 10, currentDifficulty: 0.5, examContinues: true, nextQuestion,
    })

    it('toggles any number of SATA options and submits them all', async () => {
      mockSubmitAnswer.mockResolvedValue(answered({ ...sata, questionId: 'q2' }))
      await start(sata)

      expect(screen.getByText('Select all that apply.')).toBeInTheDocument()
      expect(option(/Beta blocker/)).toHaveAttribute('aria-pressed', 'false')
      expect(next()).toBeDisabled()
      for (const name of [/Beta blocker/, /ACE inhibitor/, /Diuretic/, /ACE inhibitor/]) {
        fireEvent.click(option(name))
      }
      expect(option(/Beta blocker/)).toHaveAttribute('aria-pressed', 'true')
      expect(option(/ACE inhibitor/)).toHaveAttribute('aria-pressed', 'false')
      await submit()

      expect(mockSubmitAnswer).toHaveBeenCalledWith('exam-1', 'q1', ['A', 'D'], expect.any(Number))
      expect(option(/Beta blocker/)).toHaveAttribute('aria-pressed', 'false')
      expect(next()).toBeDisabled()
    })

    it('keeps one choice for multiple choice', async () => {
      mockSubmitAnswer.mockResolvedValue(answered(null))
      await start(mockExamStart.currentQuestion)
      fireEvent.click(option(/Beta blocker/))
      fireEvent.click(option(/Diuretic/))

      expect(screen.queryByText('Select all that apply.')).not.toBeInTheDocument()
      expect(option(/Diuretic/)).not.toHaveAttribute('aria-pressed')
      await submit()

      expect(mockSubmitAnswer).toHaveBeenCalledWith('exam-1', 'q1', ['D'], expect.any(Number))
    })

    it('cannot change the answer while it is being submitted', async () => {
      mockSubmitAnswer.mockReturnValue(new Promise(() => {}))
      await start(sata)
      fireEvent.click(option(/Beta blocker/))
      await submit()

      expect(option(/ACE inhibitor/)).toBeDisabled()
    })

    it('takes a typed dose greater than zero, then clears it', async () => {
      mockSubmitAnswer.mockResolvedValue(answered({ ...dosage, questionId: 'q2' }))
      await start(dosage)
      const input = () => screen.getByRole('textbox', { name: 'Your answer' })

      expect(input()).toHaveAccessibleDescription('mL')
      expect(document.querySelector('.option-btn')).toBeNull()
      expect(document.body).not.toHaveTextContent(/formula/i)
      for (const bad of ['', '0', '.', '-2', '5 mL', '0,5']) {
        fireEvent.change(input(), { target: { value: bad } })
        expect(next()).toBeDisabled()
      }
      fireEvent.change(input(), { target: { value: '2.5' } })
      await submit()

      expect(mockSubmitAnswer).toHaveBeenCalledWith('exam-1', 'q1', ['2.5'], expect.any(Number))
      expect(input()).toHaveValue('')
      expect(next()).toBeDisabled()
    })

    it('locks the dose while it is being submitted', async () => {
      mockSubmitAnswer.mockReturnValue(new Promise(() => {}))
      await start(dosage)
      fireEvent.change(screen.getByRole('textbox'), { target: { value: '3' } })
      await submit()

      expect(screen.getByRole('textbox')).toBeDisabled()
    })
  })

  // ── Clinical judgment steps ──────────────────────────────────

  describe('results by clinical judgment step', () => {
    async function finishWith(stepBreakdown: unknown) {
      mockStartExam.mockResolvedValue(mockExamStart)
      mockFinishExam.mockResolvedValue({
        status: 'COMPLETED', totalQuestions: 6, correctCount: 2, stepBreakdown,
        topicBreakdown: { Safety: { correct: 2, total: 6 } },
      })
      await renderChecked()
      await clickBegin()
      await endExam()
    }

    it('lists each step with plain counts under the topics', async () => {
      await finishWith({ recognize_cues: { correct: 2, total: 4 }, take_action: { correct: 0, total: 0 } })

      expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
        'Topic Breakdown', 'Clinical Judgment Steps',
      ])
      const section = screen.getByRole('heading', { name: 'Clinical Judgment Steps' }).parentElement!
      const rows = [...section.children].slice(1)
      expect(rows.map((row) => [...row.children].map((cell) => cell.textContent))).toEqual([
        ['Recognize Cues', '2 of 4 right'],
        ['Take Action', 'No questions'],
      ])
      expect(section).not.toHaveTextContent(/%|pass|fail|weak/i)
    })

    it.each([[undefined], [{}]])('is hidden when the breakdown is %j', async (stepBreakdown) => {
      await finishWith(stepBreakdown)

      expect(screen.getByRole('heading', { name: 'Topic Breakdown' })).toBeInTheDocument()
      expect(screen.queryByText('Clinical Judgment Steps')).not.toBeInTheDocument()
    })
  })

  // ── Reviewing SATA and dosage ────────────────────────────────

  describe('reviewing SATA and dosage answers', () => {
    const base = {
      questionId: 'q1', correct: false, stem: 'Which apply?', rationale: '', topic: 'T', ncjmmStep: 'take_action',
    }
    const sata = {
      ...base,
      type: 'SATA',
      options: [{ id: 'A', text: 'One' }, { id: 'B', text: 'Two' }, { id: 'C', text: 'Three' }],
      selectedAnswers: ['A', 'Z'],
      correctAnswer: { correctOptionIds: ['A', 'C'] },
    }
    const calculation = { formula: 'D/H x V', correctAnswer: 2.5, unit: 'mL', tolerance: 0.1 }
    const dosage = {
      ...base, type: 'DOSAGE', stem: 'How many mL?', options: [],
      selectedAnswers: ['5'], correctAnswer: { calculation },
    }
    const RULE = '+1 for each right pick, −1 for each wrong pick, never below 0.'
    const OLD_RULE = 'Answered before part points: every right option, and no other, had to be picked.'

    async function review(entry: unknown, correctCount = 0) {
      mockStartExam.mockResolvedValue(mockExamStart)
      mockFinishExam.mockResolvedValue({
        status: 'COMPLETED', totalQuestions: 1, correctCount, questionReview: [entry],
      })
      await renderChecked()
      await clickBegin()
      await endExam()
      fireEvent.click(screen.getByRole('button', { name: 'Review Answers' }))
    }

    const answers = () =>
      [...document.querySelectorAll('.review-answer-value')].map((value) =>
        [...value.children].map((line) => line.textContent)
      )
    const rows = () => [...document.querySelectorAll('.review-option')].map((row) => row.textContent)
    const row = () => document.querySelector('.review-answer-row')!

    const four = {
      ...sata,
      options: [...sata.options, { id: 'D', text: 'Four' }],
      correctAnswer: { correctOptionIds: ['A', 'B', 'C'] },
    }

    it('shows a partly right answer with its points, marks and rule', async () => {
      await review({ ...four, credit: 1 / 3, selectedAnswers: ['A', 'B', 'D'], rationale: 'Because.' }, 1 / 3)

      expect(screen.getByText('Partly right, 1 of 3 points')).toBeInTheDocument()
      expect(screen.getByText('2 right, 1 wrong, 1 missed.')).toBeInTheDocument()
      expect(screen.getByText(RULE)).toBeInTheDocument()
      expect(screen.getByLabelText('Partly right')).toBeInTheDocument()
      expect(row()).toHaveClass('partial')
      expect(rows()).toEqual(['AOneYou picked', 'BTwoYou picked', 'CThreeYou missed', 'DFourWrong pick'])
      expect(screen.getByText('Rationale:')).toBeInTheDocument()
      // One decimal at most.
      expect(screen.getByText('0.3 of 1 right')).toBeInTheDocument()
    })

    it('gives a fully right one just its title', async () => {
      await review({ ...sata, correct: true, credit: 1, selectedAnswers: ['A', 'C'] })

      expect(screen.getByText('Correct, 2 of 2 points')).toBeInTheDocument()
      expect(rows()).toEqual(['AOneYou picked', 'BTwo', 'CThreeYou picked'])
      expect(screen.queryByText(RULE)).not.toBeInTheDocument()
      expect(row()).toHaveClass('correct')
    })

    it('keeps the mark an older answer had, and says why it differs', async () => {
      await review({ ...sata, selectedAnswers: ['A'] })

      expect(screen.getByText('Not quite, 0 of 2 points')).toBeInTheDocument()
      expect(screen.getByText(OLD_RULE)).toBeInTheDocument()
      expect(screen.queryByText(RULE)).not.toBeInTheDocument()
    })

    it('says no answer was picked', async () => {
      await review({ ...sata, credit: 0, selectedAnswers: [] })

      expect(screen.getByText("You didn't pick an answer.")).toBeInTheDocument()
      expect(rows()).toEqual(['AOneRight answer', 'BTwo', 'CThreeRight answer'])
    })

    it('marks a withdrawn question against nothing', async () => {
      await review({ ...sata, notice: 'WITHDRAWN', correctAnswer: {} })

      expect(answers()).toEqual([['A. One', 'Z']])
      expect(screen.queryByText(/ points?$/)).not.toBeInTheDocument()
    })

    it.each([[false, '5'], [true, '2.55']])('shows the typed and correct dose (correct: %s)', async (correct, typed) => {
      await review({ ...dosage, correct, selectedAnswers: [typed] })

      expect(answers()).toEqual([[`${typed} mL`], ['2.5 mL']])
      expect(screen.queryByText(RULE)).not.toBeInTheDocument()
    })

    it('copes with a dosage entry that has lost its calculation', async () => {
      await review({ ...dosage, selectedAnswers: [], correctAnswer: {} })

      expect([...document.querySelectorAll('.review-answer-value')].map((v) => v.textContent)).toEqual(['—', '—'])
    })

    it('reports the type and calculation with the question', async () => {
      const report = vi.spyOn(api, 'submitReport').mockResolvedValue({})
      await review(dosage)
      fireEvent.click(screen.getByRole('button', { name: 'Report question' }))
      fireEvent.click(screen.getByRole('radio', { name: 'Wrong rationale' }))
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Submit Report' }))
      })

      expect(report).toHaveBeenCalledWith(expect.objectContaining({
        questionData: expect.objectContaining({ type: 'dosage', calculation }),
      }))
      report.mockRestore()
    })
  })
})

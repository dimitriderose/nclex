import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

// Mock all child components
vi.mock('../../components/ExamSimulation', () => ({
  ExamSimulation: () => <div>ExamSimulation</div>,
}))
vi.mock('../../components/ProgressDashboard', () => ({
  ProgressDashboard: () => <div>ProgressDashboard</div>,
}))
vi.mock('../../components/ReviewQueue', () => ({
  ReviewQueue: () => <div>ReviewQueue</div>,
}))
vi.mock('../../components/VoiceAssistant', () => ({
  VoiceAssistant: ({ isQuestionActive }: { isQuestionActive: boolean }) => (
    <div>VoiceAssistant active={String(isQuestionActive)}</div>
  ),
}))
vi.mock('../../components/QuestionCard', () => ({
  QuestionCard: ({ question, onAnswer, onSkip }: { question: { id: string; stem: string }; onAnswer?: (result: any) => void; onSkip?: () => void }) => (
    <div>
      QuestionCard
      {onSkip && <button onClick={onSkip}>Skip</button>}
      <div>{question.stem}</div>
      <button onClick={() => onAnswer?.({
        questionId: question.id,
        topic: 'Test Topic',
        correct: true,
        questionType: 'sata',
        ncjmmStep: 'recognize_cues',
        credit: 1,
        timeTaken: 30,
      })}>
        SubmitAnswer
      </button>
      <button onClick={() => onAnswer?.({
        questionId: question.id,
        topic: 'Test Topic',
        correct: false,
        ncjmmStep: 'recognize_cues',
        credit: 0,
        timeTaken: 30,
      })}>
        SubmitWrongAnswer
      </button>
      <button onClick={() => onAnswer?.({
        questionId: question.id,
        topic: 'Management of Care',
        correct: true,
        ncjmmStep: 'recognize_cues',
        credit: 1,
        timeTaken: 30,
      })}>
        SubmitPlannedAnswer
      </button>
    </div>
  ),
}))

// Mock services
vi.mock('../../services/question-service', () => ({
  questionService: {
    generate: vi.fn(),
    generateBatch: vi.fn().mockResolvedValue([]),
    getSubtopics: vi.fn().mockResolvedValue([]),
    recordAttempt: vi.fn().mockResolvedValue(undefined),
    scoreSATA: vi.fn(),
    scoreDosage: vi.fn(),
    scoreMC: vi.fn(),
  },
}))
vi.mock('../../services/offline-bank', () => ({
  offlineBank: { getRandomQuestion: vi.fn() },
}))
vi.mock('../../services/sync-queue', () => ({
  syncQueue: { enqueue: vi.fn(), remove: vi.fn(), getQueue: () => [], settled: async () => {} },
  onSyncItemDone: () => () => {},
}))
vi.mock('../../services/api', () => ({
  api: {
    appendHistory: vi.fn(),
    getStudyPlan: vi.fn(() => new Promise(() => {})),
    getFlags: vi.fn(() => new Promise(() => {})),
  },
}))
const { refreshReviewCopy } = vi.hoisted(() => ({ refreshReviewCopy: vi.fn() }))
vi.mock('../../services/review-store', () => ({
  refreshReviewCopy,
  addMissToReviewCopy: vi.fn(),
  onReviewCopyChange: () => () => {},
  savedReviewFlags: () => null,
  loadReviewFlags: async () => ({ flags: await (await import('../../services/api')).api.getFlags(), savedAt: null }),
}))

import { ExamPage } from '../../pages/ExamPage'
import { ProgressPage } from '../../pages/ProgressPage'
import { ReviewPage } from '../../pages/ReviewPage'
import { VoicePage } from '../../pages/VoicePage'
import { PracticePage } from '../../pages/PracticePage'
import type { GeneratedQuestion } from '../../types/content'

let questionIdCounter = 0

function makeQuestion(overrides: Partial<GeneratedQuestion> = {}): GeneratedQuestion {
  questionIdCounter += 1
  return {
    id: `q${questionIdCounter}`,
    type: 'mc',
    stem: `Question stem ${questionIdCounter}`,
    options: [{ id: 'a', text: 'Option A', isCorrect: true }],
    rationale: 'Because',
    ncjmmStep: 'recognize_cues',
    ncjmmValidated: true,
    topic: 'Pharmacological Therapies',
    difficulty: 'medium',
    source: 'test',
    sourceKey: 'test',
    createdAt: '2024-01-01',
    ...overrides,
  }
}

describe('ExamPage', () => {
  it('renders ExamSimulation component', () => {
    render(<ExamPage />, { wrapper: MemoryRouter })
    expect(screen.getByText('ExamSimulation')).toBeInTheDocument()
  })
})

describe('ProgressPage', () => {
  it('renders ProgressDashboard component', () => {
    render(<ProgressPage />)
    expect(screen.getByText('ProgressDashboard')).toBeInTheDocument()
  })
})

describe('ReviewPage', () => {
  it('renders ReviewQueue component', () => {
    render(<ReviewPage />)
    expect(screen.getByText('ReviewQueue')).toBeInTheDocument()
  })
})

describe('VoicePage', () => {
  it('renders VoiceAssistant with isQuestionActive=false', () => {
    render(<VoicePage />, { wrapper: MemoryRouter })
    expect(screen.getByText(/VoiceAssistant active=false/)).toBeInTheDocument()
  })
})

describe('PracticePage', () => {
  beforeEach(async () => {
    const { questionService } = await import('../../services/question-service')
    vi.mocked(questionService.generate).mockReset()
    vi.mocked(questionService.generateBatch).mockReset().mockResolvedValue([])
    vi.mocked(questionService.recordAttempt).mockReset().mockResolvedValue(undefined)
    // Never settles, so that tests which don't wait for it get no late state update.
    vi.mocked(questionService.getSubtopics).mockReset().mockReturnValue(new Promise(() => {}))
  })

  it('renders practice controls', () => {
    render(<PracticePage />, { wrapper: MemoryRouter })
    expect(screen.getByText('New Question')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'New Question' })).toBeEnabled()
  })

  it('renders topic and question type selects', () => {
    render(<PracticePage />, { wrapper: MemoryRouter })
    expect(screen.getByText('Multiple Choice')).toBeInTheDocument()
    expect(screen.getByText('Pharmacological Therapies')).toBeInTheDocument()
  })

  it('shows answered count', () => {
    render(<PracticePage />, { wrapper: MemoryRouter })
    expect(screen.queryByText(/answered this session/)).not.toBeInTheDocument()
  })

  it('shows loading state while generating a question with an empty queue', async () => {
    const { questionService } = await import('../../services/question-service')
    vi.mocked(questionService.generateBatch).mockResolvedValue([])
    vi.mocked(questionService.generate).mockReturnValue(new Promise(() => {})) // never resolves

    render(<PracticePage />, { wrapper: MemoryRouter })

    // Let the initial prefetch fill resolve to an empty queue (cold).
    await waitFor(() => {
      expect(questionService.generateBatch).toHaveBeenCalled()
    })

    const btn = screen.getByText('New Question')
    fireEvent.click(btn)

    expect(screen.getByText('Loading your question...')).toBeInTheDocument()
  })

  it('serves a question instantly from a pre-populated queue', async () => {
    const { questionService } = await import('../../services/question-service')
    vi.mocked(questionService.generateBatch).mockResolvedValue([
      makeQuestion({ id: 'queued-1', stem: 'Queued question one' }),
      makeQuestion({ id: 'queued-2', stem: 'Queued question two' }),
    ])
    // generate() should NOT be needed when the queue has questions ready.
    vi.mocked(questionService.generate).mockReturnValue(new Promise(() => {}))

    render(<PracticePage />, { wrapper: MemoryRouter })

    // Wait for the initial fill to land in the queue.
    await waitFor(() => {
      expect(questionService.generateBatch).toHaveBeenCalled()
    })

    fireEvent.click(screen.getByText('New Question'))

    await waitFor(() => {
      expect(screen.getByText('Queued question one')).toBeInTheDocument()
    })

    expect(screen.queryByText('Loading your question...')).not.toBeInTheDocument()
    expect(questionService.generate).not.toHaveBeenCalled()
  })

  it('shows question card on successful generation', async () => {
    const { questionService } = await import('../../services/question-service')
    vi.mocked(questionService.generate).mockResolvedValue({
      id: 'q1',
      type: 'mc',
      stem: 'Test question stem',
      options: [{ id: 'a', text: 'Option A', isCorrect: true }],
      rationale: 'Because',
      ncjmmStep: 'recognize_cues',
      ncjmmValidated: true,
      topic: 'Pharmacological Therapies',
      difficulty: 'medium',
      source: 'test',
      sourceKey: 'test',
      createdAt: '2024-01-01',
    })

    render(<PracticePage />, { wrapper: MemoryRouter })
    fireEvent.click(screen.getByText('New Question'))

    await waitFor(() => {
      expect(screen.getByText('QuestionCard')).toBeInTheDocument()
    })
  })

  it('shows error and falls back to offline bank on generate failure', async () => {
    const { questionService } = await import('../../services/question-service')
    const { offlineBank } = await import('../../services/offline-bank')
    vi.mocked(questionService.generate).mockRejectedValue(new Error('offline'))
    vi.mocked(offlineBank.getRandomQuestion).mockReturnValue(null)

    render(<PracticePage />, { wrapper: MemoryRouter })
    fireEvent.click(screen.getByText('New Question'))

    await waitFor(() => {
      expect(screen.getByText(/Could not generate a question/)).toBeInTheDocument()
    })
  })

  it('falls back to the offline bank when question generation fails', async () => {
    const { questionService } = await import('../../services/question-service')
    const { offlineBank } = await import('../../services/offline-bank')
    vi.mocked(questionService.generate).mockRejectedValue(new Error('offline'))
    vi.mocked(offlineBank.getRandomQuestion).mockReturnValue({
      id: 'offline-q1',
      type: 'mc',
      stem: 'Offline question',
      options: [{ id: 'a', text: 'A', isCorrect: true }],
      rationale: 'R',
      ncjmmStep: 'recognize_cues',
      ncjmmValidated: true,
      topic: 'Pharmacological Therapies',
      difficulty: 'medium',
      source: 'offline',
      sourceKey: 'offline',
      createdAt: '2024-01-01',
    })

    render(<PracticePage />, { wrapper: MemoryRouter })
    fireEvent.click(screen.getByText('New Question'))

    await waitFor(() => {
      expect(screen.getByText('QuestionCard')).toBeInTheDocument()
    })
  })

  it('changes topic selection', () => {
    render(<PracticePage />, { wrapper: MemoryRouter })
    const topicSelect = screen.getAllByRole('combobox')[0]
    fireEvent.change(topicSelect, { target: { value: 'Management of Care' } })
    expect(topicSelect).toHaveValue('Management of Care')
  })

  it('changes question type selection', () => {
    render(<PracticePage />, { wrapper: MemoryRouter })
    const typeSelect = screen.getByRole('combobox', { name: 'Question type' })
    fireEvent.change(typeSelect, { target: { value: 'sata' } })
    expect(typeSelect).toHaveValue('sata')
  })

  it('gives an open question the screen, with a way back to the choices', async () => {
    const { questionService } = await import('../../services/question-service')
    vi.mocked(questionService.generate).mockResolvedValue(makeQuestion({ stem: 'Open one' }))
    render(<PracticePage />, { wrapper: MemoryRouter })
    expect(screen.getByRole('heading', { name: 'Practice' })).toBeInTheDocument()

    await act(async () => { fireEvent.click(screen.getByText('New Question')) })
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: 'Practice pages' })).not.toBeInTheDocument()

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Questions' })) })
    expect(screen.queryByText('Open one')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'New Question' })).toHaveFocus()
    expect(screen.getByRole('navigation', { name: 'Practice pages' })).toBeInTheDocument()
    expect(screen.getAllByRole('combobox')).toHaveLength(4)
  })

  it('asks for all four types in a mixed batch, and one of them for a single question', async () => {
    const { questionService } = await import('../../services/question-service')
    vi.mocked(questionService.generate).mockReturnValue(new Promise(() => {}))
    vi.spyOn(Math, 'random').mockReturnValue(0.5)
    render(<PracticePage initialType="mixed" />, { wrapper: MemoryRouter })
    expect(screen.getByLabelText('Question type')).toHaveValue('mixed')

    await waitFor(() => expect(questionService.generateBatch).toHaveBeenCalledWith(
      expect.objectContaining({ questionTypes: ['dosage', 'pharmacology', 'mc', 'sata'] })
    ))
    fireEvent.click(screen.getByText('New Question'))

    expect(questionService.generate).toHaveBeenCalledWith(expect.objectContaining({ questionType: 'dosage' }))
    vi.mocked(Math.random).mockRestore()
  })

  it('queues mixed questions, and drops a batch that arrives after the type changes', async () => {
    const { questionService } = await import('../../services/question-service')
    let arrive!: (batch: ReturnType<typeof makeQuestion>[]) => void
    vi.mocked(questionService.generateBatch)
      .mockReturnValueOnce(new Promise((resolve) => { arrive = resolve }))
      .mockResolvedValue([makeQuestion({ id: 'mixed-1', stem: 'From the mixed batch' })])
    render(<PracticePage />, { wrapper: MemoryRouter })

    fireEvent.change(screen.getByLabelText('Question type'), { target: { value: 'mixed' } })
    await act(async () => arrive([makeQuestion({ id: 'stale', stem: 'From the old batch' })]))
    fireEvent.click(screen.getByText('New Question'))

    expect(screen.getByText('From the mixed batch')).toBeInTheDocument()
    expect(screen.queryByText('From the old batch')).not.toBeInTheDocument()
  })

  it('calls api.appendHistory on answer submission', async () => {
    const { questionService } = await import('../../services/question-service')
    const { api } = await import('../../services/api')
    vi.mocked(questionService.generate).mockResolvedValue({
      id: 'q1', type: 'mc', stem: 'Test', options: [{ id: 'a', text: 'A', isCorrect: true }],
      rationale: 'R', ncjmmStep: 'recognize_cues', ncjmmValidated: true,
      topic: 'Pharmacological Therapies', difficulty: 'medium',
      source: 'test', sourceKey: 'test', createdAt: '2024-01-01',
    })
    vi.mocked(api.appendHistory).mockResolvedValue(undefined as any)

    render(<PracticePage />, { wrapper: MemoryRouter })
    fireEvent.click(screen.getByText('New Question'))

    await waitFor(() => {
      expect(screen.getByText('SubmitAnswer')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByText('SubmitAnswer'))
    await waitFor(() => {
      expect(api.appendHistory).toHaveBeenCalledWith(expect.objectContaining({
        topic: 'Test Topic',
        correct: true,
      }))
    })
    fireEvent.click(screen.getByText('Questions', { selector: '.back-link' }))
      expect(screen.getByText('1 answered this session')).toBeInTheDocument()
  })

  it('enqueues to syncQueue when api.appendHistory fails', async () => {
    const { questionService } = await import('../../services/question-service')
    const { api } = await import('../../services/api')
    const { syncQueue } = await import('../../services/sync-queue')
    vi.mocked(questionService.generate).mockResolvedValue({
      id: 'q1', type: 'mc', stem: 'Test', options: [{ id: 'a', text: 'A', isCorrect: true }],
      rationale: 'R', ncjmmStep: 'recognize_cues', ncjmmValidated: true,
      topic: 'Pharmacological Therapies', difficulty: 'medium',
      source: 'test', sourceKey: 'test', createdAt: '2024-01-01',
    })
    vi.mocked(api.appendHistory).mockRejectedValue(new Error('offline'))

    render(<PracticePage />, { wrapper: MemoryRouter })
    fireEvent.click(screen.getByText('New Question'))

    await waitFor(() => {
      expect(screen.getByText('SubmitAnswer')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByText('SubmitAnswer'))
    await waitFor(() => {
      expect(syncQueue.enqueue).toHaveBeenCalledWith('history_append', expect.objectContaining({
        topic: 'Test Topic',
        correct: true,
      }), null)
    })
  })

  it('does not queue history that fails after the study data was cleared', async () => {
    const { questionService } = await import('../../services/question-service')
    const { api } = await import('../../services/api')
    const { syncQueue } = await import('../../services/sync-queue')
    const { clearUserStudyData, setStudyDataUser } = await import('../../services/user-study-data')
    setStudyDataUser('u1')
    vi.mocked(syncQueue.enqueue).mockClear()
    vi.mocked(questionService.generate).mockResolvedValue(makeQuestion())
    let fail!: (err: Error) => void
    vi.mocked(api.appendHistory).mockReset().mockReturnValue(new Promise((_, reject) => { fail = reject }))

    render(<PracticePage />, { wrapper: MemoryRouter })
    fireEvent.click(screen.getByText('New Question'))
    fireEvent.click(await screen.findByText('SubmitAnswer'))
    clearUserStudyData('u1')
    await act(async () => { fail(new Error('gone')) })

    expect(syncQueue.enqueue).not.toHaveBeenCalledWith('history_append', expect.anything(), expect.anything())
    setStudyDataUser(null)
  })


  describe('recording the attempt', () => {
    async function mocks() {
      const { questionService } = await import('../../services/question-service')
      const { api } = await import('../../services/api')
      const { syncQueue } = await import('../../services/sync-queue')
      return { questionService, api, syncQueue }
    }

    beforeEach(async () => {
      const { questionService, api, syncQueue } = await mocks()
      vi.mocked(questionService.generate).mockImplementation(async () => makeQuestion())
      vi.mocked(api.appendHistory).mockReset().mockResolvedValue(undefined as any)
      vi.mocked(syncQueue.enqueue).mockReset().mockImplementation((type) => `id-${type}`)
      vi.mocked(syncQueue.remove).mockReset()
    })

    afterEach(() => vi.restoreAllMocks())

    async function answer() {
      render(<PracticePage />, { wrapper: MemoryRouter })
      fireEvent.click(screen.getByText('New Question'))
      const button = await screen.findByText('SubmitAnswer')
      await act(async () => { fireEvent.click(button) })
    }

    it('queues it before the history is saved, and removes it once sent', async () => {
      const { questionService, api, syncQueue } = await mocks()
      vi.mocked(api.appendHistory).mockReturnValue(new Promise(() => {}))

      await answer()

      const [type, attempt] = vi.mocked(syncQueue.enqueue).mock.calls[0]
      expect(type).toBe('attempt_record')
      expect(attempt).toEqual({ questionId: expect.any(String), correct: true, credit: 1, attemptedAt: expect.any(String) })
      expect(questionService.recordAttempt).toHaveBeenCalledWith(attempt.questionId, true, attempt.attemptedAt, 1)
      expect(syncQueue.remove).toHaveBeenCalledWith('id-attempt_record', null)
      // Under `credit`: older entries used `score`, which followed another rule.
      const [entry] = vi.mocked(api.appendHistory).mock.calls[0]
      expect(entry).toMatchObject({ correct: true, credit: 1 })
      expect(entry).not.toHaveProperty('score')
    })

    it.each([
      [400, 1],
      [404, 1],
      [503, 0],
      [undefined, 0],
    ])('after a failure with status %s, removes it %i times', async (status, removals) => {
      const { questionService, syncQueue } = await mocks()
      vi.mocked(questionService.recordAttempt).mockRejectedValue(Object.assign(new Error('no'), { status }))

      await answer()

      expect(syncQueue.remove).toHaveBeenCalledTimes(removals)
    })

    it('still sends it when storage is full', async () => {
      const { questionService, syncQueue } = await mocks()
      vi.mocked(syncQueue.enqueue).mockImplementation(() => { throw new Error('full') })

      await answer()

      expect(questionService.recordAttempt).toHaveBeenCalled()
      expect(syncQueue.remove).not.toHaveBeenCalled()
    })

    it('queues history straight away when offline', async () => {
      const { api, syncQueue } = await mocks()
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)

      await answer()

      expect(api.appendHistory).not.toHaveBeenCalled()
      expect(syncQueue.enqueue).toHaveBeenCalledWith('history_append', expect.objectContaining({ correct: true }), null)
    })
  })

  // ---- Started from the study plan ----
  describe('planned practice', () => {
    const planned = { topic: 'Management of Care', count: 2 }

    beforeEach(async () => {
      const { questionService } = await import('../../services/question-service')
      const { api } = await import('../../services/api')
      vi.mocked(questionService.generate).mockImplementation(async () => makeQuestion())
      vi.mocked(api.appendHistory).mockReset().mockResolvedValue(undefined as any)
      sessionStorage.clear()
    })

    const openFilters = () => fireEvent.click(screen.getByRole('button', { name: 'Change topic' }))

    it('preselects the planned topic and counts its answers up to the target', async () => {
      render(<MemoryRouter><PracticePage planned={planned} /></MemoryRouter>)

      openFilters()
      expect(screen.getAllByRole('combobox')[0]).toHaveValue('Management of Care')
      expect(screen.getByText('Study plan: 0 of 2 Management of Care questions')).toBeInTheDocument()
      expect(screen.getByRole('link', { name: 'Back to plan' })).toHaveAttribute('href', '/plan')

      await screen.findByText('QuestionCard')
      fireEvent.click(screen.getByText('SubmitAnswer')) // a different topic
      fireEvent.click(screen.getByText('SubmitPlannedAnswer'))
      expect(await screen.findByText('Study plan: 1 of 2 Management of Care questions')).toBeInTheDocument()

      fireEvent.click(screen.getByText('SubmitPlannedAnswer'))
      expect(await screen.findByText('Done: 2 Management of Care questions answered.')).toBeInTheDocument()
      expect(screen.getByRole('link', { name: 'See your updated plan' })).toBeInTheDocument()
    })

    it('counts an answer only once it is saved', async () => {
      const { api } = await import('../../services/api')
      let save: (value: any) => void = () => {}
      vi.mocked(api.appendHistory).mockReturnValue(new Promise((resolve) => { save = resolve }))
      render(<MemoryRouter><PracticePage planned={planned} /></MemoryRouter>)

      await screen.findByText('QuestionCard')
      fireEvent.click(screen.getByText('SubmitPlannedAnswer'))
      openFilters()
      expect(screen.getByText('1 answered this session')).toBeInTheDocument()
      expect(screen.getByText(/Study plan: 0 of 2/)).toBeInTheDocument()

      save(undefined)
      expect(await screen.findByText(/Study plan: 1 of 2/)).toBeInTheDocument()
    })

    function renderAt(key: string, props = planned) {
      return render(
        <MemoryRouter initialEntries={[{ pathname: '/', key }]}><PracticePage planned={props} /></MemoryRouter>
      )
    }

    async function answerOnePlanned() {
      await screen.findByText('QuestionCard')
      fireEvent.click(screen.getByText('SubmitPlannedAnswer'))
    }

    it('keeps the count across a reload or Back to the same history entry', async () => {
      const first = renderAt('entry1')
      await answerOnePlanned()
      await screen.findByText(/Study plan: 1 of 2/)
      first.unmount()

      renderAt('entry1')
      expect(screen.getByText(/Study plan: 1 of 2/)).toBeInTheDocument()
      await answerOnePlanned()
      expect(await screen.findByText(/Done: 2/)).toBeInTheDocument()
    })

    it.each([
      ['a new click on the plan link', 'entry2', planned],
      ['a different planned count', 'entry1', { ...planned, count: 5 }],
    ])('starts at zero for %s', async (_name, key, props) => {
      const first = renderAt('entry1')
      await answerOnePlanned()
      await screen.findByText(/Study plan: 1 of 2/)
      first.unmount()

      renderAt(key, props)
      expect(screen.getByText(/Study plan: 0 of/)).toBeInTheDocument()
    })

    it('counts an answer that is saved after the student has left the page', async () => {
      const { api } = await import('../../services/api')
      let save: (value: any) => void = () => {}
      vi.mocked(api.appendHistory).mockReturnValue(new Promise((resolve) => { save = resolve }))
      const first = renderAt('entry1')
      await answerOnePlanned()
      first.unmount()

      await act(async () => save(undefined))
      renderAt('entry1')
      expect(screen.getByText(/Study plan: 1 of 2/)).toBeInTheDocument()
    })

    it('hides the plan progress when the student switches topic', () => {
      render(<MemoryRouter><PracticePage planned={planned} /></MemoryRouter>)
      openFilters()
      fireEvent.change(screen.getAllByRole('combobox')[0], { target: { value: 'Psychosocial Integrity' } })
      expect(screen.queryByText(/Study plan:/)).not.toBeInTheDocument()
    })

    it('ignores a topic it does not know', () => {
      render(<MemoryRouter><PracticePage planned={{ topic: 'Nope', count: 5 }} /></MemoryRouter>)
      openFilters()
      expect(screen.getAllByRole('combobox')[0]).toHaveValue('Pharmacological Therapies')
      expect(screen.queryByText(/Study plan:/)).not.toBeInTheDocument()
    })
  })

  // ---- Prefetch queue ----
  describe('prefetch queue', () => {
    it('refills the queue with a fresh batch when topic or type changes', async () => {
      const { questionService } = await import('../../services/question-service')
      vi.mocked(questionService.generateBatch).mockResolvedValue([])

      render(<PracticePage />, { wrapper: MemoryRouter })

      // Initial fill for the default selection.
      await waitFor(() => {
        expect(questionService.generateBatch).toHaveBeenCalledWith({
          topics: ['Pharmacological Therapies'],
          questionTypes: ['mc'],
          count: 5,
          difficulty: 'medium',
          savedOnly: true,
        })
      })

      const callsBeforeChange = vi.mocked(questionService.generateBatch).mock.calls.length

      const topicSelect = screen.getAllByRole('combobox')[0]
      fireEvent.change(topicSelect, { target: { value: 'Management of Care' } })

      await waitFor(() => {
        expect(questionService.generateBatch).toHaveBeenCalledWith({
          topics: ['Management of Care'],
          questionTypes: ['mc'],
          count: 5,
          difficulty: 'medium',
          savedOnly: true,
        })
      })

      // A genuinely new call was made for the new topic (not just a re-render).
      expect(vi.mocked(questionService.generateBatch).mock.calls.length).toBeGreaterThan(callsBeforeChange)

      const callsBeforeTypeChange = vi.mocked(questionService.generateBatch).mock.calls.length
      const typeSelect = screen.getByRole('combobox', { name: 'Question type' })
      fireEvent.change(typeSelect, { target: { value: 'sata' } })

      await waitFor(() => {
        expect(questionService.generateBatch).toHaveBeenCalledWith({
          topics: ['Management of Care'],
          questionTypes: ['sata'],
          count: 5,
          difficulty: 'medium',
          savedOnly: true,
        })
      })
      expect(vi.mocked(questionService.generateBatch).mock.calls.length).toBeGreaterThan(callsBeforeTypeChange)
    })

    it('discards a stale batch that resolves after the topic has changed', async () => {
      const { questionService } = await import('../../services/question-service')

      let resolveStale: (value: any[]) => void = () => {}
      const stalePromise = new Promise<any[]>((resolve) => { resolveStale = resolve })

      vi.mocked(questionService.generateBatch).mockImplementationOnce(() => stalePromise as any)
      vi.mocked(questionService.generateBatch).mockResolvedValue([])

      render(<PracticePage />, { wrapper: MemoryRouter })

      await waitFor(() => {
        expect(questionService.generateBatch).toHaveBeenCalledTimes(1)
      })

      // Change topic before the first (stale) batch resolves.
      const topicSelect = screen.getAllByRole('combobox')[0]
      fireEvent.change(topicSelect, { target: { value: 'Management of Care' } })

      // The new topic's saved questions (none), then two written ones (none either).
      await waitFor(() => {
        expect(questionService.generateBatch).toHaveBeenCalledTimes(4)
      })

      // Now resolve the stale batch with questions for the OLD topic — they must not
      // be appended to the queue (queueKeyRef no longer matches).
      resolveStale([
        makeQuestion({ id: 'stale-1', stem: 'Stale question', topic: 'Pharmacological Therapies' }),
      ])

      // Drain microtasks. The old fill asks for nothing more.
      await act(async () => {})
      expect(questionService.generateBatch).toHaveBeenCalledTimes(4)

      vi.mocked(questionService.generate).mockReturnValue(new Promise(() => {}))
      fireEvent.click(screen.getByText('New Question'))

      // The stale question must NOT be served — the spinner should show because the
      // (new-topic) queue is empty and generate() hangs.
      await waitFor(() => {
        expect(screen.getByText('Loading your question...')).toBeInTheDocument()
      })
      expect(screen.queryByText('Stale question')).not.toBeInTheDocument()
    })

    it('replenishes the queue in the background once it drops to the threshold', async () => {
      const { questionService } = await import('../../services/question-service')

      // A full queue of saved questions (QUEUE_TARGET is 5), so that nothing needs writing.
      const seeded = ['one', 'two', 'three', 'four', 'five'].map((n) =>
        makeQuestion({ id: `seed-${n}`, stem: `Seed question ${n}` }))
      vi.mocked(questionService.generateBatch).mockResolvedValueOnce(seeded)

      let resolveReplenish: (value: any[]) => void = () => {}
      const replenishPromise = new Promise<any[]>((resolve) => { resolveReplenish = resolve })
      vi.mocked(questionService.generateBatch).mockImplementationOnce(() => replenishPromise as any)

      render(<PracticePage />, { wrapper: MemoryRouter })

      await waitFor(() => {
        expect(questionService.generateBatch).toHaveBeenCalledTimes(1)
      })

      // QUEUE_REPLENISH_THRESHOLD is 2: serving down to 3 asks for nothing.
      fireEvent.click(screen.getByText('New Question'))
      await waitFor(() => {
        expect(screen.getByText('Seed question one')).toBeInTheDocument()
      })
      fireEvent.click(screen.getByText('Skip'))
      expect(screen.getByText('Seed question two')).toBeInTheDocument()
      expect(questionService.generateBatch).toHaveBeenCalledTimes(1)

      // Down to 2, which triggers replenishment.
      fireEvent.click(screen.getByText('Skip'))
      expect(screen.getByText('Seed question three')).toBeInTheDocument()

      // The replenish call fires for the gap (QUEUE_TARGET(5) - remaining(2) = 3) without blocking the UI —
      // the question is already showing, no spinner.
      await waitFor(() => {
        expect(questionService.generateBatch).toHaveBeenCalledTimes(2)
      })
      expect(questionService.generateBatch).toHaveBeenLastCalledWith({
        topics: ['Pharmacological Therapies'],
        questionTypes: ['mc'],
        count: 3,
        difficulty: 'medium',
        excludeIds: undefined,
        savedOnly: true,
      })
      expect(screen.queryByText('Loading your question...')).not.toBeInTheDocument()

      resolveReplenish([])
    })
  })

  // ---- Repeats ----
  describe('avoiding repeats', () => {
    const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
    const q = (n: number) => makeQuestion({ id: uuid(n), stem: `Stem ${n}` })

    async function mocks() {
      const { questionService } = await import('../../services/question-service')
      return {
        batch: vi.mocked(questionService.generateBatch),
        single: vi.mocked(questionService.generate),
      }
    }
    const click = (name: string) => act(async () => { fireEvent.click(screen.getByText(name)) })
    const renderPage = () => act(async () => { render(<PracticePage />, { wrapper: MemoryRouter }) })
    const changeTopic = (value: string) => act(async () => {
      fireEvent.change(screen.getAllByRole('combobox')[0], { target: { value } })
    })

    it('excludes shown and queued questions from both calls, leaving out other ids', async () => {
      const { batch, single } = await mocks()
      batch.mockResolvedValueOnce([makeQuestion({ id: 'offline-1' }), q(1), q(2), q(3), q(4)])
      single.mockResolvedValue(q(9))
      await renderPage()

      await click('New Question')
      await click('Skip')
      await click('Skip')
      expect(batch.mock.lastCall![0].excludeIds).toEqual([uuid(1), uuid(2), uuid(3), uuid(4)])

      // The shown ids are kept across topics.
      await click('Questions')
      await changeTopic('Management of Care')
      expect(batch.mock.lastCall![0].excludeIds).toEqual([uuid(1), uuid(2)])
      await click('New Question')
      expect(single.mock.lastCall![0].excludeIds).toEqual([uuid(1), uuid(2)])
    })

    it('sends only the newest 500', async () => {
      const { batch } = await mocks()
      batch.mockResolvedValueOnce(Array.from({ length: 505 }, (_, i) => q(i + 1))).mockResolvedValue([])
      await renderPage()
      await click('New Question')
      for (let i = 1; i < 503; i++) await click('Skip')

      // 503 shown and 2 still queued, when the queue was last refilled.
      const sent = batch.mock.lastCall![0].excludeIds!
      expect(sent).toHaveLength(500)
      expect(sent[0]).toBe(uuid(6))
      expect(sent[499]).toBe(uuid(505))
    }, 30000)

    it('drops shown, queued and duplicated questions from a batch', async () => {
      const { batch, single } = await mocks()
      batch.mockResolvedValueOnce([q(1), q(2), q(2)])
      batch.mockResolvedValueOnce([q(1), q(2), q(3), q(3)])
      single.mockReturnValue(new Promise(() => {}))
      await renderPage()

      const seen: string[] = []
      for (const button of ['New Question', 'Skip', 'Skip']) {
        await click(button)
        seen.push(screen.getByText(/^Stem /).textContent!)
      }
      expect(seen).toEqual(['Stem 1', 'Stem 2', 'Stem 3'])
      await click('Skip')
      expect(single).toHaveBeenCalledTimes(1)
    })

    it('removes a question shown by the single call from the queue, or from a batch still in flight', async () => {
      const { batch, single } = await mocks()
      let arrive!: (questions: GeneratedQuestion[]) => void
      batch.mockReturnValueOnce(new Promise((resolve) => { arrive = resolve }))
      let answer!: (question: GeneratedQuestion) => void
      single.mockReturnValueOnce(new Promise((resolve) => { answer = resolve }))
      await renderPage()

      // Only offline is the single call made while a batch is in flight.
      const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
      // The batch lands first, holding the question the single call then returns.
      await click('New Question')
      await act(async () => arrive([q(1), q(2)]))
      await act(async () => answer(q(1)))
      await click('Skip')

      expect(screen.getByText('Stem 2')).toBeInTheDocument()
      onLine.mockRestore()
    })

    it('drops a question from a batch that arrives after it was shown', async () => {
      const { batch, single } = await mocks()
      let arrive!: (questions: GeneratedQuestion[]) => void
      // Nothing saved and the first fill fails; the fill after the single call is the slow one.
      batch.mockRejectedValueOnce(new Error('down'))
      batch.mockReturnValueOnce(new Promise((resolve) => { arrive = resolve }))
      single.mockResolvedValueOnce(q(1))
      await renderPage()

      await click('New Question')
      await act(async () => arrive([q(1), q(2)]))
      await click('Skip')

      expect(screen.getByText('Stem 2')).toBeInTheDocument()
    })

    it('tells the offline bank what has been shown, oldest first', async () => {
      const { batch, single } = await mocks()
      const { offlineBank } = await import('../../services/offline-bank')
      batch.mockResolvedValue([])
      single.mockRejectedValue(new Error('offline'))
      vi.mocked(offlineBank.getRandomQuestion)
        .mockReturnValueOnce(makeQuestion({ id: 'a' }))
        .mockReturnValueOnce(makeQuestion({ id: 'b' }))
        .mockReturnValueOnce(makeQuestion({ id: 'a' }))
        .mockReturnValue(null)
      await renderPage()

      await click('New Question')
      await click('Skip')
      await click('Skip')
      await click('Skip')

      expect(offlineBank.getRandomQuestion).toHaveBeenLastCalledWith('Pharmacological Therapies', ['b', 'a'], { questionType: 'mc' })
    })
  })

  // ---- Fallback chain ----
  describe('fallback chain on batch failure', () => {
    it('falls back to generate() when generateBatch rejects', async () => {
      const { questionService } = await import('../../services/question-service')
      const { offlineBank } = await import('../../services/offline-bank')

      vi.mocked(questionService.generateBatch).mockRejectedValue(new Error('batch failed'))
      vi.mocked(questionService.generate).mockRejectedValue(new Error('generate failed'))
      vi.mocked(offlineBank.getRandomQuestion).mockReturnValue(makeQuestion({
        id: 'offline-fallback',
        stem: 'Offline fallback question',
      }))

      render(<PracticePage />, { wrapper: MemoryRouter })

      await waitFor(() => {
        expect(questionService.generateBatch).toHaveBeenCalled()
      })

      fireEvent.click(screen.getByText('New Question'))

      await waitFor(() => {
        expect(questionService.generate).toHaveBeenCalled()
      })
    })

    it('falls back to the offline bank when generate() also fails', async () => {
      const { questionService } = await import('../../services/question-service')
      const { offlineBank } = await import('../../services/offline-bank')

      vi.mocked(questionService.generateBatch).mockRejectedValue(new Error('batch failed'))
      vi.mocked(questionService.generate).mockRejectedValue(new Error('generate failed'))
      vi.mocked(offlineBank.getRandomQuestion).mockReturnValue(makeQuestion({
        id: 'offline-fallback',
        stem: 'Offline fallback question',
      }))

      render(<PracticePage />, { wrapper: MemoryRouter })

      await waitFor(() => {
        expect(questionService.generateBatch).toHaveBeenCalled()
      })

      fireEvent.click(screen.getByText('New Question'))

      await waitFor(() => {
        expect(offlineBank.getRandomQuestion).toHaveBeenCalledWith('Pharmacological Therapies', [], { questionType: 'mc' })
      })
      await waitFor(() => {
        expect(screen.getByText('Offline fallback question')).toBeInTheDocument()
      })
    })

    it('shows an error when both generate() and the offline bank fail', async () => {
      const { questionService } = await import('../../services/question-service')
      const { offlineBank } = await import('../../services/offline-bank')

      vi.mocked(questionService.generateBatch).mockRejectedValue(new Error('batch failed'))
      vi.mocked(questionService.generate).mockRejectedValue(new Error('generate failed'))
      vi.mocked(offlineBank.getRandomQuestion).mockReturnValue(null)

      render(<PracticePage />, { wrapper: MemoryRouter })
      await waitFor(() => {
        expect(questionService.generateBatch).toHaveBeenCalled()
      })

      fireEvent.click(screen.getByText('New Question'))

      await waitFor(() => {
        expect(screen.getByText(/Could not generate a question/)).toBeInTheDocument()
      })
    })
  })

  // ---- recordAttempt ----
  describe('recordAttempt', () => {
    it('records an attempt with the question id and correctness', async () => {
      const { questionService } = await import('../../services/question-service')
      const { api } = await import('../../services/api')

      vi.mocked(questionService.generateBatch).mockResolvedValue([
        makeQuestion({ id: 'attempt-q1', stem: 'Attempt question one' }),
        makeQuestion({ id: 'attempt-q2', stem: 'Attempt question two' }),
      ])
      vi.mocked(api.appendHistory).mockResolvedValue(undefined as any)
      vi.mocked(questionService.recordAttempt).mockResolvedValue(undefined)

      render(<PracticePage />, { wrapper: MemoryRouter })
      await waitFor(() => {
        expect(questionService.generateBatch).toHaveBeenCalled()
      })

      fireEvent.click(screen.getByText('New Question'))
      await waitFor(() => {
        expect(screen.getByText('Attempt question one')).toBeInTheDocument()
      })
      fireEvent.click(screen.getByText('SubmitAnswer'))

      await waitFor(() => {
        expect(questionService.recordAttempt).toHaveBeenNthCalledWith(1, 'attempt-q1', true, expect.any(String), 1)
      })

      fireEvent.click(screen.getByText('Next Question'))
      await waitFor(() => {
        expect(screen.getByText('Attempt question two')).toBeInTheDocument()
      })
      fireEvent.click(screen.getByText('SubmitWrongAnswer'))

      await waitFor(() => {
        expect(questionService.recordAttempt).toHaveBeenNthCalledWith(2, 'attempt-q2', false, expect.any(String), 0)
      })

      expect(questionService.recordAttempt).toHaveBeenCalledTimes(2)
    })

    it('swallows a rejected recordAttempt without throwing', async () => {
      const { questionService } = await import('../../services/question-service')
      const { api } = await import('../../services/api')

      vi.mocked(questionService.generateBatch).mockResolvedValue([
        makeQuestion({ id: 'attempt-q1', stem: 'Attempt question one' }),
      ])
      vi.mocked(api.appendHistory).mockResolvedValue(undefined as any)
      vi.mocked(questionService.recordAttempt).mockRejectedValueOnce(new Error('record failed'))

      render(<PracticePage />, { wrapper: MemoryRouter })
      await waitFor(() => {
        expect(questionService.generateBatch).toHaveBeenCalled()
      })

      fireEvent.click(screen.getByText('New Question'))
      await waitFor(() => {
        expect(screen.getByText('Attempt question one')).toBeInTheDocument()
      })
      fireEvent.click(screen.getByText('SubmitAnswer'))

      await waitFor(() => {
        expect(questionService.recordAttempt).toHaveBeenNthCalledWith(1, 'attempt-q1', true, expect.any(String), 1)
      })

      expect(screen.queryByText(/Could not generate a question/)).not.toBeInTheDocument()
    })
  })
})

describe('PracticePage focused practice', () => {
  const select = (name: string) => screen.getByRole('combobox', { name })
  const choose = (name: string, value: string) => act(async () => {
    fireEvent.change(select(name), { target: { value } })
  })
  const click = (name: string) => act(async () => { fireEvent.click(screen.getByText(name)) })
  const options = (name: string) => [...select(name).querySelectorAll('option')].map((o) => o.textContent)
  const renderPage = (props: Parameters<typeof PracticePage>[0] = {}) =>
    act(async () => { render(<PracticePage {...props} />, { wrapper: MemoryRouter }) })

  async function mocks() {
    const { questionService } = await import('../../services/question-service')
    const { offlineBank } = await import('../../services/offline-bank')
    return {
      batch: vi.mocked(questionService.generateBatch),
      single: vi.mocked(questionService.generate),
      names: vi.mocked(questionService.getSubtopics),
      offline: vi.mocked(offlineBank.getRandomQuestion),
    }
  }

  beforeEach(async () => {
    const { batch, single, names, offline } = await mocks()
    batch.mockReset().mockResolvedValue([])
    single.mockReset().mockImplementation(async () => makeQuestion())
    names.mockReset().mockResolvedValue(['Anticoagulants and Antiplatelets', 'Beta-Blockers'])
    offline.mockReset().mockReturnValue(null)
  })

  it('lists the sub-topics of the chosen topic and resets the choice when the topic changes', async () => {
    const { names } = await mocks()
    await renderPage()
    expect(names).toHaveBeenLastCalledWith('Pharmacological Therapies')
    expect(options('Sub-topic')).toEqual(['All sub-topics', 'Anticoagulants and Antiplatelets', 'Beta-Blockers'])

    await choose('Sub-topic', 'Beta-Blockers')
    names.mockResolvedValue(['Delegation'])
    await choose('Topic', 'Management of Care')

    expect(select('Sub-topic')).toHaveValue('')
    expect(options('Sub-topic')).toEqual(['All sub-topics', 'Delegation'])
  })

  it('has no sub-topics for Any topic, or when the names cannot be loaded', async () => {
    const { names } = await mocks()
    names.mockRejectedValue(new Error('offline'))
    await renderPage()
    expect(options('Sub-topic')).toEqual(['All sub-topics'])
    expect(select('Sub-topic')).toBeEnabled()

    names.mockClear()
    await choose('Topic', 'Any topic')
    expect(select('Sub-topic')).toBeDisabled()
    expect(names).not.toHaveBeenCalled()
  })

  it('ignores names that arrive for an earlier topic', async () => {
    const { names } = await mocks()
    let arrive!: (value: string[]) => void
    names.mockReturnValueOnce(new Promise((resolve) => { arrive = resolve }))
    names.mockResolvedValue(['Delegation'])
    await renderPage()
    await choose('Topic', 'Management of Care')
    await act(async () => arrive(['Beta-Blockers']))

    expect(options('Sub-topic')).toEqual(['All sub-topics', 'Delegation'])
  })

  it('keeps a linked sub-topic that is missing from the list', async () => {
    await renderPage({ filter: { topic: 'Pharmacological Therapies', subtopic: 'Insulin' } })

    expect(select('Sub-topic')).toHaveValue('Insulin')
    expect(options('Sub-topic')).toContain('Insulin')
  })

  it.each([
    [{ step: 'take_action' }, 'Any topic', '', 'take_action'],
    [{ topic: 'Nope', step: 'nope' }, 'Pharmacological Therapies', '', ''],
    [{ topic: 'Nope', subtopic: 'Insulin' }, 'Pharmacological Therapies', '', ''],
    [{ topic: 'Any topic', subtopic: 'Insulin' }, 'Any topic', '', ''],
    [{ topic: 'Management of Care', step: 'analyze_cues' }, 'Management of Care', '', 'analyze_cues'],
  ])('opens the link %o', async (filter, topic, subtopic, step) => {
    await renderPage({ filter })

    expect(select('Topic')).toHaveValue(topic)
    expect(select('Sub-topic')).toHaveValue(subtopic)
    expect(select('Clinical judgment step')).toHaveValue(step)
  })

  it('keeps the study plan banner when a sub-topic is chosen', async () => {
    await renderPage({
      planned: { topic: 'Management of Care', count: 3 },
      filter: { topic: 'Management of Care', subtopic: 'Delegation' },
    })

    expect(screen.getByText('Study plan: 0 of 3 Management of Care questions')).toBeInTheDocument()
  })

  it('prefetches a chosen sub-topic only after its first question is served', async () => {
    const { batch, single } = await mocks()
    await renderPage()
    batch.mockClear()

    await choose('Sub-topic', 'Beta-Blockers')
    await choose('Clinical judgment step', 'take_action')
    // Only the saved questions of each choice; nothing is written yet.
    expect(batch.mock.calls.map(([options]) => options.savedOnly)).toEqual([true, true])
    batch.mockClear()

    await click('New Question')
    const chosen = { subtopic: 'Beta-Blockers', ncjmmStep: 'take_action' }
    expect(single).toHaveBeenLastCalledWith(expect.objectContaining(chosen))
    expect(batch.mock.calls.map(([options]) => options)).toEqual([
      expect.objectContaining({ ...chosen, count: 5, savedOnly: true }),
      expect.objectContaining({ ...chosen, count: 1 }),
      expect.objectContaining({ ...chosen, count: 1 }),
    ])
    expect(batch.mock.lastCall![0].savedOnly).toBeUndefined()
  })

  it('never shows a question queued for an earlier step', async () => {
    const { batch, single } = await mocks()
    batch.mockResolvedValueOnce([makeQuestion({ stem: 'Queued for all steps' })])
    single.mockResolvedValue(makeQuestion({ stem: 'Take action question' }))
    await renderPage()

    await choose('Clinical judgment step', 'take_action')
    await click('New Question')

    expect(screen.getByText('Take action question')).toBeInTheDocument()
    expect(screen.queryByText('Queued for all steps')).not.toBeInTheDocument()
  })

  it('drops the question, and the error, of one the student went back from while loading', async () => {
    const { batch, single } = await mocks()
    let answer!: (question: GeneratedQuestion) => void
    single.mockReturnValueOnce(new Promise((resolve) => { answer = resolve }))
    await renderPage({ filter: { step: 'take_action' } })
    await click('New Question')

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Questions' })) })
    await act(async () => answer(makeQuestion({ stem: 'For the old request' })))

    expect(screen.queryByText('For the old request')).not.toBeInTheDocument()
    // The dropped question started no writing.
    expect(batch.mock.calls.every(([options]) => options.savedOnly)).toBe(true)

    let fail!: (reason: Error) => void
    single.mockReturnValueOnce(new Promise((_, reject) => { fail = reject }))
    await click('New Question')
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Questions' })) })
    await act(async () => fail(new Error('down')))

    expect(screen.queryByText(/Could not find a question/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'New Question' })).toBeEnabled()
  })

  it('keeps the newer fill locked when an older one finishes', async () => {
    const { batch, single } = await mocks()
    let finishOld!: (questions: GeneratedQuestion[]) => void
    batch.mockReturnValueOnce(new Promise((resolve) => { finishOld = resolve }))
    batch.mockReturnValue(new Promise(() => {}))
    await renderPage()
    await choose('Topic', 'Management of Care')
    await act(async () => finishOld([]))

    // The new fill is still in flight, so an empty queue waits for it and starts no other.
    batch.mockClear()
    await click('New Question')
    expect(screen.getByRole('status')).toHaveTextContent('Loading your question...')
    expect(batch).not.toHaveBeenCalled()
    expect(single).not.toHaveBeenCalled()
  })

  it('asks the offline bank for the choice, and suggests widening it when there is nothing', async () => {
    const { single, offline } = await mocks()
    single.mockRejectedValue(new Error('offline'))
    await renderPage({ filter: { topic: 'Pharmacological Therapies', subtopic: 'Insulin', step: 'take_action' } })

    await click('New Question')

    expect(offline).toHaveBeenLastCalledWith(
      'Pharmacological Therapies', [], { subtopic: 'Insulin', ncjmmStep: 'take_action', questionType: 'mc' })
    expect(screen.getByText(/Choose all sub-topics or all steps/)).toBeInTheDocument()
  })
})

describe('PracticePage saved questions and reviews', () => {
  async function mocks() {
    const { questionService } = await import('../../services/question-service')
    const { offlineBank } = await import('../../services/offline-bank')
    const { api } = await import('../../services/api')
    vi.mocked(questionService.generateBatch).mockReset().mockResolvedValue([])
    vi.mocked(questionService.generate).mockReset().mockRejectedValue(new Error('offline'))
    vi.mocked(questionService.recordAttempt).mockReset().mockResolvedValue(undefined)
    vi.mocked(api.appendHistory).mockReset().mockResolvedValue({} as never)
    refreshReviewCopy.mockClear()
    return { offline: vi.mocked(offlineBank.getRandomQuestion).mockReset() }
  }

  const click = (name: string) => act(async () => { fireEvent.click(screen.getByText(name)) })
  const note = "No more saved Select All That Apply questions for this topic, so here's another type."

  it('says when a saved question of another type is shown, until the next question or selection', async () => {
    const { offline } = await mocks()
    offline.mockReturnValue(makeQuestion({ type: 'mc' }))
    render(<PracticePage initialType="sata" />, { wrapper: MemoryRouter })

    await click('New Question')
    expect(screen.getByRole('status')).toHaveTextContent(note)

    offline.mockReturnValue(makeQuestion({ type: 'sata' }))
    await click('Skip')
    expect(screen.queryByText(note)).not.toBeInTheDocument()

    offline.mockReturnValue(makeQuestion({ type: 'mc' }))
    await click('Skip')
    expect(screen.getByText(note)).toBeInTheDocument()
    await click('Questions')
    expect(screen.queryByText(note)).not.toBeInTheDocument()
  })

  it('does not restrict the type for Mixed', async () => {
    const { offline } = await mocks()
    offline.mockReturnValue(makeQuestion({ type: 'sata' }))
    render(<PracticePage initialType="mixed" />, { wrapper: MemoryRouter })

    await click('New Question')

    expect(offline).toHaveBeenLastCalledWith('Pharmacological Therapies', [], {})
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it.each([
    ['SubmitAnswer', 0],
    ['SubmitWrongAnswer', 1],
  ])('refreshes the saved reviews after a missed question is recorded (%s)', async (button, calls) => {
    const { offline } = await mocks()
    offline.mockReturnValue(makeQuestion())
    render(<PracticePage />, { wrapper: MemoryRouter })
    await click('New Question')

    await click(button)

    expect(refreshReviewCopy).toHaveBeenCalledTimes(calls)
  })
})

describe('PracticePage fetching ahead', () => {
  type Options = import('../../services/question-service').BatchGenerateOptions
  interface Request {
    options: Options
    arrive: (questions: GeneratedQuestion[]) => Promise<void>
    fail: () => Promise<void>
  }

  const click = (name: string) => act(async () => { fireEvent.click(screen.getByText(name)) })
  const choose = (name: string, value: string) => act(async () => {
    fireEvent.change(screen.getByRole('combobox', { name }), { target: { value } })
  })
  const stem = (text: string) => makeQuestion({ stem: text })

  /** Renders with every batch request left open, to be settled by the test. */
  async function setup(props: Parameters<typeof PracticePage>[0] = {}) {
    const { questionService } = await import('../../services/question-service')
    const { offlineBank } = await import('../../services/offline-bank')
    const requests: Request[] = []
    vi.mocked(questionService.generateBatch).mockReset().mockImplementation((options) =>
      new Promise((resolve, reject) => {
        requests.push({
          options,
          arrive: (questions) => act(async () => resolve(questions)),
          fail: () => act(async () => reject(new Error('failed'))),
        })
      }))
    const single = vi.mocked(questionService.generate).mockReset().mockResolvedValue(stem('From the single call'))
    vi.mocked(questionService.getSubtopics).mockReset().mockResolvedValue(['Beta-Blockers'])
    vi.mocked(offlineBank.getRandomQuestion).mockReset().mockReturnValue(null)
    let unmount!: () => void
    await act(async () => { unmount = render(<PracticePage {...props} />, { wrapper: MemoryRouter }).unmount })
    const writing = () => requests.filter((r) => !r.options.savedOnly)
    return { requests, writing, single, unmount }
  }

  it('serves saved questions while a written one is still pending', async () => {
    const { requests, writing, single } = await setup()
    expect(requests.map((r) => r.options)).toEqual([expect.objectContaining({ count: 5, savedOnly: true })])

    await requests[0].arrive([stem('Saved one'), stem('Saved two'), stem('Saved three'), stem('Saved four')])
    expect(writing()).toHaveLength(1)
    expect(writing()[0].options.count).toBe(1)
    await click('New Question')

    expect(screen.getByText('Saved one')).toBeInTheDocument()
    expect(single).not.toHaveBeenCalled()
  })

  it('shows the question of the fill in flight to a student waiting on it, without a second request', async () => {
    const { requests, writing, single } = await setup()
    await requests[0].arrive([])
    await click('New Question')
    expect(screen.getByRole('status')).toHaveTextContent('Loading your question...')

    await writing()[0].arrive([stem('Written')])

    expect(screen.getByText('Written')).toBeInTheDocument()
    expect(screen.queryByText('Loading your question...')).not.toBeInTheDocument()
    expect(single).not.toHaveBeenCalled()
  })

  it('makes the single call as soon as a written request fails, and keeps what the other brings', async () => {
    const { requests, writing, single } = await setup()
    await requests[0].arrive([])
    await click('New Question')

    await writing()[0].fail()
    expect(single).toHaveBeenCalledTimes(1)
    expect(screen.getByText('From the single call')).toBeInTheDocument()

    await writing()[1].arrive([stem('Written')])
    await click('Skip')
    expect(screen.getByText('Written')).toBeInTheDocument()
  })

  it('writes again after a failure once the student takes a question', async () => {
    const { requests, writing } = await setup()
    await requests[0].arrive([stem('Saved one'), stem('Saved two'), stem('Saved three')])
    await writing()[0].fail()
    expect(writing()).toHaveLength(2)

    await click('New Question')

    expect(writing()).toHaveLength(3)
  })

  it('goes on filling when both requests bring the same saved question', async () => {
    const { requests, writing } = await setup()
    await requests[0].arrive([])
    const same = makeQuestion({ id: '00000000-0000-4000-8000-000000000001', stem: 'Same' })
    await writing()[0].arrive([same])
    await writing()[1].arrive([same])

    expect(writing()).toHaveLength(4)
    expect(writing()[3].options.excludeIds).toEqual([same.id])
  })

  it('writes the types a mixed selection has none saved of', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0)
    const { requests, writing } = await setup({ initialType: 'mixed' })
    await requests[0].arrive([makeQuestion({ stem: 'mc one' }), makeQuestion({ stem: 'mc two' })])
    await writing()[0].arrive([stem('Written')])

    expect(writing().map((r) => r.options.questionTypes)).toEqual([['sata'], ['dosage'], ['pharmacology']])
    vi.mocked(Math.random).mockRestore()
  })

  it('shows an error when neither the fill nor the fallbacks give a question', async () => {
    const { requests, single } = await setup()
    single.mockRejectedValue(new Error('down'))
    await click('New Question')

    await requests[0].fail()

    expect(screen.getByText(/Could not generate a question/)).toBeInTheDocument()
  })

  it('does not wait for the fill when the browser is offline', async () => {
    const { single } = await setup()
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)

    await click('New Question')

    expect(single).toHaveBeenCalledTimes(1)
    onLine.mockRestore()
  })

  it('writes at most two at a time, and no further ahead than five', async () => {
    const { requests, writing } = await setup()
    await requests[0].arrive([stem('Saved one'), stem('Saved two'), stem('Saved three')])
    // Two short, and two at a time.
    expect(writing()).toHaveLength(2)

    await writing()[0].arrive([stem('Written one')])
    // Four queued and one in flight make five.
    expect(writing()).toHaveLength(2)

    await click('New Question')
    expect(writing()).toHaveLength(3)

    await writing()[1].arrive([stem('Written two')])
    await writing()[2].arrive([stem('Written three')])
    expect(requests).toHaveLength(4)
  })

  it('leaves the second request out of what the first brought, and counts a repeat as nothing new', async () => {
    const { requests, writing } = await setup()
    await requests[0].arrive([])
    const same = stem('Written')
    await writing()[0].arrive([same])
    expect(writing()).toHaveLength(3)

    await writing()[1].arrive([same])
    await writing()[2].arrive([stem('Written two')])

    expect(writing()).toHaveLength(3)
  })

  it.each(['fails', 'brings nothing'])('does not retry in a loop when a written request %s', async (how) => {
    const { requests, writing } = await setup()
    await requests[0].arrive([])
    for (const request of writing().slice(0, 2)) {
      await (how === 'fails' ? request.fail() : request.arrive([]))
    }
    expect(requests).toHaveLength(3)

    // The next question asked for starts a new fill.
    await click('New Question')
    expect(requests.slice(3).map((r) => r.options.savedOnly)).toEqual([true])
  })

  it('sends nothing more for a selection the student has left, and drops what arrives', async () => {
    const { requests, writing } = await setup()
    await requests[0].arrive([])
    const old = writing().slice()
    await choose('Topic', 'Management of Care')
    const sent = requests.length

    await old[0].arrive([stem('For the old topic')])
    await old[1].fail()
    expect(requests).toHaveLength(sent)

    await requests[sent - 1].arrive([stem('For the new topic')])
    await click('New Question')
    expect(screen.getByText('For the new topic')).toBeInTheDocument()
  })

  it('releases a waiting student who goes back', async () => {
    const { requests, writing, single } = await setup()
    await requests[0].arrive([])
    await click('New Question')

    await click('Questions')
    await writing()[0].arrive([stem('For later')])

    expect(screen.queryByText('For later')).not.toBeInTheDocument()
    expect(single).not.toHaveBeenCalled()
  })

  it('sends nothing more once the student has left the page', async () => {
    const { requests, writing, single, unmount } = await setup()
    await requests[0].arrive([])
    await click('New Question')

    unmount()
    await writing()[0].arrive([stem('Too late')])
    await writing()[1].arrive([])

    expect(requests).toHaveLength(3)
    expect(single).not.toHaveBeenCalled()
  })

  it('only looks for saved questions on a narrow selection until one is asked for', async () => {
    const { requests, writing, single } = await setup({ filter: { step: 'take_action' } })
    await requests[0].arrive([])
    expect(requests).toHaveLength(1)
    expect(requests[0].options).toEqual(expect.objectContaining({ ncjmmStep: 'take_action', savedOnly: true }))

    await click('New Question')

    expect(single).toHaveBeenCalledTimes(1)
    await requests[1].arrive([])
    expect(writing()).toHaveLength(2)
  })

  it('takes a narrow selection to the single call once it has no saved question for a waiting student', async () => {
    const { requests, writing, single } = await setup({ filter: { step: 'take_action' } })
    await click('New Question')
    expect(single).not.toHaveBeenCalled()

    await requests[0].arrive([])

    expect(single).toHaveBeenCalledTimes(1)
    expect(writing()).toHaveLength(0)
    expect(requests).toHaveLength(2)
  })

  it('writes ahead for a narrow selection once a waiting student is given a saved question', async () => {
    const { requests, writing, single } = await setup({ filter: { step: 'take_action' } })
    await click('New Question')

    await requests[0].arrive([stem('Saved')])

    expect(screen.getByText('Saved')).toBeInTheDocument()
    expect(writing()).toHaveLength(2)
    expect(single).not.toHaveBeenCalled()
  })

  it('takes the types of a mixed selection in turn, from a random start', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5)
    const { requests, writing } = await setup({ initialType: 'mixed' })
    await requests[0].arrive([])
    for (let i = 0; i < 3; i++) await writing()[i].arrive([stem(`Written ${i}`)])

    expect(writing().slice(0, 4).map((r) => r.options.questionTypes)).toEqual(
      [['dosage'], ['pharmacology'], ['mc'], ['sata']])
    vi.mocked(Math.random).mockRestore()
  })
})

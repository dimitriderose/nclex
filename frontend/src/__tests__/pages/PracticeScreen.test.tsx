import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { StrictMode } from 'react'
import { render, screen, act, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { PracticePage } from '../../pages/PracticePage'
import { api } from '../../services/api'
import { questionService } from '../../services/question-service'
import { offlineBank } from '../../services/offline-bank'
import type { GeneratedQuestion } from '../../types/content'
import { syncQueue } from '../../services/sync-queue'
import { setStudyDataUser } from '../../services/user-study-data'

vi.mock('../../services/question-service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/question-service')>()
  return {
    questionService: Object.assign(actual.questionService, {
      generate: vi.fn(),
      generateBatch: vi.fn(),
      getSubtopics: vi.fn(),
      recordAttempt: vi.fn(),
    }),
  }
})
vi.mock('../../services/api', () => ({
  api: {
    appendHistory: vi.fn().mockResolvedValue(undefined),
    getStudyPlan: vi.fn(() => new Promise(() => {})),
    getFlags: vi.fn(() => new Promise(() => {})),
    getMe: vi.fn(),
    getQuestionFlag: vi.fn().mockRejectedValue({ status: 404 }),
    findTextbookChapters: vi.fn().mockResolvedValue([]),
  },
}))

const BANK_ID = '00000000-0000-4000-8000-000000000001'
const question = (id = BANK_ID): GeneratedQuestion => ({
  id,
  type: 'mc',
  stem: 'Which drug?',
  options: [{ id: 'A', text: 'Digoxin', isCorrect: true }, { id: 'B', text: 'Aspirin', isCorrect: false }],
  rationale: 'Because.',
  ncjmmStep: 'take_action',
  ncjmmValidated: true,
  topic: 'Management of Care',
  difficulty: 'medium',
  source: 'OpenStax',
  sourceKey: 'k',
  createdAt: '2026-01-01T00:00:00Z',
})

const planned = { topic: 'Management of Care', count: 3 }
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)) })
const press = (name: string) => act(async () => { fireEvent.click(screen.getByRole('button', { name })) })
const answer = async (option: string) => {
  fireEvent.click(screen.getByText(option))
  await press('Submit Answer')
}
const page = () => document.querySelector('.practice-page')!
const scroll = vi.fn()

describe('PracticePage screen', () => {
  beforeEach(() => {
    vi.mocked(questionService.generate).mockReset().mockImplementation(async () => question())
    vi.mocked(questionService.generateBatch).mockReset().mockResolvedValue([])
    vi.mocked(questionService.getSubtopics).mockReset().mockResolvedValue([])
    vi.mocked(questionService.recordAttempt).mockReset().mockResolvedValue(undefined)
    // Restoring the spies below empties these too, so they are set up each time.
    vi.mocked(api.appendHistory).mockResolvedValue(undefined as never)
    vi.mocked(api.getQuestionFlag).mockRejectedValue({ status: 404 })
    vi.mocked(api.findTextbookChapters).mockResolvedValue([])
    vi.mocked(api.getStudyPlan).mockReturnValue(new Promise(() => {}))
    vi.mocked(api.getFlags).mockReturnValue(new Promise(() => {}))
    sessionStorage.clear()
    localStorage.clear()
    scroll.mockReset()
    HTMLElement.prototype.scrollIntoView = scroll
  })

  afterEach(() => {
    vi.restoreAllMocks()
    delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView
  })

  it('offers Skip until answered, then Next, and each new question starts at its top', async () => {
    render(<PracticePage />, { wrapper: MemoryRouter })
    await press('New Question')
    expect(screen.queryByRole('button', { name: 'Next Question' })).not.toBeInTheDocument()
    expect(scroll).toHaveBeenLastCalledWith({ block: 'start' })

    scroll.mockClear()
    await press('Skip')
    expect(scroll).toHaveBeenCalledWith({ block: 'start' })

    await answer('Digoxin')
    expect(screen.queryByRole('button', { name: 'Skip' })).not.toBeInTheDocument()
    await press('Next Question')
    expect(screen.getByRole('button', { name: 'Skip' })).toBeInTheDocument()
  })

  const ON_DEVICE = 'Saved on this device. It will go to Review when you reconnect.'
  const unreachable = () => Promise.reject(new TypeError('Failed to fetch'))
  const result = () => document.querySelector('.question-result')!.textContent
  async function miss(id = BANK_ID) {
    vi.mocked(questionService.generate).mockResolvedValue(question(id))
    render(<PracticePage />, { wrapper: MemoryRouter })
    await press('New Question')
    await answer('Aspirin')
  }

  it('says a miss is on its way until the server has it', async () => {
    let arrive!: () => void
    vi.mocked(questionService.recordAttempt).mockReturnValue(new Promise<void>((resolve) => { arrive = resolve }))
    await miss()
    expect(result()).toBe('Not quiteSaving to Review...')

    await act(async () => arrive())
    expect(result()).toBe('Not quiteSaved to Review.')
  })

  it.each([
    ['online', true],
    ['offline', false],
  ])('says a miss that did not arrive is on this device (%s)', async (_name, online) => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(online)
    vi.mocked(questionService.recordAttempt).mockImplementation(unreachable)
    await miss()

    expect(result()).toBe(`Not quite${ON_DEVICE}`)
  })

  it('says so from the start when offline', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    vi.mocked(questionService.recordAttempt).mockReturnValue(new Promise(() => {}))
    await miss()

    expect(result()).toBe(`Not quite${ON_DEVICE}`)
  })

  it.each([400, 404])('says nothing of Review for a miss refused with %i', async (status) => {
    vi.mocked(questionService.recordAttempt).mockRejectedValue({ status })
    await miss()

    expect(result()).toBe('Not quite')
  })

  it('says nothing of Review for a question without a bank id', async () => {
    await miss('builtin-1')
    expect(result()).toBe('Not quite')
  })

  it.each([
    ['sent', () => Promise.resolve(), 'Not quiteSaved to Review.'],
    ['refused', () => Promise.reject({ status: 404 }), 'Not quite'],
  ])('follows a queued miss that is later %s while its card is open', async (_name, later, shown) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    setStudyDataUser('u1')
    vi.mocked(api.getMe).mockResolvedValue({ authenticated: true, userId: 'u1' })
    vi.mocked(questionService.recordAttempt).mockImplementationOnce(unreachable).mockImplementation(later)
    await miss()
    expect(result()).toBe(`Not quite${ON_DEVICE}`)

    await act(async () => { await syncQueue.flush() })

    expect(result()).toBe(shown)
    setStudyDataUser(null)
  })

  it('asks for the first planned question by itself, once even in StrictMode', async () => {
    render(<StrictMode><MemoryRouter><PracticePage planned={planned} /></MemoryRouter></StrictMode>)
    await settle()

    expect(screen.getByText('Which drug?')).toBeInTheDocument()
    expect(questionService.generate).toHaveBeenCalledTimes(1)
    expect(scroll).not.toHaveBeenCalled()
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
    expect(page()).toHaveClass('planned-question')
    expect(screen.getByRole('link', { name: 'Stop and go back to Today' })).toHaveAttribute('href', '/')
    expect(document.querySelector('.planned-count')).toHaveTextContent('0 of 3')

    await press('Change topic')
    expect(screen.getByRole('combobox', { name: 'Topic' })).toHaveValue('Management of Care')
    await press('Change topic')
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
  })

  it('loads for the new topic when it is changed before the first planned question arrives', async () => {
    vi.mocked(questionService.generate).mockReturnValue(new Promise(() => {}))
    render(<MemoryRouter><PracticePage planned={planned} /></MemoryRouter>)
    await settle()
    expect(screen.getByText('Loading your question...')).toBeInTheDocument()

    await press('Change topic')
    fireEvent.change(screen.getByRole('combobox', { name: 'Topic' }), { target: { value: 'Psychosocial Integrity' } })
    expect(screen.getByText('Loading your question...')).toBeInTheDocument()
    expect(screen.queryByText('Ready to Practice?')).not.toBeInTheDocument()
  })

  it('does not ask again once the planned questions are done', async () => {
    sessionStorage.setItem('nclex:planned:entry:Management of Care:3', '3')
    render(
      <MemoryRouter initialEntries={[{ pathname: '/', key: 'entry' }]}><PracticePage planned={planned} /></MemoryRouter>,
    )
    await settle()

    expect(questionService.generate).not.toHaveBeenCalled()
    expect(screen.getByRole('status')).toHaveTextContent('Done: 3 Management of Care questions answered.')
    expect(screen.queryByText('Ready to Practice?')).not.toBeInTheDocument()
    expect(page()).not.toHaveClass('planned-question')
  })

  it('offers to try again when the planned question will not load', async () => {
    vi.mocked(questionService.generate).mockRejectedValue(new Error('down'))
    vi.spyOn(offlineBank, 'getRandomQuestion').mockReturnValue(null)
    render(<MemoryRouter><PracticePage planned={planned} /></MemoryRouter>)
    await settle()
    expect(screen.getByText(/Could not generate a question/)).toBeInTheDocument()
    expect(page()).not.toHaveClass('planned-question')

    vi.mocked(questionService.generate).mockImplementation(async () => question())
    await press('Try again')

    expect(screen.getByText('Which drug?')).toBeInTheDocument()
  })

  it('says it is loading the planned question', async () => {
    vi.mocked(questionService.generate).mockReturnValue(new Promise(() => {}))
    render(<MemoryRouter><PracticePage planned={planned} /></MemoryRouter>)
    await settle()

    expect(screen.getByText('Loading your question...')).toBeInTheDocument()
  })
})

describe('PracticePage after a change of filter', () => {
  const pause = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
  const choose = (name: string, value: string) => act(async () => {
    fireEvent.change(screen.getByRole('combobox', { name }), { target: { value } })
  })
  const asked = () => vi.mocked(questionService.generate).mock.calls.map(([options]) => options)
  const scrolled = vi.fn()

  beforeEach(() => {
    vi.useFakeTimers()
    let n = 0
    vi.mocked(questionService.generate).mockReset().mockImplementation(async (options) => ({
      ...question(`00000000-0000-4000-8000-00000000000${++n}`),
      stem: `${options.topic} question`,
      topic: options.topic,
    }))
    vi.mocked(questionService.generateBatch).mockReset().mockResolvedValue([])
    vi.mocked(questionService.getSubtopics).mockReset().mockResolvedValue(['Delegation'])
    vi.mocked(questionService.recordAttempt).mockReset().mockResolvedValue(undefined)
    vi.mocked(api.appendHistory).mockResolvedValue(undefined as never)
    vi.mocked(api.getQuestionFlag).mockRejectedValue({ status: 404 })
    vi.mocked(api.findTextbookChapters).mockResolvedValue([])
    vi.mocked(api.getStudyPlan).mockReturnValue(new Promise(() => {}))
    vi.mocked(api.getFlags).mockReturnValue(new Promise(() => {}))
    localStorage.clear()
    scrolled.mockReset()
    HTMLElement.prototype.scrollIntoView = scrolled
  })

  afterEach(() => {
    vi.useRealTimers()
    delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView
  })

  // The choices stay with an open question only when it came from the study plan.
  async function open() {
    const view = render(<PracticePage planned={{ topic: 'Pharmacological Therapies', count: 30 }} />, { wrapper: MemoryRouter })
    await pause(10)
    await press('Change topic')
    return view
  }

  it('asks for nothing when nothing has been asked for', async () => {
    render(<PracticePage />, { wrapper: MemoryRouter })
    await pause(10)
    await choose('Topic', 'Psychosocial Integrity')
    await pause(1000)

    expect(screen.getByRole('button', { name: 'New Question' })).toBeEnabled()
    expect(questionService.generate).not.toHaveBeenCalled()
  })

  it('removes the question at once, asks once after a pause, and leaves the page and focus alone', async () => {
    await open()
    scrolled.mockClear()

    const topic = screen.getByRole('combobox', { name: 'Topic' })
    topic.focus()
    await choose('Topic', 'Psychosocial Integrity')
    expect(screen.queryByText('Pharmacological Therapies question')).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Loading your question...')
    await pause(400)
    await choose('Clinical judgment step', 'take_action')
    await pause(400)
    expect(asked()).toHaveLength(1)
    await pause(100)

    expect(screen.getByText('Psychosocial Integrity question')).toBeInTheDocument()
    expect(asked()).toHaveLength(2)
    expect(asked()[1]).toMatchObject({ topic: 'Psychosocial Integrity', ncjmmStep: 'take_action' })
    expect(scrolled).not.toHaveBeenCalled()
    expect(topic).toHaveFocus()

    // The student's own request moves to the new question as before.
    await press('Skip')
    expect(scrolled).toHaveBeenCalledWith({ block: 'start' })
  })

  it('ends with a matching question after a quick change back', async () => {
    await open()

    await choose('Topic', 'Psychosocial Integrity')
    await choose('Topic', 'Pharmacological Therapies')
    await pause(500)

    expect(screen.getByText('Pharmacological Therapies question')).toBeInTheDocument()
    expect(asked().map((o) => o.topic)).toEqual(['Pharmacological Therapies', 'Pharmacological Therapies'])
  })

  it('uses a saved question that arrived during the pause', async () => {
    await open()
    vi.mocked(questionService.generateBatch).mockResolvedValueOnce([
      { ...question('00000000-0000-4000-8000-000000000099'), stem: 'A saved one' },
    ])

    await choose('Question type', 'sata')
    await pause(500)

    expect(screen.getByText('A saved one')).toBeInTheDocument()
    expect(screen.queryByText('Loading your question...')).not.toBeInTheDocument()
    expect(asked()).toHaveLength(1)
  })

  it('tries again by itself when there is an error showing', async () => {
    vi.mocked(questionService.generate).mockRejectedValueOnce(new Error('down'))
    vi.spyOn(offlineBank, 'getRandomQuestion').mockReturnValue(null)
    await open()
    expect(screen.getByText(/Could not generate a question/)).toBeInTheDocument()

    await choose('Topic', 'Psychosocial Integrity')
    await pause(500)

    expect(screen.getByText('Psychosocial Integrity question')).toBeInTheDocument()
    vi.restoreAllMocks()
  })

  it('waits for New Question after a failure where the filters are the page', async () => {
    vi.mocked(questionService.generate).mockRejectedValueOnce(new Error('down'))
    vi.spyOn(offlineBank, 'getRandomQuestion').mockReturnValue(null)
    render(<PracticePage />, { wrapper: MemoryRouter })
    await press('New Question')
    const topic = screen.getByRole('combobox', { name: 'Topic' })
    topic.focus()

    await choose('Topic', 'Psychosocial Integrity')
    await pause(1000)

    expect(screen.queryByText(/Could not generate a question/)).not.toBeInTheDocument()
    expect(topic).toBeInTheDocument()
    expect(topic).toHaveFocus()
    expect(asked()).toHaveLength(1)

    await press('New Question')
    expect(screen.getByText('Psychosocial Integrity question')).toBeInTheDocument()
    vi.restoreAllMocks()
  })

  /** Requests that may write a question: single ones, and batches not limited to saved ones. */
  const written = () => [
    ...asked(),
    ...vi.mocked(questionService.generateBatch).mock.calls.map(([options]) => options).filter((o) => !o.savedOnly),
  ]

  it('writes only the one question for a narrow selection until the student asks for more', async () => {
    await open()
    await choose('Clinical judgment step', 'take_action')
    vi.mocked(questionService.generate).mockClear()
    vi.mocked(questionService.generateBatch).mockClear()
    await pause(1000)

    expect(screen.getByText('Pharmacological Therapies question')).toBeInTheDocument()
    expect(written()).toHaveLength(1)

    await press('Skip')
    // The one asked for, and writing ahead.
    expect(asked()).toHaveLength(2)
    expect(written().length).toBeGreaterThan(2)
  })

  it('starts writing ahead for a narrow selection once the student answers', async () => {
    await open()
    await choose('Clinical judgment step', 'take_action')
    await pause(500)
    vi.mocked(questionService.generateBatch).mockClear()

    await answer('Digoxin')
    await pause(10)

    const batches = vi.mocked(questionService.generateBatch).mock.calls.map(([options]) => options)
    expect(batches.some((o) => !o.savedOnly && o.ncjmmStep === 'take_action')).toBe(true)
  })

  it('writes one question for each sub-topic the student passes through', async () => {
    vi.mocked(questionService.getSubtopics).mockResolvedValue(['Delegation', 'Triage'])
    await open()
    await choose('Sub-topic', 'Delegation')
    vi.mocked(questionService.generate).mockClear()
    vi.mocked(questionService.generateBatch).mockClear()
    await pause(1000)
    await choose('Sub-topic', 'Triage')
    await pause(1000)

    expect(written().map((o) => o.subtopic)).toEqual(['Delegation', 'Triage'])
  })

  it('writes nothing ahead when a narrow selection gets its question from the saved ones', async () => {
    await open()
    vi.mocked(questionService.generate).mockClear()
    let arrive!: (batch: GeneratedQuestion[]) => void
    vi.mocked(questionService.generateBatch).mockClear().mockReturnValueOnce(new Promise((resolve) => { arrive = resolve }))

    await choose('Clinical judgment step', 'take_action')
    // The saved ones are still on their way when the pause ends.
    await pause(600)
    await act(async () => { arrive([{ ...question('00000000-0000-4000-8000-000000000099'), stem: 'A saved one' }]) })
    await pause(10)

    expect(screen.getByText('A saved one')).toBeInTheDocument()
    expect(written()).toHaveLength(0)
  })

  it('asks for nothing once the student has left', async () => {
    const view = await open()
    await choose('Topic', 'Psychosocial Integrity')
    view.unmount()
    await pause(1000)

    expect(asked()).toHaveLength(1)
  })
})

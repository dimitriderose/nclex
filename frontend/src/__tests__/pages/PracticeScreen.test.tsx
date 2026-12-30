import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { StrictMode } from 'react'
import { render, screen, act, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { PracticePage } from '../../pages/PracticePage'
import { api } from '../../services/api'
import { questionService } from '../../services/question-service'
import { offlineBank } from '../../services/offline-bank'
import type { GeneratedQuestion } from '../../types/content'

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

  it.each([
    [true, BANK_ID, 'Saved to Review.'],
    [false, BANK_ID, "It will be saved to Review when you're back online."],
    [true, 'builtin-1', null],
  ])('says where a miss goes (online %s, id %s)', async (online, id, note) => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(online)
    vi.mocked(questionService.generate).mockResolvedValue(question(id))
    render(<PracticePage />, { wrapper: MemoryRouter })
    await press('New Question')
    await answer('Aspirin')

    expect(document.querySelector('.question-result')!.textContent).toBe(`Not quite${note ?? ''}`)
  })

  it('asks for the first planned question by itself, once even in StrictMode', async () => {
    render(<StrictMode><MemoryRouter><PracticePage planned={planned} greetingName="Sam" /></MemoryRouter></StrictMode>)
    await settle()

    expect(screen.getByText('Which drug?')).toBeInTheDocument()
    expect(questionService.generate).toHaveBeenCalledTimes(1)
    expect(scroll).not.toHaveBeenCalled()
    expect(screen.queryByRole('heading', { name: 'Hi, Sam' })).not.toBeInTheDocument()
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
    expect(page()).toHaveClass('planned-question')
    expect(screen.getByRole('link', { name: 'Stop and go back to Today' })).toHaveAttribute('href', '/')
    expect(document.querySelector('.planned-count')).toHaveTextContent('0 of 3')

    await press('Change topic')
    expect(screen.getByRole('combobox', { name: 'Topic' })).toHaveValue('Management of Care')
    await press('Change topic')
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
  })

  it('says what to do when the topic is changed before the first planned question arrives', async () => {
    vi.mocked(questionService.generate).mockReturnValue(new Promise(() => {}))
    render(<MemoryRouter><PracticePage planned={planned} /></MemoryRouter>)
    await settle()
    expect(screen.getByText('Loading your question...')).toBeInTheDocument()

    await press('Change topic')
    fireEvent.change(screen.getByRole('combobox', { name: 'Topic' }), { target: { value: 'Psychosocial Integrity' } })
    expect(screen.queryByText('Loading your question...')).not.toBeInTheDocument()
    expect(screen.getByText('Ready to Practice?')).toBeInTheDocument()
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

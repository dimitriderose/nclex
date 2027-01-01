import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, act, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { TodayPage } from '../../pages/TodayPage'
import { offlineBank } from '../../services/offline-bank'
import { offlineSaved } from '../../services/offline-saved'
import { startViewing, stopViewing } from '../../services/session'
import type { FlaggedQuestion, StudyPlan } from '../../types'
import type { GeneratedQuestion } from '../../types/content'

vi.mock('../../services/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))

const mockGetPlan = vi.fn()
const mockGetFlags = vi.fn()
vi.mock('../../services/api', () => ({
  api: { getStudyPlan: () => mockGetPlan(), getFlags: () => mockGetFlags() },
}))

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)) })

const item = {
  topic: 'Pharmacological Therapies',
  questionCount: 8,
  estimatedMinutes: 12,
  reading: { bookKey: 'pharmacology', bookTitle: 'Nursing Pharmacology', title: '6.7 Cardiac Glycosides', href: 'c.xhtml' },
}
const plan = (overrides: Record<string, unknown> = {}) => ({
  examStatus: 'UPCOMING',
  examDate: '2027-02-10',
  daysToExam: 42,
  answeredToday: 12,
  dailyQuestionGoal: 20,
  items: [item],
  ...overrides,
}) as unknown as StudyPlan

const flag = (id: string, category = 'CONFUSED') => ({ id, category, question: {}, topic: 't' }) as unknown as FlaggedQuestion

async function renderToday() {
  render(<TodayPage greetingName="Sam" />, { wrapper: MemoryRouter })
  await settle()
}
const link = (name: string | RegExp) => screen.getByRole('link', { name })

describe('TodayPage', () => {
  beforeEach(() => {
    mockGetPlan.mockReset().mockResolvedValue(plan())
    mockGetFlags.mockReset().mockResolvedValue([])
    localStorage.clear()
  })

  it('shows the goal in progress, what is next and the reading', async () => {
    await renderToday()

    expect(screen.getByRole('heading', { name: 'Hi, Sam' })).toBeInTheDocument()
    expect(link('42 days to your NCLEX')).toHaveAttribute('href', '/plan')
    expect(screen.getByRole('heading', { name: 'Today: 12 of 20 questions done' })).toBeInTheDocument()
    expect(screen.getByRole('progressbar', { name: 'Daily goal' })).toHaveAttribute('aria-valuenow', '12')
    expect(screen.getByText('Next: Pharmacological Therapies, 8 questions, about 12 minutes')).toBeInTheDocument()
    expect(link('Continue')).toHaveAttribute('href', '/?topic=Pharmacological+Therapies&count=8')
    expect(link('6.7 Cardiac Glycosides')).toHaveAttribute('href', '/library?book=pharmacology&chapter=c.xhtml')
    expect(link('Choose my own topic')).toHaveAttribute('href', '/practice')
    expect(screen.queryByText(/to review/)).not.toBeInTheDocument()
    expect(document.body.textContent).not.toContain('%')
  })

  it('says Start before anything is answered, and leaves out a missing reading', async () => {
    mockGetPlan.mockResolvedValue(plan({ answeredToday: 0, items: [{ ...item, questionCount: 1, estimatedMinutes: 1, reading: null }] }))
    await renderToday()

    expect(link('Start')).toBeInTheDocument()
    expect(screen.getByText(/1 question, about 1 minute$/)).toBeInTheDocument()
    expect(screen.queryByText('Read before you practice')).not.toBeInTheDocument()
  })

  it.each([
    ['the plan is empty', { answeredToday: 20, items: [] }],
    ['the count has reached the goal', { answeredToday: 20 }],
  ])('says the goal is done when %s', async (_name, changes) => {
    mockGetPlan.mockResolvedValue(plan(changes))
    await renderToday()

    expect(screen.getByText("You've reached today's goal.")).toBeInTheDocument()
    expect(link('Keep practicing')).toHaveAttribute('href', '/practice')
    expect(screen.queryByRole('link', { name: 'Continue' })).not.toBeInTheDocument()
  })

  it.each([
    [{ examDate: null, examStatus: 'NOT_SET', daysToExam: null }, 'Set your exam date'],
    [{ examStatus: 'PAST', daysToExam: null }, 'Your exam date has passed. Set a new one if you are testing again.'],
  ])('links to the plan for the exam date %o', async (changes, name) => {
    mockGetPlan.mockResolvedValue(plan(changes))
    await renderToday()

    expect(link(name)).toHaveAttribute('href', '/plan')
  })

  it.each([
    [['a'], '1 question to review', 'Ones you missed or flagged'],
    [['a', 'b'], '2 questions to review', 'Ones you missed or flagged'],
  ])('counts what is due: %o', async (ids, title, note) => {
    mockGetFlags.mockResolvedValue(ids.map((id) => flag(id)))
    await renderToday()

    expect(link(new RegExp(title))).toHaveAttribute('href', '/review')
    expect(screen.getByText(note)).toBeInTheDocument()
  })

  it.each([
    [[flag('a', 'FLASHCARD')], '1 item to review'],
    [[flag('a', 'FLASHCARD'), flag('b')], '2 items to review'],
  ])('does not call flashcards questions', async (flags, title) => {
    mockGetFlags.mockResolvedValue(flags)
    await renderToday()

    expect(link(new RegExp(title))).toBeInTheDocument()
    expect(screen.getByText('Questions and flashcards due today')).toBeInTheDocument()
  })

  it('holds the card while loading, without offering anything wrong', async () => {
    mockGetPlan.mockReturnValue(new Promise(() => {}))
    await renderToday()

    expect(screen.getByText("Loading today's plan...")).toHaveAttribute('role', 'status')
    expect(screen.queryByRole('link', { name: /Start|Continue|exam/ })).not.toBeInTheDocument()
  })

  it('offers practice and keeps the reviews when the plan cannot be loaded, then recovers', async () => {
    mockGetPlan.mockRejectedValue(new Error('offline'))
    mockGetFlags.mockResolvedValue([flag('a')])
    await renderToday()

    expect(link('Start practicing')).toHaveAttribute('href', '/practice')
    expect(link(/1 question to review/)).toBeInTheDocument()
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    mockGetPlan.mockResolvedValue(plan())
    fireEvent(window, new Event('online'))
    await settle()

    expect(link('Continue')).toBeInTheDocument()
  })
})

describe('TodayPage offline line', () => {
  const question = (id: string, extra: Record<string, unknown> = {}) =>
    ({ id, type: 'mc', stem: 'Which?', options: [{ id: 'a' }, { id: 'b' }], topic: 't', ...extra }) as unknown as GeneratedQuestion
  const questions = (n: number) => Array.from({ length: n }, (_, i) => question(`q${i}`))
  const study = (id: string) => ({
    id, questions: [{ type: 'trend', data: { timepoints: [{ time: '1', data: { HR: '1' } }], options: ['a', 'b'], correct: 'a' } }],
  })
  const saveCases = (n: number) =>
    localStorage.setItem('nclex:offline_cases', JSON.stringify(Array.from({ length: n }, (_, i) => study(`c${i}`))))
  const line = () => document.querySelector('.today-offline')
  const connection = (online: boolean) => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(online)
    act(() => { window.dispatchEvent(new Event(online ? 'online' : 'offline')) })
  }

  beforeEach(() => {
    mockGetPlan.mockReset().mockResolvedValue(plan())
    mockGetFlags.mockReset().mockResolvedValue([])
    localStorage.clear()
  })
  afterEach(() => vi.restoreAllMocks())

  it.each([
    [85, 12, 'Saved for offline: 85 questions, 12 case studies'],
    [1, 1, 'Saved for offline: 1 question, 1 case study'],
    [0, 2, 'Saved for offline: 2 case studies'],
    [3, 0, 'Saved for offline: 3 questions'],
    [0, 0, 'Nothing saved for offline yet.'],
  ])('says what is saved (%i, %i)', async (q, c, text) => {
    offlineBank.setBank(questions(q))
    saveCases(c)
    await renderToday()

    expect(line()).toHaveTextContent(text)
    expect(line()!.textContent).toBe(text)
    expect(line()).toHaveAttribute('role', 'status')
  })

  it.each([
    [85, 12, 'You can practice 85 questions and 12 case studies offline.'],
    [1, 0, 'You can practice 1 question offline.'],
    [0, 0, 'Nothing saved. Connect to the internet to practice.'],
  ])('says what can be practiced offline (%i, %i)', async (q, c, text) => {
    offlineBank.setBank(questions(q))
    saveCases(c)
    await renderToday()
    connection(false)

    expect(line()!.textContent).toBe(text)
  })

  it('counts only what can be used', async () => {
    offlineBank.setBank([
      question('a'), question('a'),
      question('no-stem', { stem: ' ' }),
      question('no-options', { options: [] }),
      question('no-sum', { type: 'dosage', options: [] }),
      question('sum', { type: 'dosage', options: [], calculation: { correctAnswer: 1 } }),
    ])
    localStorage.setItem('nclex:offline_cases', JSON.stringify([study('c'), { id: 'empty', questions: [] }]))
    await renderToday()

    expect(line()!.textContent).toBe('Saved for offline: 2 questions, 1 case study')
  })

  it('follows a save as it happens, without waiting', async () => {
    await renderToday()
    let done!: () => void
    act(() => { done = offlineSaved.begin() })
    // Nothing has arrived yet.
    expect(line()!.textContent).toBe('Nothing saved for offline yet.')

    act(() => offlineBank.setBank(questions(20)))
    expect(line()!.textContent).toBe('Saving for offline: 20 questions so far')

    act(() => done())
    expect(line()!.textContent).toBe('Saved for offline: 20 questions')

    act(() => offlineBank.clearBank())
    expect(line()!.textContent).toBe('Nothing saved for offline yet.')
  })

  it("is still there when today's plan fails to load", async () => {
    mockGetPlan.mockRejectedValue(new Error('down'))
    offlineBank.setBank(questions(2))
    await renderToday()

    expect(screen.getByText("Today's plan couldn't be loaded.")).toBeInTheDocument()
    expect(line()!.textContent).toBe('Saved for offline: 2 questions')
  })

  it('is hidden while an admin views a student', async () => {
    startViewing('token', () => {})
    await renderToday()
    stopViewing()

    expect(line()).not.toBeInTheDocument()
  })
})

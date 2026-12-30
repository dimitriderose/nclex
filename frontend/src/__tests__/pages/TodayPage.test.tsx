import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, act, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { TodayPage } from '../../pages/TodayPage'
import type { FlaggedQuestion, StudyPlan } from '../../types'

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

    expect(screen.getByRole('status')).toHaveTextContent("Loading today's plan...")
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

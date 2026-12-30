import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, act, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { HomeSummary } from '../../components/HomeSummary'
import { startViewing, stopViewing } from '../../services/session'
import { syncQueue } from '../../services/sync-queue'
import { setStudyDataUser } from '../../services/user-study-data'
import type { FlaggedQuestion, StudyPlan } from '../../types'

vi.mock('../../services/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))

const mockGetPlan = vi.fn()
const mockGetFlags = vi.fn()
vi.mock('../../services/api', () => ({
  api: {
    getStudyPlan: () => mockGetPlan(),
    getFlags: () => mockGetFlags(),
  },
}))

// Lets the wait for a sync, and then the requests, finish.
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)) })

const plan = (overrides: Partial<StudyPlan> = {}) => ({
  examStatus: 'UPCOMING',
  examDate: '2027-01-13',
  daysToExam: 14,
  firstAnsweredOn: '2026-12-16',
  answeredToday: 23,
  dailyQuestionGoal: 30,
  ...overrides,
}) as StudyPlan

const flag = (id: string) => ({ id, category: 'CONFUSED', question: {}, topic: 't' }) as unknown as FlaggedQuestion

async function renderSummary() {
  const view = render(<HomeSummary saves={0} />, { wrapper: MemoryRouter })
  await settle()
  return view
}

describe('HomeSummary due count and the saved copy', () => {
  const due = () => screen.queryByRole('link', { name: /due for review/ })
  const copy = () => localStorage.getItem('nclex:review_flags:user:s1')

  beforeEach(() => {
    mockGetPlan.mockReset().mockRejectedValue(new TypeError('Offline'))
    mockGetFlags.mockReset().mockResolvedValue([flag('a'), flag('b')])
    localStorage.clear()
    setStudyDataUser('s1', true)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    stopViewing()
    setStudyDataUser(null)
  })

  it('counts from the copy saved on the device when offline', async () => {
    const view = await renderSummary()
    expect(copy()).not.toBeNull()
    view.unmount()

    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    mockGetFlags.mockReset().mockRejectedValue(new TypeError('Offline'))
    await renderSummary()

    expect(due()).toHaveTextContent('2 due for review')
    expect(mockGetFlags).not.toHaveBeenCalled()
  })

  it('leaves the copy alone while an admin views a student', async () => {
    startViewing('token', () => {})
    await renderSummary()

    expect(due()).toHaveTextContent('2 due for review')
    expect(copy()).toBeNull()
  })
})

describe('HomeSummary', () => {
  beforeEach(() => {
    mockGetPlan.mockReset().mockResolvedValue(plan())
    mockGetFlags.mockReset().mockResolvedValue([])
    localStorage.clear()
  })

  it('shows the countdown with time gone by, the daily goal and what is due', async () => {
    mockGetFlags.mockResolvedValue([flag('a'), flag('b')])
    const { container } = await renderSummary()

    expect(screen.getByText('14 days to your NCLEX')).toBeInTheDocument()
    expect(container.querySelector('.exam-bar > div')).toHaveStyle({ width: '50%' })
    expect(screen.getByRole('progressbar', { name: 'Daily goal' })).toHaveAttribute('aria-valuenow', '23')
    expect(screen.getByText('23 of 30 questions today')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '2 due for review' })).toHaveAttribute('href', '/review')
  })

  it('drops the goal once it is reached', async () => {
    const { rerender } = await renderSummary()
    mockGetPlan.mockResolvedValue(plan({ answeredToday: 30 }))
    rerender(<HomeSummary saves={1} />)
    await settle()

    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
    expect(screen.getByText('14 days to your NCLEX')).toBeInTheDocument()
  })

  it('has no bar without a first answered day, as from an older backend', async () => {
    mockGetPlan.mockResolvedValue(plan({ firstAnsweredOn: undefined }))
    const { container } = await renderSummary()

    expect(screen.getByText('14 days to your NCLEX')).toBeInTheDocument()
    expect(container.querySelector('.exam-bar')).not.toBeInTheDocument()
  })

  it('wishes luck on the day', async () => {
    mockGetPlan.mockResolvedValue(plan({ examStatus: 'TODAY', daysToExam: 0 }))
    await renderSummary()

    expect(screen.getByText('Your NCLEX is today. Good luck!')).toBeInTheDocument()
  })

  it('renders nothing when there is nothing to show', async () => {
    mockGetPlan.mockResolvedValue(plan({ examStatus: 'PAST', answeredToday: 30 }))
    const { container } = await renderSummary()

    expect(container).toBeEmptyDOMElement()
  })

  it('leaves out only the part that fails to load', async () => {
    mockGetPlan.mockRejectedValue(new Error('offline'))
    mockGetFlags.mockResolvedValue([flag('a')])
    await renderSummary()

    expect(screen.getByRole('link', { name: '1 due for review' })).toBeInTheDocument()
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
  })

  it('keeps the plan when flags fail to load', async () => {
    mockGetFlags.mockRejectedValue(new Error('offline'))
    await renderSummary()

    expect(screen.getByText('23 of 30 questions today')).toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it("adds today's unsent answers, also while the server can't be reached", async () => {
    const { rerender } = await renderSummary()
    mockGetPlan.mockRejectedValue(new Error('offline'))
    const yesterday = new Date()
    yesterday.setDate(yesterday.getDate() - 1)
    syncQueue.enqueue('history_append', { timestamp: new Date().toISOString() })
    syncQueue.enqueue('history_append', { timestamp: yesterday.toISOString() })
    syncQueue.enqueue('attempt_record', { attemptedAt: new Date().toISOString() })
    rerender(<HomeSummary saves={1} />)
    await settle()

    expect(screen.getByText('24 of 30 questions today')).toBeInTheDocument()
  })

  it('waits for a running sync before counting', async () => {
    let finish!: () => void
    const settled = vi.spyOn(syncQueue, 'settled').mockReturnValue(new Promise((resolve) => { finish = resolve }))
    syncQueue.enqueue('history_append', { timestamp: new Date().toISOString() })
    await renderSummary()
    expect(mockGetPlan).not.toHaveBeenCalled()

    syncQueue.clearQueue()
    finish()
    await settle()
    settled.mockRestore()

    expect(screen.getByText('23 of 30 questions today')).toBeInTheDocument()
  })

  it('loads again when the student comes back, as on the next day', async () => {
    await renderSummary()
    mockGetPlan.mockResolvedValue(plan({ answeredToday: 0, daysToExam: 13 }))
    mockGetFlags.mockResolvedValue([flag('a')])
    fireEvent(document, new Event('visibilitychange'))
    await settle()

    expect(screen.getByText('0 of 30 questions today')).toBeInTheDocument()
    expect(screen.getByText('13 days to your NCLEX')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '1 due for review' })).toBeInTheDocument()
  })
})

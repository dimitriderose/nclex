import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, act, fireEvent } from '@testing-library/react'
import { useTodaySummary } from '../../hooks/useTodaySummary'
import { noteNoAnswer, onReconnect } from '../../services/connection'
import { patchReviewCopy } from '../../services/review-store'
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

function Summary() {
  const { plan, today, due } = useTodaySummary()
  return (
    <>
      {plan && <p>{today} of {plan.dailyQuestionGoal} questions today, {plan.daysToExam} days left</p>}
      {due > 0 && <p>{due} due for review</p>}
    </>
  )
}

const comeBack = () => fireEvent(document, new Event('visibilitychange'))

async function renderSummary() {
  const view = render(<Summary />)
  await settle()
  return view
}

describe('useTodaySummary due count and the saved copy', () => {
  const due = () => screen.queryByText(/due for review/)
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

  it('follows a change to the copy, as the bar does', async () => {
    await renderSummary()
    act(() => patchReviewCopy('a', null))
    expect(due()).toHaveTextContent('1 due for review')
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

  it("leaves the copy and the admin's unsent answers out while they view a student", async () => {
    syncQueue.enqueue('history_append', { timestamp: new Date().toISOString() })
    mockGetPlan.mockResolvedValue(plan())
    startViewing('token', () => {})
    await renderSummary()

    expect(screen.getByText(/23 of 30 questions today/)).toBeInTheDocument()

    expect(due()).toHaveTextContent('2 due for review')
    expect(copy()).toBeNull()
  })
})

describe('useTodaySummary', () => {
  beforeEach(() => {
    mockGetPlan.mockReset().mockResolvedValue(plan())
    mockGetFlags.mockReset().mockResolvedValue([])
    localStorage.clear()
  })

  it('leaves out only the part that fails to load', async () => {
    mockGetPlan.mockRejectedValue(new Error('offline'))
    mockGetFlags.mockResolvedValue([flag('a')])
    await renderSummary()

    expect(screen.getByText('1 due for review')).toBeInTheDocument()
    expect(screen.queryByText(/questions today/)).not.toBeInTheDocument()
  })

  it('keeps the plan when flags fail to load', async () => {
    mockGetFlags.mockRejectedValue(new Error('offline'))
    await renderSummary()

    expect(screen.getByText(/23 of 30 questions today/)).toBeInTheDocument()
    expect(screen.queryByText(/due for review/)).not.toBeInTheDocument()
  })

  it("adds today's unsent answers, also while the server can't be reached", async () => {
    await renderSummary()
    mockGetPlan.mockRejectedValue(new Error('offline'))
    const yesterday = new Date()
    yesterday.setDate(yesterday.getDate() - 1)
    syncQueue.enqueue('history_append', { timestamp: new Date().toISOString() })
    syncQueue.enqueue('history_append', { timestamp: yesterday.toISOString() })
    syncQueue.enqueue('attempt_record', { attemptedAt: new Date().toISOString() })
    comeBack()
    await settle()

    expect(screen.getByText(/24 of 30 questions today/)).toBeInTheDocument()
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

    expect(screen.getByText(/23 of 30 questions today/)).toBeInTheDocument()
  })

  it('loads again when the student comes back, as on the next day', async () => {
    await renderSummary()
    mockGetPlan.mockResolvedValue(plan({ answeredToday: 0, daysToExam: 13 }))
    mockGetFlags.mockResolvedValue([flag('a')])
    comeBack()
    await settle()

    expect(screen.getByText('0 of 30 questions today, 13 days left')).toBeInTheDocument()
    expect(screen.getByText('1 due for review')).toBeInTheDocument()
  })
})

describe('useTodaySummary when the server comes back', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    mockGetPlan.mockReset().mockResolvedValue(plan())
    mockGetFlags.mockReset().mockResolvedValue([])
    localStorage.clear()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('loads again by itself, after the send has started', async () => {
    const order: string[] = []
    mockGetPlan.mockImplementation(async () => { order.push('load'); return plan() })
    const fetched = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'))
    render(<Summary />)
    const unwatch = onReconnect(() => order.push('send'), { sends: true })
    await act(async () => {
      noteNoAnswer()
      await vi.advanceTimersByTimeAsync(2_000)
    })
    order.length = 0

    fetched.mockResolvedValue(new Response(JSON.stringify({ status: 'UP' })))
    await act(() => vi.advanceTimersByTimeAsync(5_000))
    await act(() => vi.advanceTimersByTimeAsync(10))

    expect(order).toEqual(['send', 'load'])
    unwatch()
  })
})

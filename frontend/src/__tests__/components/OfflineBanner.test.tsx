import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import { OfflineBanner, SyncStatusIndicator } from '../../components/OfflineBanner'
import { noteNoAnswer } from '../../services/connection'
import { syncQueue } from '../../services/sync-queue'
import { setStudyDataUser } from '../../services/user-study-data'
import type { SyncQueueItem } from '../../types/content'

// Mock the useOnlineStatus hook
const mockTriggerSync = vi.fn().mockResolvedValue(undefined)
const mockHookReturn = {
  isOnline: true,
  queueLength: 0,
  lastSyncAt: null as string | null,
  triggerSync: mockTriggerSync,
}

const mockRefreshReviewCopy = vi.fn()
vi.mock('../../services/review-store', () => ({ refreshReviewCopy: () => mockRefreshReviewCopy() }))

vi.mock('../../hooks/useOnlineStatus', () => ({
  useOnlineStatus: () => mockHookReturn,
}))

// Mock CSS import
vi.mock('../../components/OfflineBanner.css', () => ({}))

const browser = (online: boolean) => vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(online)
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
const add = (type: SyncQueueItem['type'], payload: Record<string, unknown> = {}) => syncQueue.enqueue(type, payload)
const answerOne = (at: string) => {
  add('attempt_record', { attemptedAt: at })
  add('history_append', { timestamp: at })
}

describe('OfflineBanner', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    localStorage.clear()
    setStudyDataUser('u1')
    mockHookReturn.isOnline = true
    mockTriggerSync.mockClear()
  })
  afterEach(() => {
    vi.useRealTimers()
    setStudyDataUser(null)
  })

  it('tries to send what has been left over, and only then says so', async () => {
    const { container } = render(<OfflineBanner />)
    answerOne('2027-01-01T10:00:00Z')
    await wait(5_000)
    expect(mockTriggerSync).not.toHaveBeenCalled()
    expect(container.firstChild).toBeNull()

    await wait(5_000)
    expect(mockTriggerSync).toHaveBeenCalledOnce()
    expect(screen.getByText("1 answer hasn't been sent yet.")).toBeInTheDocument()
  })

  it.each([
    [['case_result'] as const, "2 answers haven't been sent yet."],
    [['question_flag'] as const, "2 changes haven't been sent yet."],
    [['report_create'] as const, "2 changes haven't been sent yet."],
  ])('counts an answer once, beside %s', async (others, words) => {
    render(<OfflineBanner />)
    answerOne('2027-01-01T10:00:00Z')
    others.forEach((type) => add(type))
    await wait(10_000)

    expect(screen.getByText(words)).toBeInTheDocument()
  })

  it('stays hidden when the attempt sends them', async () => {
    mockTriggerSync.mockImplementationOnce(async () => syncQueue.saveQueue([]))
    const { container } = render(<OfflineBanner />)
    add('case_result')
    await wait(10_000)

    expect(mockTriggerSync).toHaveBeenCalledOnce()
    expect(container.firstChild).toBeNull()
  })

  it('tries by itself at most once a minute, and on Send now', async () => {
    render(<OfflineBanner />)
    add('case_result')
    await wait(10_000)
    await wait(55_000)
    expect(mockTriggerSync).toHaveBeenCalledTimes(1)
    await wait(5_000)
    expect(mockTriggerSync).toHaveBeenCalledTimes(2)

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Send now' })) })
    expect(mockTriggerSync).toHaveBeenCalledTimes(3)
  })

  it('is hidden while disconnected, and does not try', async () => {
    const { container, rerender } = render(<OfflineBanner />)
    add('case_result')
    await wait(10_000)
    mockHookReturn.isOnline = false
    rerender(<OfflineBanner />)
    await wait(120_000)

    expect(container.firstChild).toBeNull()
    expect(mockTriggerSync).toHaveBeenCalledOnce()
  })
})

describe('SyncStatusIndicator', () => {
  beforeEach(() => {
    mockHookReturn.isOnline = true
    mockHookReturn.queueLength = 0
  })
  // Not restoreAllMocks, which would also empty mockTriggerSync.
  let spy: ReturnType<typeof browser> | undefined
  afterEach(() => spy?.mockRestore())

  it('shows nothing while online', () => {
    mockHookReturn.queueLength = 5
    render(<SyncStatusIndicator />)
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
  })

  it('shows the amber Offline sign, and drops it once back online', () => {
    spy = browser(false)
    const { container, rerender } = render(<SyncStatusIndicator />)
    expect(screen.getByRole('status')).toHaveTextContent('Offline')
    expect(container.querySelector('.offline-pill svg')).toBeInTheDocument()

    spy.mockReturnValue(true)
    rerender(<SyncStatusIndicator />)
    expect(screen.queryByText('Offline')).not.toBeInTheDocument()
  })

  it("says Can't connect while the server is down", async () => {
    vi.useFakeTimers()
    const fetched = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'))
    render(<SyncStatusIndicator />)
    await act(async () => {
      noteNoAnswer()
      await vi.advanceTimersByTimeAsync(2_000)
    })
    expect(screen.getByRole('status')).toHaveTextContent("Can't connect")

    fetched.mockResolvedValue(new Response(JSON.stringify({ status: 'UP' })))
    await act(() => vi.advanceTimersByTimeAsync(5_000))
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
    fetched.mockRestore()
    vi.useRealTimers()
  })

  describe('on return', () => {
    beforeEach(() => {
      vi.useFakeTimers()
      localStorage.clear()
      setStudyDataUser('u1')
      vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({ status: 'UP' })))
    })
    afterEach(() => {
      vi.mocked(globalThis.fetch).mockRestore()
      vi.useRealTimers()
      setStudyDataUser(null)
    })

    const comeBack = () => act(async () => { window.dispatchEvent(new Event('online')) })
    const flushes = (failed: number, sends = true) =>
      vi.spyOn(syncQueue, 'flush').mockImplementation(async () => {
        if (sends) syncQueue.saveQueue([])
        return { success: sends ? 1 : 0, failed }
      })

    it('says Answers saved for about 4 s once what waited has gone', async () => {
      const flush = flushes(0)
      render(<SyncStatusIndicator />)
      add('case_result')
      await comeBack()
      expect(screen.getByRole('status')).toHaveTextContent('Answers saved')

      await act(() => vi.advanceTimersByTimeAsync(3_999))
      expect(screen.getByText('Answers saved')).toBeInTheDocument()
      await act(() => vi.advanceTimersByTimeAsync(1))
      expect(screen.getByRole('status')).toBeEmptyDOMElement()
      flush.mockRestore()
    })

    it.each([
      ['something failed', true, 1, true],
      ['something is left', true, 0, false],
      ['nothing was waiting', false, 0, true],
    ])('says nothing when %s', async (_name, waiting, failed, sends) => {
      const flush = flushes(failed, sends)
      render(<SyncStatusIndicator />)
      if (waiting) add('case_result')
      await comeBack()

      expect(screen.getByRole('status')).toBeEmptyDOMElement()
      flush.mockRestore()
    })
  })

  // The styles leave a phone with the icon alone, and a wide screen with the words alone.
  it('marks the sign in an exam or case, keeping the icon and the words', () => {
    spy = browser(false)
    const { container } = render(<SyncStatusIndicator held />)
    expect(screen.getByText('Offline')).toHaveClass('pill-words')
    expect(container.querySelector('.offline-pill.held svg')).toBeInTheDocument()
  })

  it.each([
    [true, 1],
    [false, 0],
  ])('flushes what was left queued on load only when online (%s)', (online, calls) => {
    mockTriggerSync.mockClear()
    const spy = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(online)
    render(<SyncStatusIndicator />)
    expect(mockTriggerSync).toHaveBeenCalledTimes(calls)
    spy.mockRestore()
  })

  it('saves the reviews for offline use once, after the sync', async () => {
    mockRefreshReviewCopy.mockClear()
    let synced!: () => void
    mockTriggerSync.mockReturnValueOnce(new Promise<void>((resolve) => { synced = resolve }))
    const { rerender } = render(<SyncStatusIndicator />)
    expect(mockRefreshReviewCopy).not.toHaveBeenCalled()

    synced()
    await vi.waitFor(() => expect(mockRefreshReviewCopy).toHaveBeenCalledTimes(1))
    rerender(<SyncStatusIndicator />)
    expect(mockRefreshReviewCopy).toHaveBeenCalledTimes(1)
  })

  // The banner also renders on the login page, where a flush would be rejected.
  it('does not flush from the banner', () => {
    mockTriggerSync.mockClear()
    render(<OfflineBanner />)
    expect(mockTriggerSync).not.toHaveBeenCalled()
  })
})

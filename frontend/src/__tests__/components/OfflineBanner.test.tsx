import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { OfflineBanner, SyncStatusIndicator } from '../../components/OfflineBanner'
import { usePlaceHold } from '../../hooks/usePlaceHold'

// Mock the useOnlineStatus hook
const mockTriggerSync = vi.fn().mockResolvedValue(undefined)
const mockHookReturn = {
  isOnline: true,
  queueLength: 0,
  lastSyncAt: null as string | null,
  offlineBankSize: 50,
  offlineCaseCount: 3,
  triggerSync: mockTriggerSync,
}

const mockRefreshReviewCopy = vi.fn()
vi.mock('../../services/review-store', () => ({ refreshReviewCopy: () => mockRefreshReviewCopy() }))

vi.mock('../../hooks/useOnlineStatus', () => ({
  useOnlineStatus: () => mockHookReturn,
}))

// Mock CSS import
vi.mock('../../components/OfflineBanner.css', () => ({}))

describe('OfflineBanner', () => {
  beforeEach(() => {
    mockHookReturn.isOnline = true
    mockHookReturn.queueLength = 0
    mockHookReturn.lastSyncAt = null
    mockHookReturn.offlineBankSize = 50
    mockHookReturn.offlineCaseCount = 3
    mockTriggerSync.mockClear()
  })

  it('returns null when online with no pending items', () => {
    const { container } = render(<OfflineBanner />)
    expect(container.firstChild).toBeNull()
  })

  it('shows offline banner when offline', () => {
    mockHookReturn.isOnline = false
    render(<OfflineBanner />)
    expect(screen.getByText(/you're offline/i)).toBeInTheDocument()
  })

  it.each(['exam-in-progress', 'case-in-progress'] as const)(
    'leaves it to the bar to say so while %s',
    (hold) => {
      mockHookReturn.isOnline = false
      function Page({ active }: { active: boolean }) {
        usePlaceHold(hold, active)
        return <OfflineBanner />
      }
      const view = render(<Page active />)
      expect(screen.queryByText(/you're offline/i)).not.toBeInTheDocument()

      view.rerender(<Page active={false} />)
      expect(screen.getByText(/you're offline/i)).toBeInTheDocument()
    },
  )

  it.each([
    [50, 3, '50 saved questions and 3 case studies'],
    [1, 1, '1 saved question and 1 case study'],
    [0, 0, '0 saved questions and 0 case studies'],
  ])('counts what is saved (%i, %i)', (questions, cases, text) => {
    mockHookReturn.isOnline = false
    mockHookReturn.offlineBankSize = questions
    mockHookReturn.offlineCaseCount = cases
    render(<OfflineBanner />)
    expect(screen.getByText(`You're offline. You can practice with ${text}.`)).toBeInTheDocument()
  })

  it('shows pending sync items when online with queue', () => {
    mockHookReturn.queueLength = 3
    render(<OfflineBanner />)
    expect(screen.getByText(/3 pending sync items/i)).toBeInTheDocument()
  })

  it('shows singular "item" for queueLength of 1', () => {
    mockHookReturn.queueLength = 1
    render(<OfflineBanner />)
    expect(screen.getByText(/1 pending sync item$/)).toBeInTheDocument()
  })

  it('shows Sync Now button when online with pending items', () => {
    mockHookReturn.queueLength = 2
    render(<OfflineBanner />)
    const btn = screen.getByRole('button', { name: /sync now/i })
    expect(btn).toBeInTheDocument()
  })

  it('calls triggerSync when Sync Now button is clicked', () => {
    mockHookReturn.queueLength = 2
    render(<OfflineBanner />)
    fireEvent.click(screen.getByRole('button', { name: /sync now/i }))
    expect(mockTriggerSync).toHaveBeenCalledOnce()
  })

  it('shows last sync time when available', () => {
    mockHookReturn.isOnline = false
    mockHookReturn.lastSyncAt = '2026-01-15T10:30:00Z'
    render(<OfflineBanner />)
    expect(screen.getByText(/last synced/i)).toBeInTheDocument()
  })

  it('does not show last sync time when null', () => {
    mockHookReturn.isOnline = false
    mockHookReturn.lastSyncAt = null
    render(<OfflineBanner />)
    expect(screen.queryByText(/last synced/i)).not.toBeInTheDocument()
  })

  it.each([
    ['offline', false, 0, '\u26A0\uFE0F'],
    ['syncing', true, 1, '\uD83D\uDD04'],
  ])('renders the %s icon as a hidden emoji', (_state, online, queued, icon) => {
    mockHookReturn.isOnline = online
    mockHookReturn.queueLength = queued
    const { container } = render(<OfflineBanner />)
    const el = container.querySelector('.banner-icon')
    expect(el?.textContent).toBe(icon)
    expect(el).toHaveAttribute('aria-hidden', 'true')
  })

  it('applies offline CSS class when offline', () => {
    mockHookReturn.isOnline = false
    const { container } = render(<OfflineBanner />)
    expect(container.querySelector('.offline')).toBeInTheDocument()
  })

  it('applies syncing CSS class when online with pending items', () => {
    mockHookReturn.queueLength = 1
    const { container } = render(<OfflineBanner />)
    expect(container.querySelector('.syncing')).toBeInTheDocument()
  })
})

describe('SyncStatusIndicator', () => {
  beforeEach(() => {
    mockHookReturn.isOnline = true
    mockHookReturn.queueLength = 0
  })

  it('shows nothing while online', () => {
    mockHookReturn.queueLength = 5
    render(<SyncStatusIndicator />)
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
  })

  it('shows the amber Offline sign, and drops it once back online', () => {
    mockHookReturn.isOnline = false
    const { container, rerender } = render(<SyncStatusIndicator />)
    expect(screen.getByRole('status')).toHaveTextContent('Offline')
    expect(container.querySelector('.offline-pill svg')).toBeInTheDocument()

    mockHookReturn.isOnline = true
    rerender(<SyncStatusIndicator />)
    expect(screen.queryByText('Offline')).not.toBeInTheDocument()
  })

  it('can leave the icon out, where the bar is tight', () => {
    mockHookReturn.isOnline = false
    const { container } = render(<SyncStatusIndicator icon={false} />)
    expect(screen.getByText('Offline')).toBeInTheDocument()
    expect(container.querySelector('svg')).not.toBeInTheDocument()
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

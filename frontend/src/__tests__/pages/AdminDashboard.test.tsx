import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render as renderPlain, screen, fireEvent, waitFor, within, act } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { ReactElement } from 'react'

import { logger } from '../../services/logger'

vi.mock('../../styles/AdminDashboard.css', () => ({}))
vi.mock('../../services/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}))

vi.mock('../../services/admin-api', () => ({
  adminApi: {
    listUsers: vi.fn().mockResolvedValue({ users: [], totalPages: 0 }),
    getAuditLog: vi.fn().mockResolvedValue({ logs: [], totalPages: 0 }),
    exportAuditLogCsv: vi.fn().mockResolvedValue(new Blob(['csv'])),
    getReports: vi.fn().mockResolvedValue({ reports: [], totalPages: 0 }),
    getContentCacheStatus: vi.fn().mockResolvedValue([]),
    triggerCacheRefresh: vi.fn().mockResolvedValue({}),
    getTextbookUsage: vi.fn().mockResolvedValue([]),
    getKpis: vi.fn().mockResolvedValue({
      totalUsers: 100, activeUsersToday: 25, questionsAnsweredToday: 500,
      claudeApiCallsToday: 50, errorCountToday: 3, rateLimitHitsToday: 5,
      signupsThisWeek: 10, avgReadinessScore: 72.5,
      clientErrorsToday: 1, authFailuresToday: 2, externalServiceErrorsToday: 0,
    }),
    // None, so the Users tab shows no sign-up cards.
    getTwoFactorRequirement: () => new Promise(() => {}),
    getSignUps: vi.fn().mockResolvedValue({ approvalRequired: false, waiting: [] }),
    updateUserRole: vi.fn(),
    softDeleteUser: vi.fn(),
    reactivateUser: vi.fn(),
    hardDeleteUser: vi.fn(),
    updateReport: vi.fn(),
    pullReported: vi.fn(),
    restoreReported: vi.fn(),
    correctReported: vi.fn(),
  },
}))

import { adminApi } from '../../services/admin-api'
import { AdminDashboard } from '../../pages/AdminDashboard'

const render = (ui: ReactElement) => renderPlain(ui, { wrapper: MemoryRouter })
const NO_REPORT_FILTERS = { reason: '', topic: '' }
const openUser = (email: string) => fireEvent.click(screen.getByRole('button', { name: email }))
const dialogButton = (name: string) => fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name }))

const NO_TARGET = {
  kind: 'NONE' as const, inUse: false, pulled: false, question: null, changedSinceReport: false,
}

describe('AdminDashboard', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(adminApi.listUsers).mockResolvedValue({ users: [], totalPages: 0 })
  })

  it('renders admin dashboard with tabs', () => {
    render(<AdminDashboard />)
    expect(screen.getByRole('heading', { name: 'Admin' })).toBeInTheDocument()
    expect(screen.getByText('Users')).toBeInTheDocument()
    expect(screen.getByText('Audit log')).toBeInTheDocument()
    expect(screen.getByText('Reports')).toBeInTheDocument()
    expect(screen.getByText('Content')).toBeInTheDocument()
    expect(screen.getByText('KPIs')).toBeInTheDocument()
  })

  it('shows users panel by default', async () => {
    render(<AdminDashboard />)
    await waitFor(() => {
      expect(adminApi.listUsers).toHaveBeenCalled()
    })
  })

  it('switches to audit log tab', async () => {
    render(<AdminDashboard />)
    fireEvent.click(screen.getByText('Audit log'))
    await waitFor(() => {
      expect(adminApi.getAuditLog).toHaveBeenCalled()
    })
  })

  it('switches to KPIs tab and shows data', async () => {
    render(<AdminDashboard />)
    fireEvent.click(screen.getByText('KPIs'))
    await waitFor(() => {
      expect(adminApi.getKpis).toHaveBeenCalled()
    })
    await waitFor(() => {
      expect(screen.getByText('Total Users')).toBeInTheDocument()
    })
  })

  it('switches to content tab', async () => {
    render(<AdminDashboard />)
    fireEvent.click(screen.getByText('Content'))
    await waitFor(() => {
      expect(adminApi.getContentCacheStatus).toHaveBeenCalled()
    })
  })

  it('switches to reports tab', async () => {
    render(<AdminDashboard />)
    fireEvent.click(screen.getByText('Reports'))
    await waitFor(() => {
      expect(adminApi.getReports).toHaveBeenCalled()
    })
  })

  it('renders user table with data', async () => {
    vi.mocked(adminApi.listUsers).mockResolvedValue({
      users: [
        {
          id: 'user-1',
          email: 'alice@test.com',
          role: 'USER',
          createdAt: '2024-01-01T00:00:00Z',
          updatedAt: '2024-01-02T00:00:00Z',
          deletionRequestedAt: null,
          lastActiveAt: '2024-06-15T10:00:00Z',
          questionsAnswered: 42,
          readinessScore: 78.5,
        },
        {
          id: 'user-2',
          email: 'bob@test.com',
          role: 'ADMIN',
          createdAt: '2024-02-01T00:00:00Z',
          updatedAt: '2024-02-02T00:00:00Z',
          deletionRequestedAt: '2024-07-01T00:00:00Z',
          lastActiveAt: null,
          questionsAnswered: 0,
          readinessScore: null,
        },
      ],
      totalPages: 1,
    })

    render(<AdminDashboard />)
    await waitFor(() => {
      expect(screen.getByText('alice@test.com')).toBeInTheDocument()
    })
    expect(screen.getByText('bob@test.com')).toBeInTheDocument()
    expect(screen.getByText('42')).toBeInTheDocument()
    expect(screen.getByText('Never')).toBeInTheDocument()
    openUser('alice@test.com')
    expect(screen.getByText('78.5')).toBeInTheDocument()
    openUser('bob@test.com')
    expect(screen.getByText('Not yet')).toBeInTheDocument()
  })

  it('renders audit log with data', async () => {
    vi.mocked(adminApi.getAuditLog).mockResolvedValue({
      logs: [
        {
          id: 'log-1',
          eventType: 'LOGIN',
          userId: 'abcdefgh-1234-5678-9012',
          actorId: null,
          metadata: { browser: 'Chrome' },
          ipAddress: '192.168.1.1',
          createdAt: '2024-06-15T10:00:00Z',
        },
      ],
      totalPages: 1,
    })

    render(<AdminDashboard />)
    fireEvent.click(screen.getByText('Audit log'))
    await waitFor(() => {
      expect(screen.getByText('LOGIN')).toBeInTheDocument()
    })
    expect(screen.getByText('192.168.1.1')).toBeInTheDocument()
    expect(screen.getByText('abcdefgh')).toBeInTheDocument()
  })

  it('renders reports panel with data and action buttons', async () => {
    vi.mocked(adminApi.getReports).mockResolvedValue({
      reports: [
        {
          id: 'report-1',
          userId: 'user-1',
          questionTopic: 'Pharmacology',
          questionData: {},
          reportReason: 'Incorrect answer',
          userNotes: 'Answer B should be correct',
          status: 'PENDING',
          reviewNotes: null,
          reviewedAt: null,
          createdAt: '2024-06-15T00:00:00Z',
          updatedAt: '2024-06-15T00:00:00Z',
          target: NO_TARGET,
        },
      ],
      totalPages: 1,
    })

    render(<AdminDashboard />)
    fireEvent.click(screen.getByText('Reports'))
    await waitFor(() => {
      expect(screen.getByText('Pharmacology')).toBeInTheDocument()
    })
    expect(screen.getByRole('article', { name: 'Incorrect answer' })).toHaveTextContent('“Answer B should be correct”')
    expect(screen.getByRole('button', { name: 'Mark report as read' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Dismiss' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Mark fixed' })).not.toBeInTheDocument()
  })

  it('renders KPI cards with actual values', async () => {
    render(<AdminDashboard />)
    fireEvent.click(screen.getByText('KPIs'))
    await waitFor(() => {
      expect(screen.getByText('Total Users')).toBeInTheDocument()
    })
    expect(screen.getByText('100')).toBeInTheDocument()
    expect(screen.getByText('25')).toBeInTheDocument()
    expect(screen.getByText('500')).toBeInTheDocument()
    expect(screen.getByText('Active Today')).toBeInTheDocument()
    expect(screen.getByText('Questions Today')).toBeInTheDocument()
    expect(screen.getByText('Avg Readiness')).toBeInTheDocument()
    expect(screen.getByText('72.5')).toBeInTheDocument()
  })

  it('shows no average readiness while nobody has a score', async () => {
    vi.mocked(adminApi.getKpis).mockResolvedValueOnce({
      totalUsers: 1, activeUsersToday: 0, questionsAnsweredToday: 0,
      claudeApiCallsToday: 0, errorCountToday: 0, rateLimitHitsToday: 0,
      signupsThisWeek: 0, avgReadinessScore: 0,
      clientErrorsToday: 0, authFailuresToday: 0, externalServiceErrorsToday: 0,
    })
    render(<AdminDashboard />)
    fireEvent.click(screen.getByText('KPIs'))
    expect(await screen.findByText('Not yet')).toBeInTheDocument()
  })

  it('renders content cache panel with data', async () => {
    vi.mocked(adminApi.getContentCacheStatus).mockResolvedValue([
      {
        source: 'fda',
        entryCount: 150,
        expiredCount: 5,
        lastIndexedAt: '2024-06-15T10:00:00Z',
        oldestEntry: '2024-01-01T00:00:00Z',
        newestEntry: '2024-06-15T00:00:00Z',
      },
    ])

    render(<AdminDashboard />)
    fireEvent.click(screen.getByText('Content'))
    await waitFor(() => {
      expect(screen.getByText('fda')).toBeInTheDocument()
    })
    expect(screen.getByText('150')).toBeInTheDocument()
    expect(screen.getByText('5')).toBeInTheDocument()
  })

  it('shows empty state in content cache panel', async () => {
    vi.mocked(adminApi.getContentCacheStatus).mockResolvedValue([])
    render(<AdminDashboard />)
    fireEvent.click(screen.getByText('Content'))
    await waitFor(() => {
      expect(screen.getByText('No cached content sources found')).toBeInTheDocument()
    })
  })

  it('handles KPI loading failure', async () => {
    vi.mocked(adminApi.getKpis).mockRejectedValue(new Error('Failed'))
    render(<AdminDashboard />)
    fireEvent.click(screen.getByText('KPIs'))
    await waitFor(() => {
      expect(screen.getByText('Failed to load KPIs')).toBeInTheDocument()
    })
  })

  it('shows user search input', async () => {
    render(<AdminDashboard />)
    await waitFor(() => {
      expect(screen.getByPlaceholderText('Search by email')).toBeInTheDocument()
    })
  })

  it('handles user search', async () => {
    render(<AdminDashboard />)
    await waitFor(() => {
      expect(adminApi.listUsers).toHaveBeenCalled()
    })
    const searchInput = screen.getByPlaceholderText('Search by email')
    fireEvent.change(searchInput, { target: { value: 'alice' } })
    await waitFor(() => {
      expect(adminApi.listUsers).toHaveBeenCalledWith('alice', 0, 25, {})
    })
  })

  it('renders pagination buttons in users panel', async () => {
    vi.mocked(adminApi.listUsers).mockResolvedValue({ users: [], totalPages: 3 })
    render(<AdminDashboard />)
    await waitFor(() => {
      expect(screen.getByText('Previous')).toBeInTheDocument()
      expect(screen.getByText('Next')).toBeInTheDocument()
    })
  })

  const oneUser = async () => {
    vi.mocked(adminApi.listUsers).mockResolvedValue({
      users: [{
        id: 'u1', email: 'test@test.com', role: 'USER',
        createdAt: '2024-01-01T00:00:00Z', updatedAt: '2024-01-01T00:00:00Z',
        deletionRequestedAt: null, lastActiveAt: null,
        questionsAnswered: 0, readinessScore: 0,
      }],
      totalPages: 1,
    })
    render(<AdminDashboard />)
    fireEvent.click(await screen.findByRole('button', { name: 'test@test.com' }))
  }

  it.each([
    ['Deactivate', 'Deactivate', 'softDeleteUser', ['u1']],
    ['Delete', 'Delete', 'hardDeleteUser', ['u1']],
    ['Role', 'Make admin', 'updateUserRole', ['u1', 'ADMIN']],
  ] as const)('%s asks first, and Cancel changes nothing', async (button, confirmation, call, args) => {
    await oneUser()

    fireEvent.click(screen.getByRole('button', { name: button }))
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' })).toHaveFocus()
    dialogButton('Cancel')
    expect(adminApi[call]).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: button }))
    dialogButton(confirmation)
    await waitFor(() => expect(adminApi[call]).toHaveBeenCalledWith(...args))
  })

  it('handles export audit log CSV', async () => {
    const mockBlob = new Blob(['csv data'])
    vi.mocked(adminApi.exportAuditLogCsv).mockResolvedValue(mockBlob)

    const mockCreateObjectURL = vi.fn().mockReturnValue('blob:url')
    const mockRevokeObjectURL = vi.fn()
    globalThis.URL.createObjectURL = mockCreateObjectURL
    globalThis.URL.revokeObjectURL = mockRevokeObjectURL

    render(<AdminDashboard />)
    fireEvent.click(screen.getByText('Audit log'))

    await waitFor(() => {
      expect(screen.getByText('Export CSV')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByText('Export CSV'))
    await waitFor(() => {
      expect(adminApi.exportAuditLogCsv).toHaveBeenCalled()
    })
  })

  it('handles report status update', async () => {
    vi.mocked(adminApi.getReports).mockResolvedValue({
      reports: [{
        id: 'r1', userId: 'u1', questionTopic: 'Test', questionData: {},
        reportReason: 'Wrong', userNotes: null, status: 'PENDING',
        reviewNotes: null, reviewedAt: null,
        createdAt: '2024-01-01T00:00:00Z', updatedAt: '2024-01-01T00:00:00Z',
        target: NO_TARGET,
      }],
      totalPages: 1,
    })
    vi.mocked(adminApi.updateReport).mockResolvedValue(undefined as any)

    render(<AdminDashboard />)
    fireEvent.click(screen.getByText('Reports'))
    fireEvent.click(await screen.findByRole('button', { name: 'Mark report as read' }))
    await waitFor(() => {
      expect(adminApi.updateReport).toHaveBeenCalledWith('r1', 'REVIEWED', undefined)
    })
  })

  it('handles content cache refresh', async () => {
    vi.mocked(adminApi.getContentCacheStatus).mockResolvedValue([
      {
        source: 'fda', entryCount: 10, expiredCount: 0,
        lastIndexedAt: null, oldestEntry: null, newestEntry: null,
      },
    ])
    vi.mocked(adminApi.triggerCacheRefresh).mockResolvedValue({ status: 'refresh_triggered' })

    render(<AdminDashboard />)
    fireEvent.click(screen.getByText('Content'))

    await waitFor(() => {
      expect(screen.getByText('Refresh All Sources')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByText('Refresh All Sources'))
    await waitFor(() => {
      expect(adminApi.triggerCacheRefresh).toHaveBeenCalled()
    })
  })

  describe('content cache refresh', () => {
    const openContent = async () => {
      render(<AdminDashboard />)
      fireEvent.click(screen.getByText('Content'))
      await act(async () => {})
    }
    const refresh = () => act(async () => { fireEvent.click(screen.getByText('Refresh All Sources')) })
    const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
    const loads = () => vi.mocked(adminApi.getContentCacheStatus).mock.calls.length

    beforeEach(() => {
      vi.useFakeTimers()
      vi.mocked(adminApi.getContentCacheStatus).mockResolvedValue([])
    })
    afterEach(() => { vi.useRealTimers() })

    it.each([
      ['refresh_triggered', 'Refresh started. The table updates as it runs.'],
      ['already_running', 'A refresh is already running.'],
    ])('says so for %s and reloads the table for a few minutes', async (status, message) => {
      vi.mocked(adminApi.triggerCacheRefresh).mockResolvedValue({ status })
      await openContent()

      await refresh()

      expect(screen.getByRole('status')).toHaveTextContent(message)
      const before = loads()
      await pass(10_000)
      expect(loads()).toBe(before + 1)
      await pass(10 * 60_000)
      const after = loads()
      await pass(60_000)
      expect(loads()).toBe(after)
      expect(after - before).toBeGreaterThanOrEqual(29)
    })

    it('says so when the request fails, and does not poll', async () => {
      vi.mocked(adminApi.triggerCacheRefresh).mockRejectedValue(new Error('down'))
      await openContent()

      await refresh()

      expect(screen.getByRole('alert')).toHaveTextContent('Could not start the refresh. Please try again.')
      expect(screen.getByText('Refresh All Sources')).toBeEnabled()
      const before = loads()
      await pass(60_000)
      expect(loads()).toBe(before)
    })

    it('stops reloading on unmount', async () => {
      vi.mocked(adminApi.triggerCacheRefresh).mockResolvedValue({ status: 'refresh_triggered' })
      await openContent()
      await refresh()

      fireEvent.click(screen.getByText('Users'))

      const before = loads()
      await pass(60_000)
      expect(loads()).toBe(before)
    })
  })

  it('dismisses a report with the reason typed', async () => {
    vi.mocked(adminApi.getReports).mockResolvedValue({
      reports: [{
        id: 'r1', userId: 'u1', questionTopic: 'Test', questionData: {},
        reportReason: 'Wrong', userNotes: null, status: 'PENDING',
        reviewNotes: null, reviewedAt: null,
        createdAt: '2024-01-01T00:00:00Z', updatedAt: '2024-01-01T00:00:00Z',
        target: NO_TARGET,
      }],
      totalPages: 1,
    })
    vi.mocked(adminApi.updateReport).mockResolvedValue(undefined as any)

    render(<AdminDashboard />)
    fireEvent.click(screen.getByText('Reports'))
    fireEvent.click(await screen.findByRole('button', { name: 'Dismiss' }))
    fireEvent.change(screen.getByLabelText('Dismissal reason (optional)'), { target: { value: 'Not a real issue' } })
    dialogButton('Dismiss')

    await waitFor(() => {
      expect(adminApi.updateReport).toHaveBeenCalledWith('r1', 'DISMISSED', 'Not a real issue')
    })
  })

  it('handles pagination in users panel', async () => {
    vi.mocked(adminApi.listUsers).mockResolvedValue({ users: [], totalPages: 3 })

    render(<AdminDashboard />)
    await waitFor(() => {
      expect(screen.getByText('Next')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByText('Next'))
    await waitFor(() => {
      expect(adminApi.listUsers).toHaveBeenCalledWith(undefined, 1, 25, {})
    })
  })

  it('handles loadReports error gracefully', async () => {
    vi.mocked(adminApi.getReports).mockRejectedValue(new Error('network'))
    const { logger } = await import('../../services/logger')

    render(<AdminDashboard />)
    fireEvent.click(screen.getByText('Reports'))
    await waitFor(() => {
      expect(logger.error).toHaveBeenCalledWith('Failed to load reports', expect.any(Object))
    })
  })

  describe('report list when the choice changes', () => {
    const answer = (id: string) => ({ reports: [report(id, 1)], totalPages: 1, totalElements: 1 })
    const choose = (status: string) =>
      fireEvent.change(screen.getByLabelText('Report status'), { target: { value: status } })

    const openReports = async () => {
      vi.mocked(adminApi.getReports).mockResolvedValue(answer('old'))
      render(<AdminDashboard />)
      fireEvent.click(screen.getByText('Reports'))
      await screen.findByText('Topic old')
    }

    it('drops the old list, says it is loading, and offers Retry if that fails', async () => {
      await openReports()
      let fail: (reason: Error) => void = () => {}
      vi.mocked(adminApi.getReports).mockReturnValue(new Promise((_, reject) => { fail = reject }))

      choose('REVIEWED')
      expect(screen.queryByText('Topic old')).not.toBeInTheDocument()
      expect(screen.getByText('Loading...')).toBeInTheDocument()

      await act(async () => fail(new Error('down')))
      expect(screen.getByRole('alert')).toHaveTextContent('Could not load the reports.')
      expect(screen.queryByText('Loading...')).not.toBeInTheDocument()
      expect(screen.queryByText('No reports here.')).not.toBeInTheDocument()

      vi.mocked(adminApi.getReports).mockResolvedValue(answer('new'))
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
      expect(await screen.findByText('Topic new')).toBeInTheDocument()
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })

    it('drops the old list on a filter change too', async () => {
      await openReports()
      vi.mocked(adminApi.getReports).mockReturnValue(new Promise(() => {}))

      fireEvent.click(screen.getByRole('button', { name: /Filters/ }))
      fireEvent.change(screen.getByLabelText('Topic'), { target: { value: 'Safety' } })

      expect(screen.queryByText('Topic old')).not.toBeInTheDocument()
      expect(screen.getByText('Loading...')).toBeInTheDocument()
    })

    it('ignores a late failure for an older choice', async () => {
      await openReports()
      let fail: (reason: Error) => void = () => {}
      vi.mocked(adminApi.getReports)
        .mockReturnValueOnce(new Promise((_, reject) => { fail = reject }))
        .mockResolvedValue(answer('fixed'))

      choose('REVIEWED')
      choose('FIXED')
      await screen.findByText('Topic fixed')
      await act(async () => fail(new Error('late')))

      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      expect(screen.getByText('Topic fixed')).toBeInTheDocument()
    })
  })

  it('handles loadStatus error gracefully', async () => {
    vi.mocked(adminApi.getContentCacheStatus).mockRejectedValue(new Error('network'))
    const { logger } = await import('../../services/logger')

    render(<AdminDashboard />)
    fireEvent.click(screen.getByText('Content'))
    await waitFor(() => {
      expect(logger.error).toHaveBeenCalledWith('Failed to load cache status', expect.any(Object))
    })
  })

  it('handles loadUsers error gracefully', async () => {
    vi.mocked(adminApi.listUsers).mockRejectedValue(new Error('network'))
    const { logger } = await import('../../services/logger')

    render(<AdminDashboard />)
    await waitFor(() => {
      expect(logger.error).toHaveBeenCalledWith('Failed to load users', expect.any(Object))
    })
  })

  it('handles audit log filter by event type', async () => {
    render(<AdminDashboard />)
    fireEvent.click(screen.getByText('Audit log'))

    await waitFor(() => {
      expect(adminApi.getAuditLog).toHaveBeenCalled()
    })

    const eventSelect = screen.getByDisplayValue('All Events')
    fireEvent.change(eventSelect, { target: { value: 'USER_LOGIN' } })
    await waitFor(() => {
      expect(adminApi.getAuditLog).toHaveBeenCalledWith({ eventType: 'USER_LOGIN', page: 0 })
    })
  })

  it('handles refresh single source', async () => {
    vi.mocked(adminApi.getContentCacheStatus).mockResolvedValue([
      {
        source: 'fda', entryCount: 10, expiredCount: 0,
        lastIndexedAt: null, oldestEntry: null, newestEntry: null,
      },
    ])
    vi.mocked(adminApi.triggerCacheRefresh).mockResolvedValue(undefined as any)

    render(<AdminDashboard />)
    fireEvent.click(screen.getByText('Content'))

    await waitFor(() => {
      expect(screen.getByText('Refresh')).toBeInTheDocument()
    })

    // Click individual refresh button (not "Refresh All Sources")
    fireEvent.click(screen.getByText('Refresh'))
    await waitFor(() => {
      expect(adminApi.triggerCacheRefresh).toHaveBeenCalledWith('fda')
    })
  })

  it('changes reports status filter', async () => {
    render(<AdminDashboard />)
    fireEvent.click(screen.getByText('Reports'))

    await waitFor(() => {
      expect(adminApi.getReports).toHaveBeenCalledWith('PENDING', 0)
    })

    const statusSelect = screen.getByDisplayValue('Pending')
    fireEvent.change(statusSelect, { target: { value: 'REVIEWED' } })
    await waitFor(() => {
      expect(adminApi.getReports).toHaveBeenCalledWith('REVIEWED', 0, NO_REPORT_FILTERS)
    })
  })

  const report = (id: string, matchingReports: number) => ({
    id, userId: 'u1', questionTopic: `Topic ${id}`, questionData: { stem: `Stem ${id}` },
    reportReason: 'Wrong rationale', userNotes: null, status: 'PENDING' as const,
    reviewNotes: null, reviewedAt: null,
    createdAt: '2024-01-01T00:00:00Z', updatedAt: '2024-01-01T00:00:00Z',
    matchingReports, target: NO_TARGET,
  })

  it('shows the unreviewed badge and refreshes it after a status update', async () => {
    vi.mocked(adminApi.getReports).mockResolvedValue({ reports: [report('r1', 1)], totalPages: 1, totalElements: 4 })
    vi.mocked(adminApi.updateReport).mockResolvedValue(undefined as any)
    render(<AdminDashboard />)

    expect(await screen.findByRole('button', { name: 'Reports 4' })).toBeInTheDocument()
    expect(adminApi.getReports).toHaveBeenCalledWith('PENDING', 0)

    fireEvent.click(screen.getByText('Reports'))
    const reviewed = await screen.findByRole('button', { name: 'Mark report as read' })
    vi.mocked(adminApi.getReports).mockResolvedValue({ reports: [], totalPages: 0, totalElements: 0 })
    fireEvent.click(reviewed)

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Reports' })).toBeInTheDocument()
    })
  })

  it('shows no badge when the count fails to load', async () => {
    vi.mocked(adminApi.getReports).mockRejectedValue(new Error('down'))
    render(<AdminDashboard />)

    await waitFor(() => {
      expect(logger.error).toHaveBeenCalledWith('Failed to load unreviewed report count', expect.anything())
    })
    expect(screen.getByRole('button', { name: 'Reports' })).toBeInTheDocument()
  })

  it('labels repeated reports and shows the question', async () => {
    vi.mocked(adminApi.getReports).mockResolvedValue({
      reports: [report('r1', 3), report('r2', 2), report('r3', 1)], totalPages: 1, totalElements: 3,
    })
    render(<AdminDashboard />)
    fireEvent.click(screen.getByText('Reports'))

    const card = async (id: string) => (await screen.findByText(`Topic ${id}`)).closest('article') as HTMLElement
    expect(await card('r1')).toHaveTextContent('3 reports')
    expect(await card('r2')).toHaveTextContent('2 reports')
    expect(await card('r3')).not.toHaveTextContent('1 reports')
    expect(await card('r3')).toHaveTextContent('Stem r3')
  })

  describe('account access', () => {
    const user = (id: string, over: Record<string, unknown> = {}) => ({
      id, email: `${id}@test.com`, role: 'USER',
      createdAt: '2024-01-01T00:00:00Z', updatedAt: '2024-01-01T00:00:00Z',
      deletionRequestedAt: null, deactivated: false, lastActiveAt: null,
      questionsAnswered: 0, readinessScore: 0, ...over,
    })
    const show = async (...users: ReturnType<typeof user>[]) => {
      vi.mocked(adminApi.listUsers).mockResolvedValue({ users, totalPages: 1 })
      render(<AdminDashboard />)
      await screen.findByRole('button', { name: users[0].email })
    }
    const row = (email: string) => within(screen.getByRole('row', { name: new RegExp(`^${email}`) }))
    const button = (name: string) => screen.getByRole('button', { name })
    const requested = '2024-07-01T00:00:00Z'

    it('labels each state and offers the matching button', async () => {
      await show(
        user('active'),
        user('leaving', { deletionRequestedAt: requested }),
        user('blocked', { deletionRequestedAt: requested, deactivated: true }),
      )

      expect(row('active@').getByText('Active')).toBeInTheDocument()
      expect(row('leaving@').getByText('Deletion requested')).toBeInTheDocument()
      expect(row('blocked@').getByText('Deactivated')).toBeInTheDocument()

      openUser('active@test.com')
      expect(button('Deactivate')).toBeInTheDocument()
      openUser('leaving@test.com')
      expect(button('Deactivate')).toBeInTheDocument()
      openUser('blocked@test.com')
      expect(button('Reactivate')).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Deactivate' })).not.toBeInTheDocument()
    })

    it('reactivates after a confirmation that can be cancelled', async () => {
      await show(user('blocked', { deletionRequestedAt: requested, deactivated: true }))
      openUser('blocked@test.com')

      fireEvent.click(button('Reactivate'))
      expect(screen.getByRole('dialog')).toHaveTextContent('A deletion they requested stays scheduled')
      dialogButton('Cancel')
      expect(adminApi.reactivateUser).not.toHaveBeenCalled()

      fireEvent.click(button('Reactivate'))
      dialogButton('Reactivate')
      await waitFor(() => expect(adminApi.reactivateUser).toHaveBeenCalledWith('blocked'))
      await waitFor(() => expect(adminApi.listUsers).toHaveBeenCalledTimes(2))
    })

    it('says that deactivating stops sign-in', async () => {
      await show(user('active'))
      openUser('active@test.com')

      fireEvent.click(button('Deactivate'))

      expect(screen.getByRole('dialog')).toHaveTextContent('stops them signing in until reactivated')
    })

    it('shows why an action failed and clears it on the next try', async () => {
      vi.mocked(adminApi.softDeleteUser)
        .mockRejectedValueOnce(new Error('You cannot deactivate your own account'))
        .mockRejectedValueOnce('x')
        .mockResolvedValue(undefined as any)
      await show(user('me'))
      openUser('me@test.com')
      const deactivate = () => {
        fireEvent.click(button('Deactivate'))
        dialogButton('Deactivate')
      }

      deactivate()
      expect(await screen.findByRole('alert')).toHaveTextContent('You cannot deactivate your own account')
      deactivate()
      expect(await screen.findByText('Action failed')).toBeInTheDocument()
      deactivate()
      await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
    })

    it('shows why a role change or permanent delete failed', async () => {
      vi.mocked(adminApi.updateUserRole).mockRejectedValueOnce(new Error('You cannot change your own role'))
      vi.mocked(adminApi.hardDeleteUser).mockRejectedValueOnce(new Error('You cannot delete your own account'))
      await show(user('boss', { role: 'ADMIN' }))
      openUser('boss@test.com')

      fireEvent.click(button('Role'))
      expect(screen.getByRole('dialog')).toHaveTextContent('to Student?')
      dialogButton('Make student')
      expect(await screen.findByRole('alert')).toHaveTextContent('You cannot change your own role')
      expect(adminApi.updateUserRole).toHaveBeenCalledWith('boss', 'USER')
      fireEvent.click(button('Delete'))
      expect(screen.getByRole('dialog')).toHaveTextContent(
        'Permanently delete boss@test.com and all their data? This cannot be undone.')
      dialogButton('Delete')
      expect(await screen.findByText('You cannot delete your own account')).toBeInTheDocument()
      expect(screen.getByLabelText('Search by email')).toHaveFocus()
      await waitFor(() => expect(adminApi.listUsers).toHaveBeenCalledTimes(3))
    })
  })

  describe('reported questions', () => {
    const question = (over: Record<string, unknown> = {}) => ({
      type: 'mc', stem: 'Current stem', rationale: 'Current rationale', ncjmmStep: null, calculation: null,
      correctedAt: '2024-02-01T10:00:00.123456Z',
      options: [{ id: 'A', text: 'First', isCorrect: true }, { id: 'B', text: 'Second', isCorrect: false }],
      ...over,
    })
    const target = (over: Record<string, unknown> = {}) => ({
      kind: 'BANK' as const, inUse: true, pulled: false, question: question(), changedSinceReport: false, ...over,
    })
    const item = (id: string, over: Record<string, unknown> = {}) => ({
      id, userId: 'u1', questionTopic: `Topic ${id}`, questionData: { stem: `Reported stem ${id}` },
      reportReason: 'Wrong', userNotes: null, status: 'PENDING' as const,
      reviewNotes: null, reviewedAt: null,
      createdAt: '2024-01-01T00:00:00Z', updatedAt: '2024-01-01T00:00:00Z',
      matchingReports: 1, target: target(), ...over,
    })
    const serve = (...reports: ReturnType<typeof item>[]) =>
      vi.mocked(adminApi.getReports).mockResolvedValue({ reports, totalPages: 1, totalElements: reports.length })
    const open = async () => {
      render(<AdminDashboard />)
      fireEvent.click(screen.getByText('Reports'))
      await screen.findByText('Topic r1')
    }
    const row = (id: string) => within(screen.getByText(`Topic ${id}`).closest('article') as HTMLElement)
    const button = (name: string) => screen.getByRole('button', { name })

    afterEach(() => vi.restoreAllMocks())

    it('offers actions and a state label by target, whatever the status', async () => {
      serve(
        item('r1'),
        item('r2', { status: 'FIXED', target: target({ pulled: true, inUse: false }) }),
        item('r3', { status: 'REVIEWED', target: target({ inUse: false }) }),
        item('r4', { status: 'DISMISSED', target: target({ kind: 'CASE', question: null }) }),
        item('r5', { target: target({ kind: 'CASE', question: null, pulled: true, inUse: false }) }),
        item('r6', { target: NO_TARGET }),
      )
      await open()

      const names = (id: string) => row(id).getAllByRole('button').map((b) => b.textContent)
      expect(names('r1')).toEqual(['Correct', 'Pull from use', 'Dismiss', 'Mark report as read'])
      expect(names('r2')).toEqual(['Correct', 'Put back in use'])
      expect(names('r3')).toEqual(['Correct', 'Pull from use', 'Dismiss'])
      expect(names('r4')).toEqual(['Pull from use'])
      expect(names('r5')).toEqual(['Put back in use', 'Mark fixed', 'Dismiss', 'Mark report as read'])
      expect(names('r6')).toEqual(['Dismiss', 'Mark report as read'])
      expect(row('r1').queryByText(/in use|Pulled/i)).not.toBeInTheDocument()
      expect(row('r2').getByText('Pulled from use')).toBeInTheDocument()
      expect(row('r3').getByText('Not in use')).toBeInTheDocument()
      expect(row('r6').getByText('Not shown to other students')).toBeInTheDocument()
      expect(row('r6').queryByText(/in use|Pulled/i)).not.toBeInTheDocument()
    })

    it('shows the reported and the current version when they differ', async () => {
      serve(item('r1', { target: target({ changedSinceReport: true }) }))
      await open()

      expect(screen.getByText('Version the student reported').closest('.reported-question')).toHaveTextContent('Reported stem r1')
      expect(screen.getByText('Current version').closest('.reported-question')).toHaveTextContent('Current stem')
    })

    it('pulls only after confirming, once, then reloads the list and badge', async () => {
      let finish = () => {}
      vi.mocked(adminApi.pullReported).mockReturnValue(new Promise((resolve) => { finish = () => resolve({}) }))
      serve(item('r1'))
      await open()

      fireEvent.click(button('Pull from use'))
      expect(screen.getByRole('dialog').textContent).toMatch(
        /Students will stop getting it.*put it back.*offline practice can\s+last up to a day/s)
      dialogButton('Cancel')
      expect(adminApi.pullReported).not.toHaveBeenCalled()

      const calls = vi.mocked(adminApi.getReports).mock.calls.length
      fireEvent.click(button('Pull from use'))
      dialogButton('Pull from use')
      expect(button('Pull from use')).toBeDisabled()
      expect(adminApi.pullReported).toHaveBeenCalledTimes(1)
      expect(adminApi.pullReported).toHaveBeenCalledWith('r1')

      finish()
      await waitFor(() => expect(button('Pull from use')).toBeEnabled())
      // The list and the unreviewed count.
      expect(adminApi.getReports).toHaveBeenCalledTimes(calls + 2)
    })

    it('names the case study when pulling one', async () => {
      serve(item('r1', { target: target({ kind: 'CASE', question: null }) }))
      await open()

      fireEvent.click(button('Pull from use'))
      expect(screen.getByRole('dialog')).toHaveTextContent('Pull this case study from use?')
    })

    it('shows why an action failed and still reloads', async () => {
      vi.mocked(adminApi.restoreReported)
        .mockRejectedValueOnce(new Error('This question is not pulled'))
        .mockRejectedValueOnce('x')
      serve(item('r1', { target: target({ pulled: true, inUse: false }) }))
      await open()
      const calls = vi.mocked(adminApi.getReports).mock.calls.length

      fireEvent.click(button('Put back in use'))
      expect(await screen.findByRole('alert')).toHaveTextContent('This question is not pulled')
      await waitFor(() => expect(button('Put back in use')).toBeEnabled())
      expect(adminApi.getReports).toHaveBeenCalledTimes(calls + 2)

      fireEvent.click(button('Put back in use'))
      expect(await screen.findByText('Action failed')).toBeInTheDocument()
      expect(adminApi.restoreReported).toHaveBeenCalledWith('r1')
    })

    it('steps back when an action empties the last page', async () => {
      let pulled = false
      vi.mocked(adminApi.getReports).mockImplementation(async (_status, page) => {
        if (page === 1) return { reports: pulled ? [] : [item('r2')], totalPages: pulled ? 1 : 2 }
        return { reports: [item('r1')], totalPages: pulled ? 1 : 2 }
      })
      vi.mocked(adminApi.updateReport).mockImplementation(async () => { pulled = true })
      await open()

      fireEvent.click(button('Next'))
      await screen.findByText('Topic r2')
      fireEvent.click(button('Dismiss'))
      dialogButton('Dismiss')

      expect(await screen.findByText('Topic r1')).toBeInTheDocument()
      expect(adminApi.getReports).toHaveBeenLastCalledWith('PENDING', 0, NO_REPORT_FILTERS)
    })

    it('saves a corrected question from a prefilled form, keeping it open on failure', async () => {
      vi.mocked(adminApi.correctReported)
        .mockRejectedValueOnce(new Error('Blank stem'))
        .mockResolvedValue({})
      serve(item('r1'))
      await open()
      fireEvent.click(button('Correct'))

      const dialog = within(screen.getByRole('dialog'))
      expect(dialog.getByLabelText('Question')).toHaveValue('Current stem')
      expect(dialog.getByLabelText('Rationale')).toHaveValue('Current rationale')
      expect(dialog.getByLabelText('Option A is correct')).toBeChecked()
      expect(dialog.queryByLabelText('Formula')).not.toBeInTheDocument()
      expect(dialog.getByText(/^Students will get this version\..*offline practice can last up to a day\.$/)).toBeInTheDocument()

      fireEvent.change(dialog.getByLabelText('Question'), { target: { value: 'Better stem' } })
      fireEvent.change(dialog.getByLabelText('Text of option B'), { target: { value: 'Better second' } })
      fireEvent.change(dialog.getByLabelText('Rationale'), { target: { value: 'Better rationale' } })
      fireEvent.click(dialog.getByLabelText('Option B is correct'))
      fireEvent.change(dialog.getByLabelText('Review notes (optional)'), { target: { value: ' key was wrong ' } })

      fireEvent.click(dialog.getByRole('button', { name: 'Save and use' }))
      expect(await dialog.findByRole('alert')).toHaveTextContent('Blank stem')
      expect(dialog.getByLabelText('Question')).toHaveValue('Better stem')

      fireEvent.click(dialog.getByRole('button', { name: 'Save and use' }))
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      expect(adminApi.correctReported).toHaveBeenLastCalledWith('r1', {
        stem: 'Better stem',
        options: [
          { id: 'A', text: 'First', isCorrect: false },
          { id: 'B', text: 'Better second', isCorrect: true },
        ],
        rationale: 'Better rationale',
        calculation: null,
        correctedAt: '2024-02-01T10:00:00.123456Z',
        reviewNotes: 'key was wrong',
      })
    })

    it('keeps sending the version it was opened with after a 409', async () => {
      vi.mocked(adminApi.correctReported).mockImplementation(async () => {
        // The reload after the failure brings the newer version.
        serve(item('r1', { target: target({ question: question({ correctedAt: '2024-03-01T00:00:00Z' }) }) }))
        throw new Error('This question was corrected while you had it open. Close this and open it again.')
      })
      serve(item('r1'))
      await open()
      fireEvent.click(button('Correct'))

      for (let attempt = 1; attempt <= 2; attempt++) {
        fireEvent.click(button('Save and use'))
        await waitFor(() => expect(button('Save and use')).toBeEnabled())
        expect(screen.getByRole('alert')).toHaveTextContent('Close this and open it again.')
      }
      expect(vi.mocked(adminApi.correctReported).mock.calls.map(([, c]) => c.correctedAt))
        .toEqual(['2024-02-01T10:00:00.123456Z', '2024-02-01T10:00:00.123456Z'])
    })

    it.each(['PENDING', 'REVIEWED'] as const)('closes a %s report on a pulled question as fixed', async (status) => {
      vi.mocked(adminApi.updateReport).mockResolvedValue({})
      serve(item('r1', { status, target: target({ pulled: true, inUse: false }) }))
      await open()

      fireEvent.click(button('Mark fixed'))
      await waitFor(() => expect(adminApi.updateReport).toHaveBeenCalledWith('r1', 'FIXED', undefined))
    })

    it('does not dismiss when the reason dialog is cancelled', async () => {
      serve(item('r1'))
      await open()

      fireEvent.click(button('Dismiss'))
      dialogButton('Cancel')
      expect(adminApi.updateReport).not.toHaveBeenCalled()
      expect(button('Dismiss')).toBeEnabled()
    })

    it.each(['0', '-1'])('will not save a dosage tolerance of %s', async (value) => {
      const calculation = { formula: 'D/H', correctAnswer: 2, unit: 'mL', tolerance: null }
      serve(item('r1', { target: target({ question: question({ type: 'dosage', options: [], calculation }) }) }))
      await open()
      fireEvent.click(button('Correct'))

      const input = screen.getByLabelText<HTMLInputElement>('Tolerance (blank uses 0.1)')
      expect(input).toHaveValue(null)
      fireEvent.change(input, { target: { value } })
      fireEvent.click(button('Save and use'))
      expect(input).toBeInvalid()
      expect(adminApi.correctReported).not.toHaveBeenCalled()
    })

    it('uses checkboxes for select-all questions, and Cancel saves nothing', async () => {
      serve(item('r1', { target: target({ question: question({ type: 'sata' }) }) }))
      await open()
      fireEvent.click(button('Correct'))

      fireEvent.click(screen.getByRole('checkbox', { name: 'Option B is correct' }))
      expect(screen.getByRole('checkbox', { name: 'Option A is correct' })).toBeChecked()
      expect(screen.getByRole('checkbox', { name: 'Option B is correct' })).toBeChecked()

      fireEvent.click(button('Cancel'))
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(adminApi.correctReported).not.toHaveBeenCalled()
    })

    it('leaves a single-answer question with two marks unmarked', async () => {
      const options = [{ id: 'A', text: 'a', isCorrect: true }, { id: 'B', text: 'b', isCorrect: true }]
      serve(item('r1', { target: target({ question: question({ options }) }) }))
      await open()
      fireEvent.click(button('Correct'))

      for (const radio of screen.getAllByRole('radio')) expect(radio).not.toBeChecked()
    })

    it.each([[0.5, 0.5], [null, null]])('edits a dosage calculation with tolerance %s', async (tolerance, sent) => {
      vi.mocked(adminApi.correctReported).mockResolvedValue({})
      const calculation = { formula: 'D/H', correctAnswer: 2, unit: 'mL', tolerance }
      serve(item('r1', { target: target({ question: question({ type: 'dosage', options: [], calculation }) }) }))
      await open()
      fireEvent.click(button('Correct'))

      fireEvent.change(screen.getByLabelText('Formula'), { target: { value: 'D/H*Q' } })
      fireEvent.change(screen.getByLabelText('Correct answer'), { target: { value: '2.5' } })
      fireEvent.change(screen.getByLabelText('Unit'), { target: { value: 'tablets' } })
      fireEvent.click(button('Save and use'))

      await waitFor(() => expect(adminApi.correctReported).toHaveBeenCalledWith('r1', expect.objectContaining({
        options: [],
        calculation: { formula: 'D/H*Q', correctAnswer: 2.5, unit: 'tablets', tolerance: sent },
      })))
    })
  })
})

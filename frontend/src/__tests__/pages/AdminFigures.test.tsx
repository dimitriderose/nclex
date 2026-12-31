import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

const adminApi = vi.hoisted(() => ({
  listUsers: vi.fn(),
  getReports: vi.fn(),
  getAuditLog: vi.fn(),
  exportAuditLogCsv: vi.fn(),
  getContentCacheStatus: vi.fn(),
  getTextbookUsage: vi.fn(),
  getKpis: vi.fn(),
}))
vi.mock('../../services/admin-api', () => ({ adminApi }))
vi.mock('../../services/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))

import { AdminDashboard } from '../../pages/AdminDashboard'
import { share } from '../../components/admin/Bars'
import { localDayStart } from '../../services/dates'

const OLD_KPIS = {
  totalUsers: 40, activeUsersToday: 3, questionsAnsweredToday: 50, claudeApiCallsToday: 7, errorCountToday: 0,
  rateLimitHitsToday: 2, signupsThisWeek: 4, avgReadinessScore: 61, clientErrorsToday: 0,
  authFailuresToday: 0, externalServiceErrorsToday: 1,
}
const KPIS = {
  ...OLD_KPIS,
  activeUsersThisWeek: 10, activeUsersThisMonth: 20, signupsThisMonth: 9,
  retention: { cohort: 12, returned: 4, withinDays: 90 },
  streaks: { none: 30, days1to3: 6, days4to7: 3, over7: 1 },
  totalQuestionsAnswered: 4321,
  questionTypes: [{ type: 'mc', count: 30 }, { type: 'ngn', count: 10 }, { type: 'odd_one', count: 0 }],
  readinessBands: [{ band: 'Low', count: 1 }, { band: 'High', count: 3 }],
  weakestStep: { name: 'take_actions', correct: 6, total: 15 },
  weakestTopics: [{ name: 'Safety', correct: 5, total: 20 }],
  unreviewedReports: 5,
  claudeCallsThisWeek: 60, claudeCallsThisMonth: 200,
  claudeCostToday: 0.004, claudeCostThisWeek: 1.5, claudeCostThisMonth: 6,
  claudeCallsWithoutTokens: 3,
  rateLimitHitsByHour: [{ hour: '2026-12-30T10:00:00Z', count: 0 }, { hour: '2026-12-30T11:00:00Z', count: 2 }],
  lastCacheRefresh: { at: '2026-12-29T02:00:00Z', refreshed: 8, failed: 1 },
  questionsWrittenToday: 11,
  stepReportRates: [{ step: 'recognize_cues', reports: 2, answers: 340 }],
  caseCompletion: { started: 8, finished: 6 },
  mostReportedDrugs: [{ name: 'heparin', count: 2 }],
  mostFlaggedTopics: [],
}

const open = async (tab: string) => {
  render(<MemoryRouter><AdminDashboard /></MemoryRouter>)
  fireEvent.click(screen.getByRole('button', { name: tab }))
  await act(async () => {})
}
const tile = (label: string) => screen.getByText(label).closest('.kpi-card') as HTMLElement

beforeEach(() => {
  vi.resetAllMocks()
  adminApi.listUsers.mockResolvedValue({ users: [], totalPages: 0 })
  adminApi.getReports.mockResolvedValue({ reports: [], totalPages: 0, totalElements: 0 })
  adminApi.getAuditLog.mockResolvedValue({ logs: [], totalPages: 0 })
  adminApi.getContentCacheStatus.mockResolvedValue([])
  adminApi.getTextbookUsage.mockResolvedValue([])
  adminApi.getKpis.mockResolvedValue(KPIS)
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('share', () => {
  it('always gives the counts, with a percentage when there is a total', () => {
    expect(share(4, 12)).toBe('4 of 12 (33%)')
    expect(share(2, 340)).toBe('2 of 340 (0.6%)')
    expect(share(0, 0)).toBe('0 of 0')
  })
})

describe('localDayStart', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('gives local midnight across clock changes, and nothing for no day', () => {
    vi.stubEnv('TZ', 'America/New_York')
    expect(localDayStart('2026-03-08', 1)).toBe('2026-03-09T04:00:00.000Z')
    expect(localDayStart('2026-03-08')).toBe('2026-03-08T05:00:00.000Z')
    expect(localDayStart('2026-11-01', 1)).toBe('2026-11-02T05:00:00.000Z')
    // Here the clocks skip midnight itself, so that day starts at 1 am.
    vi.stubEnv('TZ', 'America/Santiago')
    expect(localDayStart('2026-09-06')).toBe('2026-09-06T04:00:00.000Z')
    expect(localDayStart('2026-09-06', 1)).toBe('2026-09-07T03:00:00.000Z')
    expect(localDayStart('')).toBeUndefined()
  })
})

describe('audit log filters', () => {
  it('filters by email and local days, shows emails, and exports the same', async () => {
    adminApi.getAuditLog.mockResolvedValue({
      logs: [{
        id: 'l1', eventType: 'ADMIN_IMPERSONATE', userId: 'abcdefgh-1', actorId: 'zyxwvuts-1',
        userEmail: 'stu@test.com', actorEmail: null, metadata: {}, ipAddress: null, createdAt: '2026-12-01T00:00:00Z',
      }],
      totalPages: 1,
    })
    adminApi.exportAuditLogCsv.mockResolvedValue(new Blob(['x']))
    URL.createObjectURL = vi.fn().mockReturnValue('blob:x')
    URL.revokeObjectURL = vi.fn()
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    await open('Audit log')
    expect(screen.getByText('stu@test.com')).toBeInTheDocument()
    expect(screen.getByText('zyxwvuts')).toBeInTheDocument()
    for (const name of ['User Edited', 'Temporary Password', 'Viewed as Student', 'Password Changed']) {
      expect(screen.getByRole('option', { name })).toBeInTheDocument()
    }

    fireEvent.change(screen.getByLabelText('Filter by email'), { target: { value: ' stu ' } })
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-12-01' } })
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-12-02' } })
    const filters = {
      eventType: undefined, email: 'stu',
      from: new Date(2026, 11, 1).toISOString(), to: new Date(2026, 11, 2, 23, 59, 59, 999).toISOString(),
    }
    await waitFor(() => expect(adminApi.getAuditLog).toHaveBeenLastCalledWith({ ...filters, page: 0 }))
    fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }))
    await waitFor(() => expect(URL.revokeObjectURL).toHaveBeenCalled())
    expect(adminApi.exportAuditLogCsv).toHaveBeenCalledWith(filters)

    adminApi.exportAuditLogCsv.mockRejectedValue(new Error('down'))
    fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not export')
  })

  it('ignores an answer for an older filter, and pages', async () => {
    adminApi.getAuditLog.mockResolvedValue({ logs: [], totalPages: 3 })
    await open('Audit log')
    let fail = () => {}
    adminApi.getAuditLog.mockReturnValueOnce(new Promise((_, reject) => { fail = () => reject(new Error('old')) }))
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    fireEvent.click(screen.getByRole('button', { name: 'Previous' }))
    await act(async () => fail())
    expect(screen.getByText('Page 1 of 3')).toBeInTheDocument()
  })
})

describe('report filters', () => {
  it('filters by reason, topic and date, and shows the reporter', async () => {
    adminApi.getReports.mockResolvedValue({
      reports: [{
        id: 'r1', questionTopic: 'Sepsis', questionData: {}, reportReason: 'Other', userNotes: null, reporter: 'stu***',
        status: 'PENDING', createdAt: '2026-12-01T00:00:00Z', matchingReports: 1,
        target: { kind: 'NONE', inUse: false, pulled: false, question: null, changedSinceReport: false },
      }],
      totalPages: 1,
    })
    await open('Reports')
    expect(screen.getByRole('article', { name: 'Other' })).toHaveTextContent('stu*** ·')
    fireEvent.click(screen.getByRole('button', { name: 'Filters' }))
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'Wrong rationale' } })
    fireEvent.change(screen.getByLabelText('Topic'), { target: { value: 'Sepsis' } })
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-12-01' } })
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-12-31' } })
    await waitFor(() => expect(adminApi.getReports).toHaveBeenLastCalledWith('PENDING', 0, {
      reason: 'Wrong rationale', topic: 'Sepsis',
      from: new Date(2026, 11, 1).toISOString(), to: new Date(2027, 0, 1).toISOString(),
    }))
  })
})

describe('content tab', () => {
  it('shows textbook usage and the last refresh', async () => {
    adminApi.getTextbookUsage.mockResolvedValue([
      { contentKey: 'openrn:pharmacology-3e', readers: 3, averagePage: 12.4, averagePercent: 8.6, lastReadAt: '2026-12-01T00:00:00Z' },
      { contentKey: 'openrn:pharmacology', readers: 2, averagePage: 1, averagePercent: null, lastReadAt: '2026-12-01T00:00:00Z' },
      { contentKey: 'other', readers: 1, averagePage: 1, averagePercent: null, lastReadAt: '2026-12-01T00:00:00Z' },
    ])
    await open('Content')
    const book = within((await screen.findByText('Nursing Pharmacology 3e')).closest('tr') as HTMLElement)
    expect(book.getByText('12')).toBeInTheDocument()
    expect(book.getByText('9%')).toBeInTheDocument()
    expect(screen.getByText('Nursing Pharmacology (1st edition)')).toBeInTheDocument()
    expect(screen.getByText('other')).toBeInTheDocument()
    expect(screen.getByText(/Last refresh: .+ 8 refreshed, 1 failed\./)).toBeInTheDocument()
  })

  it('copes with no readers, no refresh and a failure', async () => {
    adminApi.getKpis.mockResolvedValue({ ...KPIS, lastCacheRefresh: null })
    await open('Content')
    expect(screen.getByText('Nobody has opened a textbook yet.')).toBeInTheDocument()
    expect(screen.getByText('No refresh recorded yet.')).toBeInTheDocument()

    adminApi.getKpis.mockRejectedValue(new Error('down'))
    adminApi.getTextbookUsage.mockRejectedValue(new Error('down'))
    fireEvent.click(screen.getByRole('button', { name: 'Users' }))
    fireEvent.click(screen.getByRole('button', { name: 'Content' }))
    expect(await screen.findByText('Could not load textbook usage.')).toBeInTheDocument()
    expect(screen.queryByText(/Last refresh/)).not.toBeInTheDocument()
  })
})

describe('KPIs tab', () => {
  it('groups the figures, with counts beside every percentage', async () => {
    await open('KPIs')
    for (const name of ['Students', 'Content', 'Claude and costs', 'Quality checks']) {
      expect(screen.getByRole('region', { name })).toBeInTheDocument()
    }
    expect(tile('Came Back Within a Week')).toHaveTextContent('4 of 12 (33%)')
    expect(tile('Came Back Within a Week')).toHaveTextContent('Of students who registered 7 to 90 days ago')
    expect(tile('Built-in Case Studies Finished')).toHaveTextContent('6 of 8 (75%)')
    expect(tile('Weakest Judgment Step')).toHaveTextContent('6 of 15 (40%) right')
    expect(tile('Estimated Cost Today')).toHaveTextContent('$0.0040')
    expect(tile('Estimated Cost This Month')).toHaveTextContent('$6.00')
    expect(tile('Last Cache Refresh')).toHaveTextContent('8 refreshed, 1 failed')
    expect(screen.getByText(/3 calls in the last 30 days/)).toHaveTextContent('estimated from an average')
    expect(screen.getAllByText('30 of 40 (75%)')).toHaveLength(2)
    expect(screen.getByText('2 of 340 (0.6%) reported')).toBeInTheDocument()
    expect(screen.getByText('Odd one')).toBeInTheDocument()
    expect(screen.getByText('Nothing flagged yet.')).toBeInTheDocument()
    expect(screen.getByText('Hits by hour')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '5 unreviewed reports. Open the Reports tab' }))
    expect(screen.getByLabelText('Report status')).toBeInTheDocument()
  })

  it('leaves out what an older server does not send', async () => {
    adminApi.getKpis.mockResolvedValue(OLD_KPIS)
    await open('KPIs')
    expect(screen.getByText('Total Users')).toBeInTheDocument()
    expect(screen.queryByText('Active This Week')).not.toBeInTheDocument()
    expect(screen.queryByText(/Estimated Cost/)).not.toBeInTheDocument()
    expect(screen.queryByText('Unreviewed Reports')).not.toBeInTheDocument()
  })

  it('says so for quiet hours and a single call without tokens', async () => {
    adminApi.getKpis.mockResolvedValue({
      ...KPIS, claudeCallsWithoutTokens: 1, rateLimitHitsByHour: [], weakestStep: null, lastCacheRefresh: null,
    })
    await open('KPIs')
    expect(screen.getByText(/^1 call in the last 30 days/)).toBeInTheDocument()
    expect(screen.getByText('No rate limit hits in the last 24 hours.')).toBeInTheDocument()
    expect(tile('Last Cache Refresh')).toHaveTextContent('Never')
  })

  it('refreshes each minute while visible, keeping old figures on failure', async () => {
    vi.useFakeTimers()
    let visibility: DocumentVisibilityState = 'visible'
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)
    const show = (state: DocumentVisibilityState) => act(async () => {
      visibility = state
      document.dispatchEvent(new Event('visibilitychange'))
    })
    const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
    await open('KPIs')
    expect(screen.getByText(/^Last updated/)).toBeInTheDocument()

    adminApi.getKpis.mockRejectedValueOnce(new Error('down'))
    await pass(60_000)
    expect(screen.getByText(/^Could not refresh\. Showing figures from/)).toBeInTheDocument()
    expect(screen.getByText('Total Users')).toBeInTheDocument()

    await show('hidden')
    const before = adminApi.getKpis.mock.calls.length
    await pass(5 * 60_000)
    expect(adminApi.getKpis).toHaveBeenCalledTimes(before)
    await show('visible')
    expect(adminApi.getKpis).toHaveBeenCalledTimes(before + 1)
    expect(screen.getByText(/^Last updated/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Users' }))
    await pass(5 * 60_000)
    expect(adminApi.getKpis).toHaveBeenCalledTimes(before + 1)
  })
})

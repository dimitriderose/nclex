import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'

const adminApi = vi.hoisted(() => ({
  listUsers: vi.fn(),
  getReports: vi.fn(),
  updateUser: vi.fn(),
  temporaryPassword: vi.fn(),
  getUserStats: vi.fn(),
  softDeleteUser: vi.fn(),
  getTwoFactorRequirement: () => new Promise(() => {}),
  getSignUps: vi.fn(),
}))
vi.mock('../../services/admin-api', () => ({ adminApi }))
vi.mock('../../services/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))

import { AdminDashboard } from '../../pages/AdminDashboard'

const person = (id: string, over: Record<string, unknown> = {}) => ({
  id, email: `${id}@test.com`, role: 'USER', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
  deletionRequestedAt: null, deactivated: false, lastActiveAt: null, questionsAnswered: 0, readinessScore: null,
  examDate: null, readinessBand: null, mustChangePassword: false, ...over,
})

const show = async (...users: ReturnType<typeof person>[]) => {
  adminApi.listUsers.mockResolvedValue({ users, totalPages: 1 })
  render(<MemoryRouter><AdminDashboard userId="me" /></MemoryRouter>)
  await screen.findByText(users[0].email, { exact: false })
}
const openUser = (email: string) => fireEvent.click(screen.getByRole('button', { name: email }))
const openFilters = () => fireEvent.click(screen.getByRole('button', { name: /^Filters/ }))
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))

beforeEach(() => {
  vi.resetAllMocks()
  adminApi.getReports.mockResolvedValue({ totalElements: 0 })
  adminApi.getSignUps.mockResolvedValue({ approvalRequired: false, waiting: [] })
})
afterEach(() => vi.restoreAllMocks())

describe('admin users tab', () => {
  it('sends the filters and ignores an answer for an older filter', async () => {
    await show(person('first'))
    openFilters()
    let answerOld = (_: unknown) => {}
    adminApi.listUsers.mockReturnValueOnce(new Promise((resolve) => { answerOld = resolve }))
    fireEvent.change(screen.getByLabelText('Role'), { target: { value: 'USER' } })
    adminApi.listUsers.mockResolvedValue({ users: [person('newest', { readinessBand: 'High', readinessScore: 80 })], totalPages: 1 })
    fireEvent.change(screen.getByLabelText('Readiness'), { target: { value: 'High' } })
    expect(await screen.findByText('newest@test.com')).toBeInTheDocument()
    // A closed card still says that filters are in use.
    expect(screen.getByRole('button', { name: 'Filters (2)' })).toBeInTheDocument()

    await act(async () => answerOld({ users: [person('outdated')], totalPages: 9 }))
    expect(screen.queryByText('outdated@test.com')).not.toBeInTheDocument()
    expect(screen.getByText('Page 1 of 1')).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('Created from'), { target: { value: '2026-01-01' } })
    fireEvent.change(screen.getByLabelText('Created to'), { target: { value: '2026-02-01' } })
    await waitFor(() => expect(adminApi.listUsers).toHaveBeenLastCalledWith(undefined, 0, 25, {
      role: 'USER', readiness: 'High',
      createdFrom: new Date(2026, 0, 1).toISOString(), createdTo: new Date(2026, 1, 2).toISOString(),
    }))
  })

  it('closes the filters on Escape and on a click elsewhere', async () => {
    await show(person('ann'))
    const button = screen.getByRole('button', { name: 'Filters' })
    openFilters()
    expect(button).toHaveAttribute('aria-expanded', 'true')
    fireEvent.pointerDown(screen.getByLabelText('Role'))
    fireEvent.keyDown(button, { key: 'a' })
    expect(button).toHaveAttribute('aria-expanded', 'true')
    fireEvent.keyDown(screen.getByLabelText('Role'), { key: 'Escape' })
    expect(button).toHaveAttribute('aria-expanded', 'false')
    expect(button).toHaveFocus()
    openFilters()
    fireEvent.pointerDown(document.body)
    expect(screen.queryByLabelText('Role')).not.toBeInTheDocument()
  })

  it('opens a row from the keyboard into a panel that Escape and Close put away', async () => {
    const user = userEvent.setup()
    await show(person('ann'), person('bea'))
    const row = screen.getByRole('button', { name: 'ann@test.com' })
    row.focus()
    await user.keyboard('{Enter}')
    const panel = screen.getByRole('complementary', { name: 'ann@test.com' })
    expect(within(panel).getByRole('heading', { name: 'ann@test.com' })).toHaveFocus()
    expect(row).toHaveAttribute('aria-current', 'true')
    expect(within(panel).getByRole('link', { name: 'View as student' })).toHaveAttribute('href', '/admin/view/ann')
    await user.keyboard('a{Escape}')
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument()
    expect(row).toHaveFocus()

    await user.keyboard(' ')
    click('Close')
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument()
    expect(row).toHaveFocus()
  })

  it('closes the panel of someone who leaves the list', async () => {
    await show(person('ann'))
    openUser('ann@test.com')
    adminApi.listUsers.mockResolvedValue({ users: [], totalPages: 0 })
    fireEvent.change(screen.getByLabelText('Search by email'), { target: { value: 'zzz' } })
    expect(await screen.findByText('No users found.')).toBeInTheDocument()
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument()
  })

  it('offers no Role, Temporary password or View as student on your own account', async () => {
    await show(person('me', { role: 'ADMIN' }), person('other', { role: 'ADMIN' }))
    openUser('me@test.com')
    for (const name of ['Role', 'Temporary password']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument()
    }
    expect(screen.queryByRole('link', { name: 'View as student' })).not.toBeInTheDocument()
    openUser('other@test.com')
    expect(screen.getByRole('button', { name: 'Role' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Temporary password' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'View as student' })).not.toBeInTheDocument()
  })

  it('edits the email and exam date, showing why a save failed', async () => {
    await show(person('ann', { examDate: '2027-03-01' }))
    openUser('ann@test.com')
    click('Edit')
    const dialog = within(screen.getByRole('dialog'))
    expect(dialog.getByLabelText('Exam date')).toHaveValue('2027-03-01')
    fireEvent.change(dialog.getByLabelText('Email'), { target: { value: 'new@test.com' } })
    fireEvent.change(dialog.getByLabelText('Exam date'), { target: { value: '' } })
    adminApi.updateUser.mockRejectedValueOnce(new Error('That email is already in use'))
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }))
    const cancel = new Event('cancel', { cancelable: true })
    screen.getByRole('dialog').dispatchEvent(cancel)
    expect(cancel.defaultPrevented).toBe(true)
    expect(await dialog.findByRole('alert')).toHaveTextContent('already in use')

    adminApi.updateUser.mockResolvedValue({})
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(adminApi.updateUser).toHaveBeenLastCalledWith('ann', { email: 'new@test.com', examDate: null })
    expect(adminApi.listUsers).toHaveBeenCalledTimes(2)

    click('Edit')
    fireEvent.change(screen.getByLabelText('Exam date'), { target: { value: '2027-04-01' } })
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(adminApi.updateUser).toHaveBeenLastCalledWith('ann', { examDate: '2027-04-01' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    click('Edit')
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'other@test.com' } })
    click('Save')
    await waitFor(() => expect(adminApi.updateUser).toHaveBeenLastCalledWith('ann', { email: 'other@test.com' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    // Nothing differs, even after a change and back: nothing is saved.
    adminApi.updateUser.mockClear()
    click('Edit')
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'typo@test.com' } })
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'ann@test.com' } })
    click('Save')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(adminApi.updateUser).not.toHaveBeenCalled()

    click('Edit')
    click('Cancel')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('confirms before a temporary password, shows it once and copies it', async () => {
    await show(person('ann'))
    openUser('ann@test.com')
    click('Temporary password')
    const dialog = () => screen.getByRole('dialog')
    expect(dialog()).toHaveTextContent('signs them out on every device')
    expect(dialog()).toHaveTextContent('passkeys keep working')
    expect(dialog()).toHaveTextContent('delete them under Passkeys')
    expect(adminApi.temporaryPassword).not.toHaveBeenCalled()
    click('Cancel')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    click('Temporary password')
    adminApi.temporaryPassword.mockRejectedValueOnce(new Error('Too many'))
    click('Create temporary password')
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many')

    adminApi.temporaryPassword.mockResolvedValue({ temporaryPassword: 'Xy7pQm4rT9wk' })
    const create = screen.getByRole('button', { name: 'Create temporary password' })
    fireEvent.click(create)
    fireEvent.click(create)
    expect(await screen.findByText('Xy7pQm4rT9wk')).toBeInTheDocument()
    expect(adminApi.temporaryPassword).toHaveBeenCalledTimes(2)
    expect(dialog()).toHaveTextContent("It can't be shown again")
    expect(dialog()).toHaveTextContent('the app sends no email')
    const cancel = new Event('cancel', { cancelable: true })
    dialog().dispatchEvent(cancel)
    expect(cancel.defaultPrevented).toBe(true)

    const writeText = vi.fn().mockRejectedValueOnce(new Error('denied')).mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    click('Copy')
    expect(await screen.findByText(/Could not copy/)).toBeInTheDocument()
    click('Copy')
    expect(await screen.findByText('Copied.')).toBeInTheDocument()
    expect(writeText).toHaveBeenLastCalledWith('Xy7pQm4rT9wk')
    click('Done')
    expect(screen.queryByText('Xy7pQm4rT9wk')).not.toBeInTheDocument()
  })

  it('shows a student’s stats and returns focus on the way back', async () => {
    adminApi.getUserStats.mockResolvedValue({
      user: person('ann', { readinessScore: 62, readinessBand: 'Borderline', examDate: '2027-03-01' }),
      dailyStudyMinutes: 30,
      progress: {
        questionsAnswered: 120, streak: 4, today: '2026-12-30', examDate: null,
        topics: [{ topic: 'Safety', correct: 4, total: 12 }],
        ncjmmSteps: [{ step: 'recognize_cues', correct: 0, total: 0 }],
        activity: [{ date: '2026-12-29', count: 10, correct: 7 }],
      },
      exams: [{ id: 'e1', startedAt: '2026-12-01T10:00:00Z', completedAt: null, status: 'COMPLETED', answered: 120, correct: 60 }],
      flags: {
        counts: { CONFUSED: 2, SOMETHING_NEW: 1 },
        recent: [
          { id: 'f1', topic: 'Safety', category: 'CONFUSED', stem: 'Which first?', createdAt: '2026-12-02T00:00:00Z' },
          { id: 'f2', topic: 'Safety', category: 'REVIEW', stem: null, createdAt: '2026-12-02T00:00:00Z' },
        ],
      },
    })
    await show(person('ann'))
    openUser('ann@test.com')
    click('View stats')
    const panel = within(await screen.findByRole('region', { name: 'Stats for ann@test.com' }))
    expect(await panel.findByText('62.0 (Borderline)')).toBeInTheDocument()
    expect(panel.getByText('4 of 12 (33%) right')).toBeInTheDocument()
    expect(panel.getByText('Not answered')).toBeInTheDocument()
    expect(panel.getByText(/10 answered, 7 right/)).toBeInTheDocument()
    expect(panel.getByText(/60 of 120 right\./)).toHaveTextContent('Completed')
    expect(panel.queryByText(/pass|fail/i)).not.toBeInTheDocument()
    expect(panel.getByText('Confused: 2 · Something new: 1')).toBeInTheDocument()
    expect(panel.getByText('No question text')).toBeInTheDocument()

    click('Back to users')
    expect(await screen.findByRole('button', { name: 'View stats' })).toHaveFocus()
  })

  it('copes with a student with no data, and with a failure', async () => {
    adminApi.getUserStats.mockResolvedValueOnce({
      user: person('ann'),
      dailyStudyMinutes: 30,
      progress: { questionsAnswered: 0, streak: 0, today: '2026-12-30', examDate: null, topics: [], ncjmmSteps: [], activity: [] },
      exams: [],
      flags: { counts: {}, recent: [] },
    })
    await show(person('ann'))
    openUser('ann@test.com')
    click('View stats')
    for (const text of ['No topic scores yet.', 'No clinical judgment figures yet.', 'No questions answered yet.',
      'No exams yet.', 'Nothing flagged yet.', 'Not set', 'Not yet']) {
      expect(await screen.findByText(text)).toBeInTheDocument()
    }
    click('Back to users')
    adminApi.getUserStats.mockRejectedValueOnce(new Error('User not found'))
    click('View stats')
    expect(await screen.findByRole('alert')).toHaveTextContent('User not found')
  })
})

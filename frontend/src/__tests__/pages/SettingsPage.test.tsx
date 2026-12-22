import { StrictMode } from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { StudyPlan } from '../../types'

const mockGetPlan = vi.fn()
const mockChangePassword = vi.fn()
const mockDelete = vi.fn()

vi.mock('../../services/api', () => ({
  api: {
    getStudyPlan: () => mockGetPlan(),
    changePassword: (...args: unknown[]) => mockChangePassword(...args),
    deleteAccount: (...args: unknown[]) => mockDelete(...args),
  },
}))

import { SettingsPage } from '../../pages/SettingsPage'

const onDeleted = vi.fn()

const plan: StudyPlan = {
  examDate: '2027-01-01',
  examStatus: 'UPCOMING',
  daysToExam: 10,
  dailyStudyMinutes: 30,
  dailyQuestionGoal: 20,
  answeredToday: 5,
  enoughHistory: true,
  estimatedMinutes: 23,
  weakestStep: null,
  items: [],
}

function renderSettings() {
  render(
    <StrictMode>
      <MemoryRouter><SettingsPage email="Student@Example.com" onAccountDeleted={onDeleted} /></MemoryRouter>
    </StrictMode>,
  )
}

function fillPasswords(current: string, next: string, confirmation: string) {
  fireEvent.change(screen.getByLabelText('Current password'), { target: { value: current } })
  fireEvent.change(screen.getByLabelText('New password'), { target: { value: next } })
  fireEvent.change(screen.getByLabelText('Confirm new password'), { target: { value: confirmation } })
  fireEvent.click(screen.getByRole('button', { name: 'Change password' }))
}

function openDialog() {
  fireEvent.click(screen.getByRole('button', { name: 'Delete my account' }))
  const dialog = screen.getByRole('dialog', { name: 'Delete your account?' })
  return {
    dialog,
    input: within(dialog).getByRole('textbox'),
    cancel: within(dialog).getByRole('button', { name: 'Cancel' }),
    confirm: within(dialog).getByRole('button', { name: 'Delete my account' }),
  }
}

describe('SettingsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetPlan.mockResolvedValue(plan)
  })

  it('shows the email and the study preferences', async () => {
    renderSettings()
    expect(screen.getByText('Student@Example.com')).toBeInTheDocument()
    expect(await screen.findByLabelText('Exam date')).toHaveValue('2027-01-01')
  })

  it('keeps the other sections when the study plan cannot be loaded', async () => {
    mockGetPlan.mockRejectedValue('offline')
    renderSettings()
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load your study preferences.')
    expect(screen.getByLabelText('Current password')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Delete my account' })).toBeInTheDocument()
  })

  it('changes the password and clears the fields', async () => {
    mockChangePassword.mockResolvedValue({ message: 'ok' })
    renderSettings()
    expect(screen.getByLabelText('Current password')).toHaveAttribute('autocomplete', 'current-password')
    expect(screen.getByLabelText('New password')).toHaveAttribute('autocomplete', 'new-password')

    fillPasswords('old-password', 'new-password', 'new-password')

    expect(await screen.findByText('Password changed. Other devices have been signed out.')).toBeInTheDocument()
    expect(mockChangePassword).toHaveBeenCalledWith('old-password', 'new-password')
    expect(screen.getByLabelText('Current password')).toHaveValue('')
    expect(screen.getByLabelText('New password')).toHaveValue('')
    expect(screen.getByLabelText('Confirm new password')).toHaveValue('')
  })

  it.each([
    ['short', 'short', /at least 8/],
    ['x'.repeat(73), 'x'.repeat(73), /72 characters or fewer/],
    ['é'.repeat(37), 'é'.repeat(37), /Use fewer accented or special characters/],
    ['new-password', 'other-password', /do not match/],
  ])('rejects the new password %s', (next, confirmation, message) => {
    renderSettings()
    fillPasswords('old-password', next, confirmation)
    expect(screen.getByText(message)).toBeInTheDocument()
    expect(mockChangePassword).not.toHaveBeenCalled()
  })

  it('shows why the password could not be changed', async () => {
    mockChangePassword.mockRejectedValue(new Error('Current password is incorrect'))
    renderSettings()
    fillPasswords('wrong-password', 'new-password', 'new-password')
    expect(await screen.findByText('Current password is incorrect')).toBeInTheDocument()
    expect(screen.getByLabelText('New password')).toHaveValue('new-password')
  })

  it('enables deletion only once the email matches', async () => {
    const deletion = { deletionScheduledAt: '2027-01-21T00:00:00Z', emailAvailable: true }
    mockDelete.mockResolvedValue(deletion)
    renderSettings()
    const { dialog, input, confirm } = openDialog()

    expect(dialog).toHaveAttribute('aria-modal', 'true')
    expect(dialog).toHaveTextContent('You have 30 days to cancel before deletion is final.')
    expect(input).toHaveFocus()
    expect(confirm).toBeDisabled()
    fireEvent.change(input, { target: { value: 'other@example.com' } })
    fireEvent.submit(input)
    expect(mockDelete).not.toHaveBeenCalled()

    fireEvent.change(input, { target: { value: '  student@example.com ' } })
    fireEvent.click(confirm)

    await waitFor(() => expect(onDeleted).toHaveBeenCalledWith(deletion))
    expect(mockDelete).toHaveBeenCalledWith('student@example.com')
  })

  it('closes on Escape or Cancel and returns focus', () => {
    renderSettings()
    const opener = screen.getByRole('button', { name: 'Delete my account' })

    openDialog()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(opener).toHaveFocus()

    fireEvent.click(openDialog().cancel)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(opener).toHaveFocus()
  })

  it('keeps Tab inside the dialog', async () => {
    renderSettings()
    await screen.findByLabelText('Exam date')
    const { input, cancel } = openDialog()

    // The delete button is disabled, so Cancel is last.
    cancel.focus()
    fireEvent.keyDown(document, { key: 'Tab' })
    expect(input).toHaveFocus()
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true })
    expect(cancel).toHaveFocus()

    cancel.blur()
    fireEvent.keyDown(document, { key: 'Tab' })
    expect(input).toHaveFocus()

    // Moving between controls inside the dialog is left to the browser.
    expect(fireEvent.keyDown(document, { key: 'Tab' })).toBe(true)
  })

  it('cannot be closed while deleting, and shows a failure', async () => {
    let fail: (err: Error) => void = () => {}
    mockDelete.mockReturnValue(new Promise((_, reject) => { fail = reject }))
    renderSettings()
    const { input, cancel, confirm } = openDialog()
    fireEvent.change(input, { target: { value: 'student@example.com' } })
    fireEvent.click(confirm)

    expect(cancel).toBeDisabled()
    expect(input).toHaveFocus()
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.submit(input)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(mockDelete).toHaveBeenCalledTimes(1)

    fail(new Error('Please try again'))
    expect(await screen.findByText('Please try again')).toBeInTheDocument()
    expect(cancel).toBeEnabled()
    expect(onDeleted).not.toHaveBeenCalled()
  })
})

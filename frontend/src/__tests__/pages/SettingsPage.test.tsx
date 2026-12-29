import { StrictMode } from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { AuthUser, StudyPlan } from '../../types'
import { fakePasskeySupport } from '../../test/mocks/passkeys'

const mockGetPlan = vi.fn()
const mockChangePassword = vi.fn()
const mockDelete = vi.fn()
const mockChangeEmail = vi.fn()
const mockUpdateProfile = vi.fn()
const mockUpdateMode = vi.fn()

vi.mock('../../services/api', () => ({
  api: {
    getStudyPlan: () => mockGetPlan(),
    changePassword: (...args: unknown[]) => mockChangePassword(...args),
    deleteAccount: (...args: unknown[]) => mockDelete(...args),
    changeEmail: (...args: unknown[]) => mockChangeEmail(...args),
    updateProfile: (...args: unknown[]) => mockUpdateProfile(...args),
    updateQuestionMode: (...args: unknown[]) => mockUpdateMode(...args),
    listPasskeys: () => Promise.resolve([]),
  },
}))

import { SettingsPage } from '../../pages/SettingsPage'

const onDeleted = vi.fn()
const onUserChanged = vi.fn()
const user: AuthUser = { authenticated: true, userId: 'u1', email: 'Student@Example.com', role: 'USER' }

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

function renderSettings(changes: Partial<AuthUser> = {}) {
  const page = (next: Partial<AuthUser>) => (
    <StrictMode>
      <MemoryRouter><SettingsPage user={{ ...user, ...next }} onUserChanged={onUserChanged} onAccountDeleted={onDeleted} /></MemoryRouter>
    </StrictMode>
  )
  const { rerender } = render(page(changes))
  /** As when the user changes from outside the page. */
  return (next: Partial<AuthUser>) => rerender(page(next))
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

  it('saves the display name, which defaults to the email prefix', async () => {
    mockUpdateProfile.mockResolvedValue({ displayName: 'Sam' })
    renderSettings()
    const input = screen.getByLabelText('Display name')
    expect(input).toHaveAttribute('placeholder', 'Student')
    expect(input).toHaveAttribute('maxlength', '50')

    fireEvent.change(input, { target: { value: ' Sam ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save name' }))

    expect(await screen.findByText('Display name saved.')).toBeInTheDocument()
    expect(mockUpdateProfile).toHaveBeenCalledWith(' Sam ')
    expect(onUserChanged).toHaveBeenCalledWith({ displayName: 'Sam' })
    expect(input).toHaveValue('Sam')
  })

  it('clears the display name, or shows why it could not be saved', async () => {
    mockUpdateProfile.mockResolvedValueOnce({ displayName: null }).mockRejectedValue(new Error('Too long'))
    renderSettings({ displayName: 'Sam' })
    const input = screen.getByLabelText('Display name')
    expect(input).toHaveValue('Sam')

    fireEvent.change(input, { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save name' }))
    expect(await screen.findByText('Display name saved.')).toBeInTheDocument()
    expect(onUserChanged).toHaveBeenCalledWith({ displayName: null })

    fireEvent.click(screen.getByRole('button', { name: 'Save name' }))
    expect(await screen.findByText('Too long')).toBeInTheDocument()
  })

  function submitEmail() {
    fireEvent.change(screen.getByLabelText('New email'), { target: { value: 'new@example.com' } })
    fireEvent.change(screen.getByLabelText('Your current password'), { target: { value: 'password123' } })
    fireEvent.click(screen.getByRole('button', { name: 'Change email' }))
  }

  it('changes the email and clears the fields', async () => {
    mockChangeEmail.mockResolvedValue({ message: 'ok', email: 'new@example.com', emailAvailable: false })
    renderSettings()
    expect(screen.getByLabelText('New email')).toHaveAttribute('type', 'email')
    expect(screen.getByLabelText('New email')).toHaveAttribute('autocomplete', 'email')
    expect(screen.getByLabelText('Your current password')).toHaveAttribute('autocomplete', 'current-password')
    expect(screen.getByText(/We can't check that you own the new address/)).toBeInTheDocument()

    submitEmail()

    expect(await screen.findByText('Email changed. Other devices have been signed out.')).toBeInTheDocument()
    expect(mockChangeEmail).toHaveBeenCalledWith('password123', 'new@example.com')
    expect(onUserChanged).toHaveBeenCalledWith({ email: 'new@example.com' })
    expect(screen.getByLabelText('New email')).toHaveValue('')
    expect(screen.getByLabelText('Your current password')).toHaveValue('')
  })

  it('shows why the email could not be changed', async () => {
    mockChangeEmail.mockRejectedValue(new Error('An account with this email already exists'))
    renderSettings()
    submitEmail()
    expect(await screen.findByText('An account with this email already exists')).toBeInTheDocument()
    expect(screen.getByLabelText('New email')).toHaveValue('new@example.com')
    expect(onUserChanged).not.toHaveBeenCalled()
  })

  it('saves the question mode as soon as it is picked', async () => {
    mockUpdateMode.mockResolvedValue({ questionMode: 'NGN' })
    renderSettings()
    const select = screen.getByLabelText('Default question mode')
    expect(select).toHaveValue('MC')

    fireEvent.change(select, { target: { value: 'NGN' } })

    expect(await screen.findByText('Saved')).toBeInTheDocument()
    expect(mockUpdateMode).toHaveBeenCalledWith('NGN')
    expect(onUserChanged).toHaveBeenCalledWith({ questionMode: 'NGN' })
  })

  it('puts the question mode back when it could not be saved', async () => {
    mockUpdateMode.mockRejectedValue(new Error('Could not reach the server.'))
    renderSettings({ questionMode: 'MIXED' })
    const select = screen.getByLabelText('Default question mode')

    fireEvent.change(select, { target: { value: 'NGN' } })

    expect(await screen.findByText('Could not reach the server.')).toBeInTheDocument()
    expect(select).toHaveValue('MIXED')
    expect(onUserChanged).not.toHaveBeenCalled()
  })

  it('follows a display name that changes later, keeping "Saved" and unsaved typing', async () => {
    mockUpdateProfile.mockResolvedValue({ displayName: 'Sam' })
    const change = renderSettings({ displayName: 'Old' })
    const input = screen.getByLabelText('Display name')

    change({ displayName: 'Server' })
    expect(input).toHaveValue('Server')

    fireEvent.change(input, { target: { value: 'Sam' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save name' }))
    expect(await screen.findByText('Display name saved.')).toBeInTheDocument()
    change({ displayName: 'Sam' })
    expect(screen.getByText('Display name saved.')).toBeInTheDocument()

    change({ displayName: 'Other tab' })
    expect(input).toHaveValue('Other tab')
    expect(screen.queryByText('Display name saved.')).not.toBeInTheDocument()

    fireEvent.change(input, { target: { value: 'Half typed' } })
    change({ displayName: 'Again' })
    expect(input).toHaveValue('Half typed')
  })

  it('follows a question mode that changes later, keeping "Saved" after its own save', async () => {
    mockUpdateMode.mockResolvedValue({ questionMode: 'NGN' })
    const change = renderSettings()
    const select = screen.getByLabelText('Default question mode')

    change({ questionMode: 'MIXED' })
    expect(select).toHaveValue('MIXED')

    fireEvent.change(select, { target: { value: 'NGN' } })
    expect(await screen.findByText('Saved')).toBeInTheDocument()
    change({ questionMode: 'NGN' })
    expect(select).toHaveValue('NGN')
    expect(screen.getByText('Saved')).toBeInTheDocument()

    change({ questionMode: 'MC' })
    expect(select).toHaveValue('MC')
    expect(screen.queryByText('Saved')).not.toBeInTheDocument()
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

describe('SettingsPage passkeys', () => {
  it('says after a password change that passkeys still work', async () => {
    mockGetPlan.mockResolvedValue(plan)
    mockChangePassword.mockResolvedValue({ message: 'ok' })
    const browser = fakePasskeySupport()
    renderSettings()

    fillPasswords('old-password', 'new-password', 'new-password')

    expect(await screen.findByText(/Password changed/)).toHaveTextContent(
      "Password changed. Other devices have been signed out. Your passkeys still work. Remove any you don't recognise below.",
    )
    browser.remove()
  })

  it('has the section only where passkeys are supported', async () => {
    mockGetPlan.mockResolvedValue(plan)
    renderSettings()
    expect(screen.queryByRole('heading', { name: 'Passkeys' })).not.toBeInTheDocument()

    const browser = fakePasskeySupport()
    renderSettings()
    expect(await screen.findByText('You have no passkeys yet.')).toBeInTheDocument()
    browser.remove()
  })
})

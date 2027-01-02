import { StrictMode } from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { AuthUser, StudyPlan } from '../../types'
import { fakePasskeySupport } from '../../test/mocks/passkeys'

const mockGetPlan = vi.fn()
const mockChangePassword = vi.fn()
const mockDelete = vi.fn()
const mockChangeEmail = vi.fn()
const mockUpdateProfile = vi.fn()
const mockUpdateMode = vi.fn()
const mockUpdateStudy = vi.fn()

vi.mock('../../services/api', () => ({
  api: {
    getStudyPlan: () => mockGetPlan(),
    changePassword: (...args: unknown[]) => mockChangePassword(...args),
    deleteAccount: (...args: unknown[]) => mockDelete(...args),
    changeEmail: (...args: unknown[]) => mockChangeEmail(...args),
    updateProfile: (...args: unknown[]) => mockUpdateProfile(...args),
    updateQuestionMode: (...args: unknown[]) => mockUpdateMode(...args),
    updateStudyPreferences: (...args: unknown[]) => mockUpdateStudy(...args),
    listPasskeys: () => Promise.resolve([]),
    getTwoFactor: () => new Promise(() => {}),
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

/** Opens one setting. */
const change = (setting: string) => fireEvent.click(screen.getByRole('button', { name: `Change ${setting}` }))
const studyLoaded = () => screen.findByRole('button', { name: 'Change exam date' })

function fillPasswords(current: string, next: string, confirmation: string) {
  change('password')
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

  it('shows each setting with its current value, and no form', async () => {
    renderSettings()
    await studyLoaded()
    expect(screen.getByText('Student@Example.com')).toBeInTheDocument()
    expect(screen.getByText('January 1, 2027')).toBeInTheDocument()
    expect(screen.getByText('30 minutes')).toBeInTheDocument()
    expect(screen.getByText('Multiple choice')).toBeInTheDocument()
    // Without a display name, the name is the email's prefix.
    expect(screen.getByText('Student')).toBeInTheDocument()
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Current password')).not.toBeInTheDocument()
  })

  it('opens one form at a time, and returns focus on Cancel', () => {
    renderSettings()
    change('password')
    expect(screen.getByLabelText('Current password')).toHaveFocus()
    fireEvent.change(screen.getByLabelText('Current password'), { target: { value: 'typed' } })

    change('email')
    expect(screen.queryByLabelText('Current password')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByLabelText('New email')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Change email' })).toHaveFocus()

    change('password')
    expect(screen.getByLabelText('Current password')).toHaveValue('')
  })

  it('saves the exam date and the daily time, each with the other unchanged', async () => {
    mockUpdateStudy
      .mockResolvedValueOnce({ ...plan, examDate: '2027-02-10' })
      .mockResolvedValueOnce({ ...plan, examDate: '2027-02-10', dailyStudyMinutes: 60 })
    renderSettings()
    await studyLoaded()

    change('exam date')
    fireEvent.change(screen.getByLabelText('Exam date'), { target: { value: '2027-02-10' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('February 10, 2027')).toBeInTheDocument()
    expect(mockUpdateStudy).toHaveBeenLastCalledWith({ examDate: '2027-02-10', dailyStudyMinutes: 30 })
    expect(screen.getByRole('status')).toHaveTextContent('Saved')
    expect(screen.getByRole('button', { name: 'Change exam date' })).toHaveFocus()

    change('daily study time')
    fireEvent.change(screen.getByLabelText('Daily study time'), { target: { value: '60' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.queryByRole('combobox')).not.toBeInTheDocument())
    expect(screen.getByText('60 minutes')).toBeInTheDocument()
    expect(mockUpdateStudy).toHaveBeenLastCalledWith({ examDate: '2027-02-10', dailyStudyMinutes: 60 })
  })

  it('clears the exam date, and keeps the form when it cannot be saved', async () => {
    mockUpdateStudy.mockRejectedValueOnce(new Error('Too far away')).mockResolvedValue({ ...plan, examDate: null })
    renderSettings()
    await studyLoaded()
    change('exam date')
    fireEvent.change(screen.getByLabelText('Exam date'), { target: { value: '' } })

    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Too far away')

    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('Not set')).toBeInTheDocument()
    expect(mockUpdateStudy).toHaveBeenLastCalledWith({ examDate: null, dailyStudyMinutes: 30 })
  })

  it('saves the display name, and shows it at the row', async () => {
    mockUpdateProfile.mockResolvedValue({ displayName: 'Sam' })
    const update = renderSettings()
    change('name')
    const input = screen.getByLabelText('Display name')
    expect(input).toHaveAttribute('placeholder', 'Student')
    expect(input).toHaveAttribute('maxlength', '50')

    fireEvent.change(input, { target: { value: ' Sam ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save name' }))

    expect(await screen.findByText('Display name saved.')).toBeInTheDocument()
    expect(mockUpdateProfile).toHaveBeenCalledWith(' Sam ')
    expect(onUserChanged).toHaveBeenCalledWith({ displayName: 'Sam' })
    update({ displayName: 'Sam' })
    expect(screen.getByText('Sam')).toBeInTheDocument()
    expect(screen.getByText('Display name saved.')).toBeInTheDocument()

    // A later change from elsewhere makes the message out of date.
    update({ displayName: 'Other tab' })
    expect(screen.queryByText('Display name saved.')).not.toBeInTheDocument()
  })

  it('clears the display name, or shows why it could not be saved', async () => {
    mockUpdateProfile.mockResolvedValueOnce({ displayName: null }).mockRejectedValue(new Error('Too long'))
    renderSettings({ displayName: 'Sam' })
    change('name')
    fireEvent.change(screen.getByLabelText('Display name'), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save name' }))
    expect(await screen.findByText('Display name saved.')).toBeInTheDocument()
    expect(onUserChanged).toHaveBeenCalledWith({ displayName: null })

    change('name')
    expect(screen.queryByText('Display name saved.')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Save name' }))
    expect(await screen.findByText('Too long')).toBeInTheDocument()
  })

  function submitEmail() {
    change('email')
    fireEvent.change(screen.getByLabelText('New email'), { target: { value: 'new@example.com' } })
    fireEvent.change(screen.getByLabelText('Your current password'), { target: { value: 'password123' } })
    fireEvent.click(screen.getByRole('button', { name: 'Change email' }))
  }

  it('changes the email, closing the form', async () => {
    mockChangeEmail.mockResolvedValue({ message: 'ok', email: 'new@example.com', emailAvailable: false })
    renderSettings()
    change('email')
    expect(screen.getByLabelText('New email')).toHaveAttribute('type', 'email')
    expect(screen.getByLabelText('New email')).toHaveAttribute('autocomplete', 'email')
    expect(screen.getByLabelText('Your current password')).toHaveAttribute('autocomplete', 'current-password')
    expect(screen.getByText(/We can't check that you own the new address/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))

    submitEmail()

    expect(await screen.findByText('Email changed. Other devices have been signed out.')).toBeInTheDocument()
    expect(mockChangeEmail).toHaveBeenCalledWith('password123', 'new@example.com')
    expect(onUserChanged).toHaveBeenCalledWith({ email: 'new@example.com' })
    expect(screen.queryByLabelText('Your current password')).not.toBeInTheDocument()
  })

  it('shows why the email could not be changed', async () => {
    mockChangeEmail.mockRejectedValue(new Error('An account with this email already exists'))
    renderSettings()
    submitEmail()
    expect(await screen.findByText('An account with this email already exists')).toBeInTheDocument()
    expect(screen.getByLabelText('New email')).toHaveValue('new@example.com')
    expect(onUserChanged).not.toHaveBeenCalled()
  })

  it('cannot be left while a change is being saved', async () => {
    let finish: (value: unknown) => void = () => {}
    mockChangeEmail.mockReturnValue(new Promise((resolve) => { finish = resolve }))
    renderSettings()
    submitEmail()

    expect(screen.getByRole('button', { name: 'Saving...' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Change password' })).toBeDisabled()

    await act(async () => finish({ email: 'new@example.com' }))
    expect(screen.getByRole('button', { name: 'Change password' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Change email' })).toHaveFocus()
  })

  const radio = (name: string) => screen.getByRole('radio', { name })

  it('saves the question mode as soon as it is picked', async () => {
    mockUpdateMode.mockResolvedValue({ questionMode: 'NGN' })
    renderSettings()
    change('question type')
    expect(radio('Multiple choice')).toBeChecked()
    expect(screen.getByText('Saved as soon as you pick one.')).toBeInTheDocument()

    fireEvent.click(radio('NGN case studies'))

    expect(await screen.findByText('Saved')).toBeInTheDocument()
    expect(radio('NGN case studies')).toBeChecked()
    expect(mockUpdateMode).toHaveBeenCalledWith('NGN')
    expect(onUserChanged).toHaveBeenCalledWith({ questionMode: 'NGN' })

    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.getByRole('button', { name: 'Change question type' })).toHaveFocus()
  })

  /** Saves of the question mode that stay running until told otherwise. */
  const heldSaves = () => {
    const held: { finish: (mode: string) => Promise<void>; fail: () => Promise<void> }[] = []
    mockUpdateMode.mockImplementation(() => new Promise((resolve, reject) => {
      held.push({
        finish: (mode) => act(async () => resolve({ questionMode: mode })),
        fail: () => act(async () => reject(new Error('Offline'))),
      })
    }))
    return held
  }

  it('saves the latest pick once the running save ends', async () => {
    const held = heldSaves()
    renderSettings()
    change('question type')
    fireEvent.click(radio('Mixed'))
    fireEvent.click(radio('NGN case studies'))
    expect(radio('NGN case studies')).toBeChecked()
    expect(mockUpdateMode).toHaveBeenCalledTimes(1)

    await held[0].finish('MIXED')
    expect(mockUpdateMode).toHaveBeenLastCalledWith('NGN')
    expect(radio('NGN case studies')).toBeChecked()
    expect(screen.getByRole('status')).toHaveTextContent('Saving...')

    await held[1].finish('NGN')
    expect(screen.getByRole('status')).toHaveTextContent('Saved')
    expect(onUserChanged).toHaveBeenLastCalledWith({ questionMode: 'NGN' })
  })

  it('still saves a newer pick when the running save fails, and tells only the last failure', async () => {
    const held = heldSaves()
    renderSettings()
    change('question type')
    fireEvent.click(radio('Mixed'))
    fireEvent.click(radio('NGN case studies'))

    await held[0].fail()
    expect(mockUpdateMode).toHaveBeenLastCalledWith('NGN')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    await held[1].fail()
    expect(screen.getByRole('alert')).toHaveTextContent('Offline')
    expect(radio('Multiple choice')).toBeChecked()
  })

  it('shows "Saving..." as plain text, not as saved', () => {
    heldSaves()
    renderSettings()
    change('question type')
    fireEvent.click(radio('Mixed'))
    expect(screen.getByRole('status')).not.toHaveClass('set-saved')
    expect(screen.getByRole('status').querySelector('svg')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.getByRole('status')).toHaveTextContent('Saving...')
    expect(screen.getByRole('status')).not.toHaveClass('set-saved')
  })

  it('cannot open account deletion while a row is saving', async () => {
    let finish: (value: unknown) => void = () => {}
    mockChangeEmail.mockReturnValue(new Promise((resolve) => { finish = resolve }))
    renderSettings()
    submitEmail()
    expect(screen.getByRole('button', { name: 'Delete my account' })).toBeDisabled()

    await act(async () => finish({ email: 'new@example.com' }))
    expect(screen.getByRole('button', { name: 'Delete my account' })).toBeEnabled()
  })

  it('leaves focus where it went during a save', async () => {
    let finish: (value: unknown) => void = () => {}
    mockChangeEmail.mockReturnValue(new Promise((resolve) => { finish = resolve }))
    renderSettings()
    submitEmail()
    const elsewhere = document.body.appendChild(document.createElement('button'))
    elsewhere.focus()

    await act(async () => finish({ email: 'new@example.com' }))
    expect(elsewhere).toHaveFocus()
    elsewhere.remove()
  })

  it('keeps unsaved typing when another row is opened, but never a password', async () => {
    renderSettings()
    await studyLoaded()
    const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
    change('name')
    type('Display name', 'Half a name')
    change('email')
    type('New email', 'half@')
    type('Your current password', 'secret')
    change('exam date')
    type('Exam date', '')
    change('password')
    type('Current password', 'secret')

    change('name')
    expect(screen.getByLabelText('Display name')).toHaveValue('Half a name')
    change('email')
    expect(screen.getByLabelText('New email')).toHaveValue('half@')
    expect(screen.getByLabelText('Your current password')).toHaveValue('')
    change('exam date')
    expect(screen.getByLabelText('Exam date')).toHaveValue('')
    change('password')
    expect(screen.getByLabelText('Current password')).toHaveValue('')

    change('name')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    change('name')
    expect(screen.getByLabelText('Display name')).toHaveValue('')
  })

  it('puts the question mode back when it could not be saved', async () => {
    mockUpdateMode.mockRejectedValue(new Error('Could not reach the server.'))
    renderSettings({ questionMode: 'MIXED' })
    change('question type')

    fireEvent.click(radio('NGN case studies'))

    expect(await screen.findByText('Could not reach the server.')).toBeInTheDocument()
    expect(radio('Mixed')).toBeChecked()
    expect(onUserChanged).not.toHaveBeenCalled()
  })

  it('follows a display name that changes later, keeping unsaved typing', () => {
    const update = renderSettings({ displayName: 'Old' })
    change('name')
    const input = screen.getByLabelText('Display name')

    update({ displayName: 'Server' })
    expect(input).toHaveValue('Server')

    fireEvent.change(input, { target: { value: 'Half typed' } })
    update({ displayName: 'Again' })
    expect(input).toHaveValue('Half typed')
  })

  it('follows a question mode that changes later, keeping "Saved" after its own save', async () => {
    mockUpdateMode.mockResolvedValue({ questionMode: 'NGN' })
    const update = renderSettings()
    change('question type')

    update({ questionMode: 'MIXED' })
    expect(radio('Mixed')).toBeChecked()

    fireEvent.click(radio('NGN case studies'))
    expect(await screen.findByText('Saved')).toBeInTheDocument()
    update({ questionMode: 'NGN' })
    expect(radio('NGN case studies')).toBeChecked()
    expect(screen.getByText('Saved')).toBeInTheDocument()

    update({ questionMode: 'MC' })
    expect(radio('Multiple choice')).toBeChecked()
    expect(screen.queryByText('Saved')).not.toBeInTheDocument()
  })

  it('keeps the other sections when the study plan cannot be loaded', async () => {
    mockGetPlan.mockRejectedValue('offline')
    renderSettings()
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load your study preferences.')
    expect(screen.getByRole('button', { name: 'Change question type' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Change password' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Delete my account' })).toBeInTheDocument()
  })

  it('changes the password, closing the form', async () => {
    mockChangePassword.mockResolvedValue({ message: 'ok' })
    renderSettings()
    change('password')
    expect(screen.getByLabelText('Current password')).toHaveAttribute('autocomplete', 'current-password')
    expect(screen.getByLabelText('New password')).toHaveAttribute('autocomplete', 'new-password')

    fillPasswords('old-password', 'new-password', 'new-password')

    expect(await screen.findByText('Password changed. Other devices have been signed out.')).toBeInTheDocument()
    expect(mockChangePassword).toHaveBeenCalledWith('old-password', 'new-password')
    expect(screen.queryByLabelText('Current password')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('New password')).not.toBeInTheDocument()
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
    await studyLoaded()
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
      "Password changed. Other devices have been signed out. Your passkeys still work. Delete any you don't recognise under Passkeys.",
    )
    browser.remove()
  })

  it('has no section where passkeys are unsupported and the account has none', async () => {
    mockGetPlan.mockResolvedValue(plan)
    renderSettings()
    await studyLoaded()
    expect(screen.queryByRole('heading', { name: 'Passkeys' })).not.toBeInTheDocument()
  })
})

describe('help and feedback', () => {
  it('links to the GitHub issue forms in a new tab, and says posts are public', async () => {
    mockGetPlan.mockResolvedValue(plan)
    renderSettings()
    await studyLoaded()
    const section = screen.getByRole('region', { name: 'Help and feedback' })
    const forms = [
      ['Report a problem (opens in a new tab)', 'bug_report.yml'],
      ['Suggest a feature (opens in a new tab)', 'feature_request.yml'],
    ]
    for (const [name, template] of forms) {
      const link = within(section).getByRole('link', { name })
      expect(link).toHaveAttribute('href', `https://github.com/dimitriderose/nclex/issues/new?template=${template}`)
      expect(link).toHaveAttribute('target', '_blank')
      expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    }
    expect(section).toHaveTextContent('What you post is public, so leave out personal details.')
  })
})

describe('downloading your data', () => {
  const fetchMock = vi.fn()
  let saved: { download: string; href: string }[]

  beforeEach(() => {
    mockGetPlan.mockResolvedValue(plan)
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
    saved = []
    URL.createObjectURL = vi.fn(() => 'blob:data')
    URL.revokeObjectURL = vi.fn()
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      saved.push({ download: this.download, href: this.href })
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  const button = () => screen.getByRole('button', { name: /Download my data|Preparing/ })
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

  it('sits in the Account section, above account deletion', async () => {
    renderSettings()
    await studyLoaded()
    const account = screen.getByRole('region', { name: 'Account' })
    expect(account).toContainElement(button())
    const remove = screen.getByRole('button', { name: 'Delete my account' })
    expect(button().compareDocumentPosition(remove) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('saves the file, and is busy until it has it', async () => {
    let answer!: (response: Response) => void
    fetchMock.mockReturnValue(new Promise<Response>((resolve) => { answer = resolve }))
    renderSettings()
    await studyLoaded()

    fireEvent.click(button())
    expect(button()).toBeDisabled()
    expect(button()).toHaveTextContent('Preparing...')

    await act(async () => answer(json(200, { account: {} })))

    expect(fetchMock).toHaveBeenCalledWith('/api/account/export', { credentials: 'include' })
    expect(saved).toEqual([{ download: 'nclex-trainer-data.json', href: 'blob:data' }])
    expect(button()).toBeEnabled()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it.each([
    ['offline', () => Promise.resolve(json(503, { error: 'offline', message: 'You are offline' })), 'You are offline'],
    ['refused', () => Promise.resolve(json(429, { message: 'Please try again later.' })), 'Please try again later.'],
    ['without a connection', () => Promise.reject(new TypeError('Failed to fetch')),
      'Could not download your data. Please try again.'],
    ['behind a Wi-Fi sign-in page', () => Promise.resolve(new Response('<html></html>', {
      headers: { 'Content-Type': 'text/html' },
    })), 'Could not download your data. Please try again.'],
  ])('says why when %s, and saves nothing', async (_, respond, message) => {
    fetchMock.mockImplementation(respond)
    renderSettings()
    await studyLoaded()

    await act(async () => { fireEvent.click(button()) })

    expect(await screen.findByRole('alert')).toHaveTextContent(message)
    expect(saved).toEqual([])
    expect(button()).toBeEnabled()
  })
})

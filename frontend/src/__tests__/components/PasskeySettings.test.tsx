import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { attestationFrom, browserError, creationOptions, fakeExtension, fakePasskeySupport } from '../../test/mocks/passkeys'

const api = vi.hoisted(() => ({
  listPasskeys: vi.fn(),
  passkeyRegistrationOptions: vi.fn(),
  registerPasskey: vi.fn(),
  renamePasskey: vi.fn(),
  removePasskey: vi.fn(),
}))
vi.mock('../../services/api', () => ({ api }))

import { PasskeySettings } from '../../components/PasskeySettings'
import { deviceLabel } from '../../services/passkeys'
import { useSettingsRows } from '../../components/SettingsRow'

function Passkeys() {
  return <PasskeySettings email="a@b.com" rows={useSettingsRows()} />
}

const DATE = { month: 'short', day: 'numeric', year: 'numeric' } as const
const day = (value: string) => new Date(value).toLocaleDateString(undefined, DATE)
const openCreate = () => click('Create a passkey')

const phone = { id: 'p1', label: 'iPhone', createdAt: '2026-03-01T12:00:00Z', lastUsedAt: null }
const laptop = { id: 'p2', label: 'Mac', createdAt: '2026-03-02T12:00:00Z', lastUsedAt: '2026-04-05T12:00:00Z' }
let browser: ReturnType<typeof fakePasskeySupport>

beforeEach(() => {
  vi.resetAllMocks()
  localStorage.clear()
  browser = fakePasskeySupport()
  api.listPasskeys.mockResolvedValue([phone, laptop])
  api.passkeyRegistrationOptions.mockResolvedValue({ ceremonyId: 'c1', publicKey: creationOptions })
})

afterEach(() => browser.remove())

async function renderSettings() {
  render(<Passkeys />)
  await waitFor(() => expect(screen.queryByText('Loading your passkeys...')).not.toBeInTheDocument())
}

const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const PASSWORD = /Password, to confirm/

describe('PasskeySettings', () => {
  it('keeps a typed passkey name when another row is opened, until Cancel', async () => {
    await renderSettings()
    click('Rename iPhone')
    type('Passkey name', 'Old phone')
    openCreate()
    type(PASSWORD, 'secret')

    click('Rename iPhone')
    expect(screen.getByLabelText('Passkey name')).toHaveValue('Old phone')
    openCreate()
    expect(screen.getByLabelText(PASSWORD)).toHaveValue('')

    click('Rename iPhone')
    click('Cancel')
    click('Rename iPhone')
    expect(screen.getByLabelText('Passkey name')).toHaveValue('iPhone')
  })

  it('lists each passkey with its dates', async () => {
    await renderSettings()

    const [first, second] = screen.getAllByRole('listitem')
    expect(first).toHaveTextContent('iPhone')
    expect(first).toHaveTextContent(`Added ${day(phone.createdAt)}`)
    expect(first).toHaveTextContent('Never used')
    expect(second).toHaveTextContent(`Last used ${day(laptop.lastUsedAt)}`)
  })

  it('says when there are none, or they cannot be loaded', async () => {
    api.listPasskeys.mockResolvedValue([])
    await renderSettings()
    expect(screen.getByText('You have no passkeys yet.')).toBeInTheDocument()

    api.listPasskeys.mockRejectedValue(new Error('Server down'))
    render(<Passkeys />)
    expect(await screen.findByText('Server down')).toBeInTheDocument()
  })

  it('still lets one be deleted in a browser without passkeys', async () => {
    browser.remove()
    await renderSettings()

    expect(await screen.findByRole('button', { name: 'Delete iPhone' })).toBeInTheDocument()
    expect(screen.queryByLabelText(PASSWORD)).not.toBeInTheDocument()
  })

  it('creates one with only the password, naming it after the device', async () => {
    api.listPasskeys.mockResolvedValue([])
    api.registerPasskey.mockResolvedValue({ ...phone, label: deviceLabel() })
    await renderSettings()
    expect(screen.getByText('Sign in with your face, fingerprint or device PIN instead of your password.')).toBeInTheDocument()
    openCreate()
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Where to save it' })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'This device or your password manager' })).toBeChecked()
    expect(screen.getByRole('radio', { name: 'This device or your password manager' })).toHaveFocus()
    expect(screen.queryByText(/QR code/)).not.toBeInTheDocument()

    type(PASSWORD, 'password123')
    click('Continue')

    expect(await screen.findByText(`Passkey created: "${deviceLabel()}".`)).toBeInTheDocument()
    expect(api.passkeyRegistrationOptions).toHaveBeenCalledWith('password123', deviceLabel())
    expect(api.registerPasskey).toHaveBeenCalledWith('c1', expect.objectContaining({ id: '-_8' }), deviceLabel())
    // Settings leaves the choice of where to keep it to the student.
    expect(browser.create.mock.calls[0][0].publicKey.authenticatorSelection).toBeUndefined()
    // The form, with the password in it, is gone, and the focus is back where it opened.
    expect(screen.queryByLabelText(PASSWORD)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Create a passkey' })).toHaveFocus()
  })

  it("opens the browser's prompt when a password manager's is cancelled", async () => {
    const extension = fakeExtension(browser)
    extension.create.mockRejectedValue(new Error('The operation either timed out or was not allowed.'))
    const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(true)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    api.registerPasskey.mockResolvedValue(phone)
    await renderSettings()

    openCreate()
    type(PASSWORD, 'password123')
    click('Continue')

    expect(await screen.findByText(/^Passkey created: /)).toBeInTheDocument()
    expect(extension.create).toHaveBeenCalledTimes(1)
    expect(browser.create).toHaveBeenCalledTimes(1)
    focus.mockRestore()
    warn.mockRestore()
  })

  it('numbers the name if the account already has it', async () => {
    api.listPasskeys.mockResolvedValue([{ ...phone, label: deviceLabel().toUpperCase() }])
    api.registerPasskey.mockResolvedValue(laptop)
    await renderSettings()
    openCreate()
    type(PASSWORD, 'password123')
    click('Continue')

    await screen.findByText(/^Passkey created: /)
    expect(api.registerPasskey).toHaveBeenCalledWith('c1', expect.anything(), `${deviceLabel()} 2`)
  })

  it('asks for the names again if the list did not load', async () => {
    api.listPasskeys.mockRejectedValueOnce(new Error('Server down'))
    api.listPasskeys.mockResolvedValue([{ ...phone, label: deviceLabel() }])
    api.registerPasskey.mockResolvedValue(laptop)
    await renderSettings()
    openCreate()
    type(PASSWORD, 'password123')
    click('Continue')

    await screen.findByText(/^Passkey created: /)
    expect(api.registerPasskey).toHaveBeenCalledWith('c1', expect.anything(), `${deviceLabel()} 2`)
  })

  it('keeps the form and the password after a cancelled prompt, and reports other failures', async () => {
    await renderSettings()
    openCreate()
    type(PASSWORD, 'password123')

    browser.create.mockRejectedValueOnce(browserError('InvalidStateError'))
    click('Continue')
    expect(await screen.findByRole('alert')).toHaveTextContent('That device or password manager already has a passkey for your account.')

    browser.create.mockRejectedValueOnce(browserError('NotAllowedError'))
    click('Continue')
    expect(await screen.findByRole('status')).toHaveTextContent(
      'No passkey was created. Try again, or create one later in Settings.',
    )
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByLabelText(PASSWORD)).toHaveValue('password123')
    expect(api.registerPasskey).not.toHaveBeenCalled()
  })

  const HELP = "Your browser shows a QR code. Scan it with the phone or tablet's camera. Both need Bluetooth on."

  it('saves one to a phone, and says what it is called', async () => {
    browser.create.mockResolvedValue(attestationFrom({ attachment: 'cross-platform', transports: ['hybrid'] }))
    api.registerPasskey.mockImplementation(async (_, __, label) => ({ ...phone, id: 'p3', label }))
    await renderSettings()
    openCreate()

    const choice = screen.getByRole('radio', { name: 'A phone or tablet' })
    fireEvent.click(choice)
    expect(screen.getByText(HELP)).toBeInTheDocument()
    expect(choice).toHaveAccessibleDescription(HELP)
    fireEvent.click(screen.getByRole('radio', { name: 'This device or your password manager' }))
    expect(screen.queryByText(HELP)).not.toBeInTheDocument()
    fireEvent.click(choice)

    type(PASSWORD, 'password123')
    click('Continue')

    expect(await screen.findByText('Passkey created: "Phone".')).toBeInTheDocument()
    expect(browser.create.mock.calls[0][0].publicKey.authenticatorSelection).toEqual({ authenticatorAttachment: 'cross-platform' })
    expect(screen.getAllByRole('listitem')).toHaveLength(3)
  })

  it('keeps the form open when the QR code is cancelled or the phone has one already', async () => {
    await renderSettings()
    openCreate()
    fireEvent.click(screen.getByRole('radio', { name: 'A phone or tablet' }))
    type(PASSWORD, 'password123')

    browser.create.mockRejectedValueOnce(browserError('InvalidStateError'))
    click('Continue')
    expect(await screen.findByRole('alert')).toHaveTextContent('That device or password manager already has a passkey for your account.')

    browser.create.mockRejectedValueOnce(browserError('NotAllowedError'))
    click('Continue')
    expect(await screen.findByRole('status')).toHaveTextContent('No passkey was created.')
    expect(screen.getByRole('radio', { name: 'A phone or tablet' })).toBeChecked()
    expect(screen.getByLabelText(PASSWORD)).toHaveValue('password123')
  })

  it.each([
    ['iPhone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)'],
    ['Android tablet', 'Mozilla/5.0 (Linux; Android 14)'],
  ])('calls the second choice another device on an %s', async (_, userAgent) => {
    const agent = vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent)
    await renderSettings()
    openCreate()

    expect(screen.getByRole('radio', { name: 'Another phone or tablet' })).toBeInTheDocument()
    agent.mockRestore()
  })

  it('renames a passkey', async () => {
    api.renamePasskey.mockResolvedValue({ ...phone, label: 'Old phone' })
    await renderSettings()

    click('Rename iPhone')
    click('Cancel')
    click('Rename iPhone')
    type('Passkey name', '  ')
    click('Save')
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a name for this passkey.')
    type('Passkey name', 'Old phone')
    click('Save')

    expect(await screen.findByText('Old phone')).toBeInTheDocument()
    expect(api.renamePasskey).toHaveBeenCalledWith('p1', 'Old phone')
    expect(screen.getByText('Mac')).toBeInTheDocument()
  })

  it('has one form open at a time, and a cancelled one forgets what was typed', async () => {
    await renderSettings()
    openCreate()
    type(PASSWORD, 'password123')

    click('Rename iPhone')
    expect(screen.queryByLabelText(PASSWORD)).not.toBeInTheDocument()

    openCreate()
    expect(screen.queryByLabelText('Passkey name')).not.toBeInTheDocument()
    expect(screen.getByLabelText(PASSWORD)).toHaveValue('')

    click('Cancel')
    expect(screen.getByRole('button', { name: 'Create a passkey' })).toHaveFocus()
  })

  it('keeps the name field open when renaming fails', async () => {
    api.renamePasskey.mockRejectedValue(new Error('Passkey not found'))
    await renderSettings()

    click('Rename iPhone')
    click('Save')

    expect(await screen.findByRole('alert')).toHaveTextContent('Passkey not found')
    expect(screen.getByLabelText('Passkey name')).toBeInTheDocument()
  })

  it('deletes only after confirmation, saying what that does not do', async () => {
    api.removePasskey.mockResolvedValue(undefined)
    await renderSettings()

    click('Delete iPhone')
    const dialog = screen.getByRole('dialog', { name: 'Delete the passkey "iPhone"?' })
    expect(dialog).toHaveTextContent("You won't be able to sign in with it any more. Your password still works.")
    expect(dialog).toHaveTextContent('change your password too. That signs out all your other devices.')
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus()

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Delete iPhone' })).toHaveFocus()
    expect(api.removePasskey).not.toHaveBeenCalled()

    click('Delete iPhone')
    click('Delete passkey')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(api.removePasskey).toHaveBeenCalledWith('p1')
    expect(screen.queryByText('iPhone')).not.toBeInTheDocument()
  })

  it('tells the device, and can offer one again once the last is gone', async () => {
    const signal = (browser.publicKeyCredential.signalUnknownCredential = vi.fn().mockReturnValue(new Promise(() => {})))
    api.listPasskeys.mockResolvedValue([{ ...phone, credentialId: 'abc' }, { ...laptop, credentialId: 'def' }])
    api.removePasskey.mockResolvedValue(undefined)
    localStorage.setItem('passkeys:used_here', '1')
    await renderSettings()

    click('Delete iPhone')
    click('Delete passkey')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(signal).toHaveBeenLastCalledWith({ rpId: window.location.hostname, credentialId: 'abc' })
    expect(localStorage.getItem('passkeys:used_here')).toBe('1')

    click('Delete Mac')
    click('Delete passkey')
    await screen.findByText('You have no passkeys yet.')
    expect(signal).toHaveBeenLastCalledWith({ rpId: window.location.hostname, credentialId: 'def' })
    expect(localStorage.getItem('passkeys:used_here')).toBeNull()
  })

  it('keeps the dialog open when deleting fails, and tells the device nothing', async () => {
    const signal = (browser.publicKeyCredential.signalUnknownCredential = vi.fn())
    api.listPasskeys.mockResolvedValue([{ ...laptop, credentialId: 'def' }])
    api.removePasskey.mockRejectedValue(new Error('Server down'))
    await renderSettings()

    click('Delete Mac')
    click('Delete passkey')

    expect(await screen.findByRole('alert')).toHaveTextContent('Server down')
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(signal).not.toHaveBeenCalled()
  })
})

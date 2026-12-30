import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { browserError, creationOptions, fakePasskeySupport } from '../../test/mocks/passkeys'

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
const openAdd = () => click('Add passkey on this device')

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
    openAdd()
    type('Name for this device', 'Study laptop')
    type(PASSWORD, 'secret')

    click('Rename iPhone')
    expect(screen.getByLabelText('Passkey name')).toHaveValue('Old phone')
    openAdd()
    expect(screen.getByLabelText('Name for this device')).toHaveValue('Study laptop')
    expect(screen.getByLabelText(PASSWORD)).toHaveValue('')

    click('Cancel')
    openAdd()
    expect(screen.getByLabelText('Name for this device')).toHaveValue(deviceLabel())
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

  it('still lets one be removed in a browser without passkeys', async () => {
    browser.remove()
    await renderSettings()

    expect(await screen.findByRole('button', { name: 'Remove iPhone' })).toBeInTheDocument()
    expect(screen.queryByLabelText(PASSWORD)).not.toBeInTheDocument()
  })

  it('adds one, named after the device unless changed', async () => {
    api.listPasskeys.mockResolvedValue([])
    api.registerPasskey.mockResolvedValue({ ...phone, label: 'Study laptop' })
    await renderSettings()
    openAdd()
    expect(screen.getByLabelText('Name for this device')).toHaveValue(deviceLabel())

    type('Name for this device', 'Study laptop')
    type(PASSWORD, 'password123')
    click('Add passkey')

    expect(await screen.findByText('Passkey added.')).toBeInTheDocument()
    expect(api.passkeyRegistrationOptions).toHaveBeenCalledWith('password123', 'Study laptop')
    expect(api.registerPasskey).toHaveBeenCalledWith('c1', expect.objectContaining({ id: '-_8' }), 'Study laptop')
    expect(screen.getByRole('listitem')).toHaveTextContent('Study laptop')
    // The form, with the password in it, is gone, and the focus is back where it opened.
    expect(screen.queryByLabelText(PASSWORD)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add passkey on this device' })).toHaveFocus()
  })

  it('refuses a blank name before the device makes a passkey', async () => {
    await renderSettings()
    openAdd()
    type('Name for this device', '   ')
    type(PASSWORD, 'password123')
    click('Add passkey')

    expect(screen.getByRole('alert')).toHaveTextContent('Enter a name for this passkey.')
    expect(api.passkeyRegistrationOptions).not.toHaveBeenCalled()
  })

  it('reports a failure to add, but not a cancellation', async () => {
    await renderSettings()
    openAdd()
    type(PASSWORD, 'password123')

    browser.create.mockRejectedValueOnce(browserError('InvalidStateError'))
    click('Add passkey')
    expect(await screen.findByRole('alert')).toHaveTextContent('This device already has a passkey for your account.')

    browser.create.mockRejectedValueOnce(browserError('NotAllowedError'))
    click('Add passkey')
    await waitFor(() => expect(browser.create).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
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
    openAdd()
    type(PASSWORD, 'password123')

    click('Rename iPhone')
    expect(screen.queryByLabelText(PASSWORD)).not.toBeInTheDocument()

    openAdd()
    expect(screen.queryByLabelText('Passkey name')).not.toBeInTheDocument()
    expect(screen.getByLabelText(PASSWORD)).toHaveValue('')

    click('Cancel')
    expect(screen.getByRole('button', { name: 'Add passkey on this device' })).toHaveFocus()
  })

  it('keeps the name field open when renaming fails', async () => {
    api.renamePasskey.mockRejectedValue(new Error('Passkey not found'))
    await renderSettings()

    click('Rename iPhone')
    click('Save')

    expect(await screen.findByRole('alert')).toHaveTextContent('Passkey not found')
    expect(screen.getByLabelText('Passkey name')).toBeInTheDocument()
  })

  it('removes only after confirmation, saying what that does not do', async () => {
    api.removePasskey.mockResolvedValue(undefined)
    await renderSettings()

    click('Remove iPhone')
    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveTextContent("doesn't sign that device out")
    expect(dialog).toHaveTextContent('signs out all your other devices')
    expect(dialog).toHaveTextContent("device's password manager")
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus()

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Remove iPhone' })).toHaveFocus()
    expect(api.removePasskey).not.toHaveBeenCalled()

    click('Remove iPhone')
    click('Remove passkey')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(api.removePasskey).toHaveBeenCalledWith('p1')
    expect(screen.queryByText('iPhone')).not.toBeInTheDocument()
  })

  it('keeps the dialog open when removal fails', async () => {
    api.removePasskey.mockRejectedValue(new Error('Server down'))
    await renderSettings()

    click('Remove Mac')
    click('Remove passkey')

    expect(await screen.findByRole('alert')).toHaveTextContent('Server down')
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })
})

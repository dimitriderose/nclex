import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, within, act } from '@testing-library/react'

const adminApi = vi.hoisted(() => ({
  listUsers: vi.fn(),
  getReports: vi.fn(),
  listPasskeys: vi.fn(),
  revokePasskeys: vi.fn(),
  getTwoFactorRequirement: () => new Promise(() => {}),
  getSignUps: vi.fn(),
}))
vi.mock('../../services/admin-api', () => ({ adminApi }))

import { MemoryRouter } from 'react-router-dom'
import { AdminDashboard } from '../../pages/AdminDashboard'

const user = {
  id: 'u1', email: 'a@b.com', role: 'USER', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
  deletionRequestedAt: null, deactivated: false, lastActiveAt: null, questionsAnswered: 0, readinessScore: null,
}
const phone = { id: 'p1', label: 'iPhone', createdAt: '2026-03-01T12:00:00Z', lastUsedAt: null }
const laptop = { id: 'p2', label: 'Mac', createdAt: '2026-03-02T12:00:00Z', lastUsedAt: '2026-04-05T12:00:00Z' }

beforeEach(() => {
  vi.resetAllMocks()
  adminApi.listUsers.mockResolvedValue({ users: [user], totalPages: 1 })
  adminApi.getReports.mockResolvedValue({ totalElements: 0 })
  adminApi.listPasskeys.mockResolvedValue([phone, laptop])
  adminApi.getSignUps.mockResolvedValue({ approvalRequired: false, waiting: [] })
})

async function openPasskeys() {
  render(<MemoryRouter><AdminDashboard /></MemoryRouter>)
  fireEvent.click(await screen.findByRole('button', { name: 'a@b.com' }))
  fireEvent.click(screen.getByRole('button', { name: 'Passkeys' }))
}

describe('AdminDashboard passkeys', () => {
  it('lists them and deletes all after confirmation', async () => {
    adminApi.revokePasskeys.mockResolvedValue({ credentialCount: 2 })
    await openPasskeys()

    expect(await screen.findByText('iPhone')).toBeInTheDocument()
    expect(screen.getAllByRole('listitem')[0]).toHaveTextContent('never used')
    expect(screen.getAllByRole('listitem')[1]).toHaveTextContent('last used')

    fireEvent.click(screen.getByRole('button', { name: 'Delete all' }))
    expect(screen.getByRole('dialog')).toHaveTextContent('signs them out on every device')
    // Escape in the dialog leaves the panel open.
    fireEvent.keyDown(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }), { key: 'Escape' })
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }))
    expect(adminApi.revokePasskeys).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Delete all' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete all' }))
    expect(await screen.findByText('No passkeys.')).toBeInTheDocument()
    expect(adminApi.revokePasskeys).toHaveBeenCalledWith('u1')

    fireEvent.click(screen.getByRole('button', { name: 'Passkeys' }))
    expect(screen.queryByText('No passkeys.')).not.toBeInTheDocument()
  })

  it('reports failures', async () => {
    adminApi.revokePasskeys.mockRejectedValue(new Error('Delete failed'))
    await openPasskeys()

    fireEvent.click(await screen.findByRole('button', { name: 'Delete all' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete all' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('for a@b.com. Delete failed')

    adminApi.listPasskeys.mockRejectedValue(new Error('User not found'))
    fireEvent.click(screen.getByRole('button', { name: 'Passkeys' }))
    fireEvent.click(screen.getByRole('button', { name: 'Passkeys' }))
    expect(await screen.findByText('User not found')).toBeInTheDocument()
  })

  it('reports a failed deletion by name after the panel has closed', async () => {
    let fail: (reason: Error) => void = () => {}
    adminApi.revokePasskeys.mockReturnValue(new Promise((_, reject) => { fail = reject }))
    await openPasskeys()
    fireEvent.click(await screen.findByRole('button', { name: 'Delete all' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete all' }))
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))

    await act(async () => fail(new Error('Server down')))
    expect(screen.getByRole('alert')).toHaveTextContent('Could not delete the passkeys for a@b.com. Server down')
  })
})

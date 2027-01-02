import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

const adminApi = vi.hoisted(() => ({
  listUsers: vi.fn(),
  getReports: vi.fn(),
  getTwoFactorRequirement: () => new Promise(() => {}),
  getSignUps: vi.fn(),
  getSignUpLink: vi.fn(),
  replaceSignUpLink: vi.fn(),
  approveUser: vi.fn(),
  declineUser: vi.fn(),
}))
vi.mock('../../services/admin-api', () => ({ adminApi }))
vi.mock('../../services/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))

import { AdminDashboard } from '../../pages/AdminDashboard'
import { NavBar } from '../../components/NavBar'
import type { AuthUser } from '../../types'

const account = (id: string) => ({ id, email: `${id}@test.com`, createdAt: '2026-05-01T12:00:00Z' })
const row = (id: string, over: Record<string, unknown> = {}) => ({
  ...account(id), role: 'USER', updatedAt: '2026-05-01T12:00:00Z', deletionRequestedAt: null, deactivated: false,
  lastActiveAt: null, questionsAnswered: 0, readinessScore: null, ...over,
})
const signUps = (approvalRequired: boolean, ...ids: string[]) => ({ approvalRequired, waiting: ids.map(account) })
const admin = { userId: 'a1', email: 'boss@test.com', role: 'ADMIN' } as AuthUser

const button = (name: string) => screen.getByRole('button', { name })
const click = async (name: string) => { await act(async () => { fireEvent.click(button(name)) }) }
const confirm = async (name: string) => {
  await act(async () => { fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name })) })
}
const show = async () => {
  await act(async () => { render(<MemoryRouter><AdminDashboard userId="a1" /></MemoryRouter>) })
}
const bar = async () => {
  await act(async () => {
    render(<MemoryRouter><NavBar user={admin} current="/" held={null} onAsk={() => {}} onLogout={() => {}} /></MemoryRouter>)
  })
}
const writeText = vi.fn()

beforeEach(() => {
  vi.resetAllMocks()
  adminApi.listUsers.mockResolvedValue({ users: [], totalPages: 0 })
  adminApi.getReports.mockResolvedValue({ totalElements: 0 })
  adminApi.getSignUps.mockResolvedValue(signUps(true, 'ann', 'bob'))
  adminApi.getSignUpLink.mockResolvedValue({ link: 'https://app.test/login#signup=one' })
  adminApi.approveUser.mockResolvedValue({})
  adminApi.declineUser.mockResolvedValue({})
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
})

describe('waiting accounts', () => {
  it('approves one and shows what is left', async () => {
    await show()
    const card = screen.getByRole('region', { name: 'Waiting for approval (2)' })
    expect(within(card).getAllByRole('listitem')).toHaveLength(2)
    adminApi.getSignUps.mockResolvedValue(signUps(true, 'bob'))
    const loads = adminApi.listUsers.mock.calls.length

    await click('Approve ann@test.com')

    expect(adminApi.approveUser).toHaveBeenCalledWith('ann')
    expect(screen.getByText('Approved ann@test.com.')).toBeInTheDocument()
    const heading = screen.getByRole('heading', { name: 'Waiting for approval (1)' })
    expect(heading).toHaveFocus()
    expect(adminApi.listUsers.mock.calls.length).toBeGreaterThan(loads)
  })

  it('declines only after a confirm', async () => {
    await show()
    await click('Decline ann@test.com')
    expect(screen.getByRole('dialog')).toHaveTextContent('Delete the account for ann@test.com?')
    await confirm('Cancel')
    expect(adminApi.declineUser).not.toHaveBeenCalled()

    await click('Decline ann@test.com')
    adminApi.getSignUps.mockResolvedValue(signUps(true))
    await confirm('Decline')

    expect(adminApi.declineUser).toHaveBeenCalledWith('ann')
    expect(screen.getByText('No accounts are waiting.')).toBeInTheDocument()
  })

  it.each([new Error('This account is already approved'), 'x'])('says why an approval failed (%s)', async (failure) => {
    adminApi.approveUser.mockRejectedValue(failure)
    await show()
    await click('Approve ann@test.com')
    expect(screen.getByRole('alert')).toHaveTextContent(
      failure instanceof Error ? failure.message : 'Action failed')
  })

  it('says when a decline comes too late', async () => {
    adminApi.declineUser.mockRejectedValue(new Error('This account has already been approved'))
    await show()
    adminApi.getSignUps.mockResolvedValue(signUps(true, 'bob'))
    await click('Decline ann@test.com')
    await confirm('Decline')
    expect(screen.getByRole('alert')).toHaveTextContent('This account has already been approved')
    expect(screen.queryByRole('button', { name: 'Decline ann@test.com' })).not.toBeInTheDocument()
  })

  it.each(['answer', 'failure'])('ignores an older %s that arrives after a newer one', async (late) => {
    await show()
    let answer = (_: unknown) => {}
    let fail = (_: Error) => {}
    adminApi.getSignUps.mockReturnValueOnce(new Promise((resolve, reject) => { answer = resolve; fail = reject }))
    await click('Approve ann@test.com')
    adminApi.getSignUps.mockResolvedValue(signUps(true))
    await click('Approve bob@test.com')
    expect(screen.getByText('No accounts are waiting.')).toBeInTheDocument()

    await act(async () => {
      if (late === 'answer') answer(signUps(true, 'bob'))
      else fail(new Error('down'))
    })

    expect(screen.getByText('No accounts are waiting.')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('stays listed with approval off, without the link card', async () => {
    adminApi.getSignUps.mockResolvedValue(signUps(false, 'ann'))
    await show()
    expect(button('Approve ann@test.com')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Sign-up link' })).not.toBeInTheDocument()
    expect(adminApi.getSignUpLink).not.toHaveBeenCalled()
  })

  it('shows neither card with approval off and nobody waiting', async () => {
    adminApi.getSignUps.mockResolvedValue(signUps(false))
    await show()
    expect(screen.queryByRole('heading', { name: /Waiting for approval|Sign-up link/ })).not.toBeInTheDocument()
  })

  it('is marked in the user list', async () => {
    adminApi.listUsers.mockResolvedValue({ users: [row('ann', { waitingForApproval: true })], totalPages: 1 })
    await show()
    const cells = within(screen.getByRole('table'))
    expect(cells.getByText('Waiting for approval')).toBeInTheDocument()
    expect(cells.queryByText('Active')).not.toBeInTheDocument()
  })

  it('offers to try again when the sign-ups cannot be loaded', async () => {
    adminApi.getSignUps.mockRejectedValueOnce(new Error('down'))
    await show()
    expect(screen.getByRole('alert')).toHaveTextContent("Couldn't load sign-ups.")
    await click('Try again')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(button('Approve ann@test.com')).toBeInTheDocument()
  })
})

describe('the sign-up link', () => {
  const field = () => screen.getByRole('textbox', { name: 'Sign-up link' })

  it('is copied', async () => {
    await show()
    expect(field()).toHaveValue('https://app.test/login#signup=one')
    fireEvent.focus(field())
    await click('Copy link')
    expect(writeText).toHaveBeenCalledWith('https://app.test/login#signup=one')
    expect(screen.getByText('Link copied.')).toBeInTheDocument()
  })

  it('is selected where it cannot be copied', async () => {
    writeText.mockRejectedValue(new Error('no clipboard'))
    await show()
    await click('Copy link')
    expect(field()).toHaveFocus()
    expect(screen.getByText('Select the link and copy it.')).toBeInTheDocument()
  })

  it('is replaced only after a confirm', async () => {
    adminApi.replaceSignUpLink.mockResolvedValue({ link: 'https://app.test/login#signup=two' })
    await show()
    await click('Make a new link')
    expect(screen.getByRole('dialog')).toHaveTextContent('The old link stops working')
    await confirm('Cancel')
    expect(adminApi.replaceSignUpLink).not.toHaveBeenCalled()

    await click('Make a new link')
    await confirm('Make a new link')
    expect(field()).toHaveValue('https://app.test/login#signup=two')
  })

  it('shows what the server has after a new link fails', async () => {
    adminApi.replaceSignUpLink.mockRejectedValue(new Error('Request failed'))
    await show()
    // The server replaced it, and only the answer was lost.
    adminApi.getSignUpLink.mockResolvedValue({ link: 'https://app.test/login#signup=two' })
    await click('Make a new link')
    await confirm('Make a new link')
    expect(field()).toHaveValue('https://app.test/login#signup=two')
    expect(screen.getByRole('alert')).toHaveTextContent('Request failed')
  })

  it('leaves no old link to copy when the current one cannot be loaded either', async () => {
    adminApi.replaceSignUpLink.mockRejectedValue(new Error('Request failed'))
    await show()
    adminApi.getSignUpLink.mockRejectedValue(new Error('down'))
    await click('Make a new link')
    await confirm('Make a new link')
    expect(field()).toHaveValue('')
    expect(button('Copy link')).toBeDisabled()
    expect(button('Try again')).toBeInTheDocument()
  })

  it('says when it could not be replaced or loaded', async () => {
    adminApi.getSignUpLink.mockRejectedValueOnce(new Error('down'))
    adminApi.replaceSignUpLink.mockRejectedValue(new Error('Nope'))
    await show()
    expect(screen.getByRole('alert')).toHaveTextContent("Couldn't load the link.")
    expect(button('Copy link')).toBeDisabled()

    await click('Try again')
    await click('Make a new link')
    await confirm('Make a new link')
    expect(screen.getByRole('alert')).toHaveTextContent('Nope')
    expect(field()).toHaveValue('https://app.test/login#signup=one')
  })
})

describe('the waiting count in the navbar', () => {
  const account = () => screen.getByRole('button', { name: /^Account:/ })

  it('is on the account button and the Admin entry, and follows the Admin page', async () => {
    await bar()
    expect(account()).toHaveAccessibleName('Account: boss@test.com, 2 waiting for approval')
    fireEvent.click(account())
    expect(screen.getByRole('link', { name: 'Admin, 2 waiting for approval' })).toHaveTextContent('2')

    adminApi.getSignUps.mockResolvedValue(signUps(true))
    await show()
    await waitFor(() => expect(account()).toHaveAccessibleName('Account: boss@test.com'))
    expect(screen.getByRole('link', { name: 'Admin' })).toBeInTheDocument()
  })

  it('is left out when it cannot be asked', async () => {
    adminApi.getSignUps.mockRejectedValue(new Error('offline'))
    await bar()
    expect(account()).toHaveAccessibleName('Account: boss@test.com')
  })
})

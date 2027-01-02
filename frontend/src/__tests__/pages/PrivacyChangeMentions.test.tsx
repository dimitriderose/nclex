/** An announced privacy change in Settings and on the policy page. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { PrivacyChange } from '../../data/privacy-change'
import { PrivacyPage } from '../../pages/PrivacyPage'
import { SettingsPage } from '../../pages/SettingsPage'
import { loadSavedLogin, saveLogin } from '../../services/saved-login'

const CHANGE: PrivacyChange = {
  announcedOn: '2026-12-31',
  effectiveOn: '2027-02-01',
  before: "We'll use ExampleMail to send account emails.",
  after: 'We use ExampleMail to send account emails.',
}
const mocks = vi.hoisted(() => ({ change: null as unknown }))

vi.mock('../../data/privacy-change', () => ({
  get PRIVACY_CHANGE() { return mocks.change },
}))
vi.mock('../../services/api', () => ({
  api: { getStudyPlan: () => new Promise(() => {}), listPasskeys: () => Promise.resolve([]), getTwoFactor: () => new Promise(() => {}) },
}))

const on = (day: string) => vi.setSystemTime(new Date(`${day}T12:00:00`))
const user = { authenticated: true as const, userId: 'u1', email: 'sam@example.com', role: 'USER' }

const settingsRow = () => {
  const { unmount } = render(
    <MemoryRouter><SettingsPage user={user} onUserChanged={vi.fn()} onAccountDeleted={vi.fn()} /></MemoryRouter>,
  )
  const text = screen.getByRole('link', { name: 'Privacy policy' }).parentElement!.querySelector('strong')!.textContent
  unmount()
  return text
}

const policyBox = () => {
  const { container, unmount } = render(<MemoryRouter><PrivacyPage /></MemoryRouter>)
  const box = container.querySelector('.privacy-change')
  const found = box && [box.querySelector('h2')!.textContent, box.querySelector('p')!.textContent]
  unmount()
  return found
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  localStorage.clear()
  mocks.change = CHANGE
})
afterEach(() => vi.useRealTimers())

const AFTERWARDS = ' You can download your data or delete your account in Settings.'

describe('an announced privacy change', () => {
  it.each([
    ['2027-01-31', 'Changes on February 1, 2027', 'What changes on February 1, 2027', CHANGE.before],
    ['2027-02-01', 'Changed on February 1, 2027', 'What changed on February 1, 2027', CHANGE.after],
    ['2027-03-03', 'Changed on February 1, 2027', 'What changed on February 1, 2027', CHANGE.after],
  ])('on %s is in Settings and on the policy page', (day, row, heading, text) => {
    on(day)
    expect(settingsRow()).toBe(row)
    expect(policyBox()).toEqual([heading, text + AFTERWARDS])
  })

  it('is gone from both more than 30 days after it took effect', () => {
    on('2027-03-04')
    expect(settingsRow()).toBe('What we collect and why')
    expect(policyBox()).toBeNull()
  })

  it('is in neither when there is none', () => {
    on('2027-01-10')
    mocks.change = null
    expect(settingsRow()).toBe('What we collect and why')
    expect(policyBox()).toBeNull()
  })

  it('has its storage named in the policy', () => {
    render(<MemoryRouter><PrivacyPage /></MemoryRouter>)
    expect(screen.getByRole('main')).toHaveTextContent('default question type, and which privacy notice you last closed.')
  })
})

describe('the saved login', () => {
  it('keeps the account date and the closed notice, and still reads one saved without them', () => {
    on('2027-01-10')
    saveLogin({ ...user, createdAt: '2026-06-01T12:00:00Z', privacyNoticeDate: '2027-02-01' })
    expect(loadSavedLogin()).toMatchObject({ createdAt: '2026-06-01T12:00:00Z', privacyNoticeDate: '2027-02-01' })

    localStorage.setItem('nclex:saved_login', JSON.stringify({ ...user, confirmedAt: new Date().toISOString() }))
    expect(loadSavedLogin()).toEqual(user)
  })
})

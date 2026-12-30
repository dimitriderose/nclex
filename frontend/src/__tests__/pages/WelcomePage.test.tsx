/** The first sign-in questions, as Today shows them. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, act, fireEvent } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { TodayPage } from '../../pages/TodayPage'
import { startViewing, stopViewing } from '../../services/session'
import { clearUserStudyData, setStudyDataUser, wasWelcomed } from '../../services/user-study-data'
import type { StudyPlan } from '../../types'

vi.mock('../../services/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))

const mockGetPlan = vi.fn()
const mockSave = vi.fn()
vi.mock('../../services/api', () => ({
  api: {
    getStudyPlan: () => mockGetPlan(),
    getFlags: () => Promise.resolve([]),
    updateStudyPreferences: (preferences: unknown) => mockSave(preferences),
  },
}))

const item = { topic: 'Basic Care and Comfort', questionCount: 10, estimatedMinutes: 15 }
const plan = (overrides: Record<string, unknown> = {}) => ({
  examStatus: 'NOT_SET',
  examDate: null,
  daysToExam: null,
  dailyStudyMinutes: 30,
  dailyQuestionGoal: 20,
  answeredToday: 0,
  firstAnsweredOn: null,
  items: [item],
  ...overrides,
}) as unknown as StudyPlan

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)) })

function Address() {
  const { pathname, search } = useLocation()
  return <output data-testid="address">{pathname + search}</output>
}

async function open() {
  const view = render(
    <MemoryRouter>
      <TodayPage greetingName="Sam" />
      <Address />
    </MemoryRouter>,
  )
  await settle()
  return view
}

const welcome = () => screen.queryByRole('heading', { name: "Let's plan your study" })
const today = () => screen.queryByRole('heading', { name: 'Hi, Sam' })
const address = () => screen.getByTestId('address').textContent
const date = () => screen.getByLabelText('When is your exam?') as HTMLInputElement
const press = async (name: string) => {
  fireEvent.click(screen.getByRole('button', { name }))
  await settle()
}
const start = () => press('Start my first questions')
const setOnline = (online: boolean) => vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(online)

describe('first sign-in questions', () => {
  beforeEach(() => {
    localStorage.clear()
    setStudyDataUser('u1')
    mockGetPlan.mockReset().mockResolvedValue(plan())
    mockSave.mockReset().mockResolvedValue(plan())
  })

  afterEach(() => {
    stopViewing()
    setStudyDataUser(null)
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('asks a new student, starting from the study time on the plan', async () => {
    mockGetPlan.mockResolvedValue(plan({ dailyStudyMinutes: 60, dailyQuestionGoal: 40 }))
    await open()

    expect(welcome()).toBeInTheDocument()
    expect(today()).not.toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'How long can you study each day?' })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: '60 minutes' })).toBeChecked()
    expect(screen.getByText('60 minutes is about 40 questions a day.')).toBeInTheDocument()
  })

  it.each([[15, 10], [30, 20], [60, 40], [90, 60]])('says %i minutes is about %i questions', async (minutes, questions) => {
    await open()
    fireEvent.click(screen.getByRole('radio', { name: `${minutes} minutes` }))

    expect(screen.getByText(`${minutes} minutes is about ${questions} questions a day.`)).toBeInTheDocument()
  })

  it.each([
    ['has an exam date', { examStatus: 'UPCOMING', examDate: '2027-02-10', daysToExam: 42 }],
    ['had an exam date that has passed', { examStatus: 'PAST', examDate: '2026-01-01' }],
    ['has answered before', { firstAnsweredOn: '2026-12-01' }],
    ['is on an older backend', { firstAnsweredOn: undefined }],
    ['has answered today', { answeredToday: 3 }],
  ])('does not ask a student who %s', async (_, changes) => {
    mockGetPlan.mockResolvedValue(plan(changes))
    await open()

    expect(welcome()).not.toBeInTheDocument()
    expect(today()).toBeInTheDocument()
  })

  it('does not ask before the plan has loaded', async () => {
    mockGetPlan.mockReturnValue(new Promise(() => {}))
    await open()

    expect(welcome()).not.toBeInTheDocument()
  })

  it('does not ask offline', async () => {
    setOnline(false)
    await open()

    expect(welcome()).not.toBeInTheDocument()
  })

  it('does not ask after a failed load, even once the plan arrives', async () => {
    mockGetPlan.mockRejectedValueOnce(new Error('down'))
    await open()
    fireEvent(window, new Event('online'))
    await settle()

    expect(screen.getByRole('link', { name: 'Start' })).toBeInTheDocument()
    expect(welcome()).not.toBeInTheDocument()
  })

  it('does not ask an admin viewing a student', async () => {
    startViewing('token', () => {})
    await open()

    expect(welcome()).not.toBeInTheDocument()
  })

  it('keeps what was typed when a later load fails', async () => {
    await open()
    fireEvent.change(date(), { target: { value: '2999-02-10' } })
    mockGetPlan.mockRejectedValue(new Error('down'))
    fireEvent(window, new Event('online'))
    await settle()

    expect(date().value).toBe('2999-02-10')
  })

  it('saves the date and time, then starts on the first item of the new plan', async () => {
    mockSave.mockResolvedValue(plan({ items: [{ ...item, topic: 'Pharmacological Therapies', questionCount: 20 }] }))
    await open()
    fireEvent.change(date(), { target: { value: '2999-02-10' } })
    fireEvent.click(screen.getByRole('radio', { name: '60 minutes' }))
    await start()

    expect(mockSave).toHaveBeenCalledWith({ examDate: '2999-02-10', dailyStudyMinutes: 60 })
    expect(address()).toBe('/?topic=Pharmacological+Therapies&count=20')
    expect(wasWelcomed()).toBe(true)
  })

  it('saves without a date', async () => {
    await open()
    fireEvent.change(date(), { target: { value: '2999-02-10' } })
    await press("I don't have a date yet")

    expect(date().value).toBe('')
    expect(screen.getByRole('button', { name: "I don't have a date yet" })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText(/You can add it later in Study Plan/)).toBeInTheDocument()

    await start()

    expect(mockSave).toHaveBeenCalledWith({ examDate: null, dailyStudyMinutes: 30 })
    expect(address()).toBe('/?topic=Basic+Care+and+Comfort&count=10')
  })

  it('shows Today with the saved plan when it has nothing to start on', async () => {
    mockSave.mockResolvedValue(plan({ items: [], dailyQuestionGoal: 10 }))
    await open()
    await start()

    expect(today()).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Today: 0 of 10 questions done' })).toBeInTheDocument()
    expect(address()).toBe('/')
    expect(mockGetPlan).toHaveBeenCalledTimes(1)
  })

  // West of UTC late in the evening, and east of it just after midnight: in each, UTC is on another day.
  it.each([
    ['America/New_York', '2026-12-31T04:30:00Z', '2026-12-30', '2026-12-29'],
    ['Pacific/Auckland', '2026-12-29T11:30:00Z', '2026-12-30', '2026-12-29'],
  ])('takes today and refuses yesterday on the calendar in %s', async (zone, now, localDay, dayBefore) => {
    vi.stubEnv('TZ', zone)
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(now))
    await open()
    fireEvent.change(date(), { target: { value: dayBefore } })
    await start()

    expect(screen.getByRole('alert')).toHaveTextContent("Exam date can't be in the past.")
    expect(date()).toHaveAttribute('aria-invalid', 'true')
    expect(date()).toHaveFocus()
    expect(mockSave).not.toHaveBeenCalled()

    fireEvent.change(date(), { target: { value: localDay } })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    await start()

    expect(mockSave).toHaveBeenCalledWith({ examDate: localDay, dailyStudyMinutes: 30 })
  })

  it('does not save a half-typed date as no date', async () => {
    await open()
    Object.defineProperty(date(), 'validity', { value: { badInput: true } })
    await start()

    expect(screen.getByRole('alert')).toHaveTextContent('Finish the exam date')
    expect(mockSave).not.toHaveBeenCalled()
  })

  it('keeps what was typed when saving fails, and can be skipped', async () => {
    mockSave.mockRejectedValue(new Error('Server error'))
    await open()
    fireEvent.change(date(), { target: { value: '2999-02-10' } })
    fireEvent.click(screen.getByRole('radio', { name: '90 minutes' }))
    await start()

    expect(screen.getByRole('alert')).toHaveTextContent('Server error')
    expect(date().value).toBe('2999-02-10')
    expect(screen.getByRole('radio', { name: '90 minutes' })).toBeChecked()
    expect(screen.getByRole('button', { name: 'Start my first questions' })).toBeEnabled()
    expect(wasWelcomed()).toBe(false)

    await press('Skip for now')

    expect(today()).toBeInTheDocument()
    expect(address()).toBe('/')
    expect(wasWelcomed()).toBe(true)
  })

  it('does not move a student who skipped while the save was on its way', async () => {
    let answer: (saved: StudyPlan) => void = () => {}
    mockSave.mockReturnValue(new Promise((resolve) => { answer = resolve }))
    await open()
    await start()
    expect(screen.getByRole('button', { name: 'Saving...' })).toBeDisabled()

    await press('Skip for now')
    await act(async () => answer(plan({ dailyStudyMinutes: 60, dailyQuestionGoal: 40 })))

    expect(today()).toBeInTheDocument()
    expect(address()).toBe('/')
    // Today shows what was saved, not the plan from before.
    expect(screen.getByText(/of 40/)).toBeInTheDocument()
  })

  it('closes when the student has set an exam date on another device', async () => {
    await open()
    expect(welcome()).toBeInTheDocument()

    mockGetPlan.mockResolvedValue(plan({ examStatus: 'UPCOMING', examDate: '2027-02-10', daysToExam: 42 }))
    fireEvent(document, new Event('visibilitychange'))
    await settle()

    expect(welcome()).not.toBeInTheDocument()
    expect(today()).toBeInTheDocument()
    expect(mockSave).not.toHaveBeenCalled()
  })

  it('remembers a skip for that student only, until their data is cleared', async () => {
    const first = await open()
    await press('Skip for now')
    expect(mockSave).not.toHaveBeenCalled()
    first.unmount()

    const again = await open()
    expect(welcome()).not.toBeInTheDocument()
    again.unmount()

    setStudyDataUser('u2')
    const other = await open()
    expect(welcome()).toBeInTheDocument()
    other.unmount()

    clearUserStudyData('u1')
    setStudyDataUser('u1')
    await open()
    expect(welcome()).toBeInTheDocument()
  })

  it('still works when storage is blocked', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked') })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked') })
    await open()
    await press('Skip for now')

    expect(today()).toBeInTheDocument()
  })
})

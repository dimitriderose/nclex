import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react'

vi.mock('../../components/FlagQuestion.css', () => ({}))
vi.mock('../../services/review-store', () => ({ refreshReviewCopy: vi.fn(), patchReviewCopyChoice: vi.fn() }))
vi.mock('../../services/api', () => ({
  api: { getQuestionFlag: vi.fn(), setQuestionFlag: vi.fn(), clearQuestionFlag: vi.fn(), getMe: vi.fn() },
}))

import { api } from '../../services/api'
import { FlagQuestion } from '../../components/FlagQuestion'
import { refreshReviewCopy } from '../../services/review-store'
import { syncQueue } from '../../services/sync-queue'
import { clearUserStudyData, setStudyDataUser } from '../../services/user-study-data'
import type { StudentFlagCategory } from '../../types'

const button = (name: string) => screen.getByRole('button', { name })
const pressed = () => screen.queryAllByRole('button', { pressed: true }).map((b) => b.textContent)
const queued = () => syncQueue.getQueue().map((i) => i.payload)
const serverHas = (category: StudentFlagCategory | null) =>
  vi.mocked(api.getQuestionFlag).mockResolvedValue({ category })
const apiError = (status: number, message: string) =>
  Object.assign(new Error(message), { name: 'ApiError', status })

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => { resolve = r })
  return { promise, resolve }
}

async function click(name: string) {
  await act(async () => { fireEvent.click(button(name)) })
}

async function renderFlag(questionId = 'q1') {
  const view = render(<FlagQuestion questionId={questionId} />)
  await act(async () => {})
  return view
}

const goOffline = () => vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)

describe('FlagQuestion', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.clearAllMocks()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    setStudyDataUser('u1')
    serverHas(null)
    vi.mocked(api.setQuestionFlag).mockResolvedValue({} as never)
    vi.mocked(api.clearQuestionFlag).mockResolvedValue(undefined)
  })

  afterEach(() => vi.restoreAllMocks())

  it.each([['', 'Bank'], ['q1', 'Error']])('renders nothing for id "%s" from %s', (questionId, source) => {
    const { container } = render(<FlagQuestion questionId={questionId} source={source} />)
    expect(container).toBeEmptyDOMElement()
    expect(api.getQuestionFlag).not.toHaveBeenCalled()
  })

  it('shows the current flag in a labelled group', async () => {
    serverHas('CONFUSED')
    await renderFlag()

    expect(screen.getByRole('group', { name: 'Flag this question' })).toBeInTheDocument()
    expect(pressed()).toEqual(['Confused'])
  })

  it('shows no flag when loading fails', async () => {
    vi.mocked(api.getQuestionFlag).mockRejectedValue(new Error('boom'))
    await renderFlag()

    expect(pressed()).toEqual([])
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it.each([
    ['Guessed', 'GUESSED', 'Back for review in 3 days.'],
    ['Confused', 'CONFUSED', 'Back for review in 1 day.'],
    ['Review later', 'REVIEW', 'Back for review in 7 days.'],
  ])('sets %s and says when it comes back', async (label, category, message) => {
    await renderFlag()
    await click(label)

    expect(api.setQuestionFlag).toHaveBeenCalledWith('q1', category)
    expect(pressed()).toEqual([label])
    expect(screen.getByRole('status')).toHaveTextContent(message)
  })

  it('replaces the flag with another, and removes it on a second click', async () => {
    serverHas('GUESSED')
    await renderFlag()

    await click('Confused')
    expect(pressed()).toEqual(['Confused'])

    await click('Confused')
    expect(api.clearQuestionFlag).toHaveBeenCalledWith('q1')
    expect(pressed()).toEqual([])
    expect(screen.getByRole('status')).toHaveTextContent('Flag removed.')
  })

  it('refreshes the saved reviews after a change saved online, not after queueing one', async () => {
    await renderFlag()
    await click('Guessed')
    expect(refreshReviewCopy).toHaveBeenCalledTimes(1)

    goOffline()
    await click('Confused')
    expect(refreshReviewCopy).toHaveBeenCalledTimes(1)
  })

  it('is disabled while saving, and sends one request', async () => {
    const save = deferred<never>()
    vi.mocked(api.setQuestionFlag).mockReturnValue(save.promise)
    await renderFlag()

    act(() => {
      button('Guessed').click()
      button('Confused').click()
    })
    expect(button('Review later')).toBeDisabled()
    expect(api.setQuestionFlag).toHaveBeenCalledTimes(1)

    await act(async () => save.resolve({} as never))
    expect(button('Review later')).toBeEnabled()
  })

  it.each([
    [apiError(404, 'Question not found'), "Your flag couldn't be saved. Question not found"],
    [new Error('internal'), "Your flag couldn't be saved."],
  ])('restores the previous flag when refused', async (error, message) => {
    serverHas('GUESSED')
    vi.mocked(api.setQuestionFlag).mockRejectedValue(error)
    await renderFlag()
    await click('Confused')

    expect(screen.getByRole('alert').textContent).toBe(message)
    expect(pressed()).toEqual(['Guessed'])
    expect(queued()).toEqual([])
  })

  it('never lets a late load overwrite a choice', async () => {
    const load = deferred<{ category: StudentFlagCategory }>()
    vi.mocked(api.getQuestionFlag).mockReturnValue(load.promise)
    await renderFlag()
    await click('Confused')

    await act(async () => load.resolve({ category: 'GUESSED' }))

    expect(pressed()).toEqual(['Confused'])
  })

  it('ignores answers about an earlier question', async () => {
    const load = deferred<{ category: StudentFlagCategory }>()
    vi.mocked(api.getQuestionFlag).mockReturnValueOnce(load.promise)
    const { rerender } = await renderFlag('q1')

    rerender(<FlagQuestion questionId="q2" />)
    await act(async () => load.resolve({ category: 'GUESSED' }))

    expect(pressed()).toEqual([])
    expect(api.getQuestionFlag).toHaveBeenLastCalledWith('q2')
  })

  it('queues one change while offline, the latest', async () => {
    goOffline()
    await renderFlag()

    await click('Guessed')
    await click('Confused')

    expect(api.setQuestionFlag).not.toHaveBeenCalled()
    expect(queued()).toEqual([{ questionId: 'q1', category: 'CONFUSED' }])
    expect(pressed()).toEqual(['Confused'])
    expect(screen.getByRole('status')).toHaveTextContent("Saved. It will sync when you're back online.")

    await click('Confused')
    expect(queued()).toEqual([{ questionId: 'q1', category: null }])
  })

  it('queues after a transient failure', async () => {
    vi.mocked(api.setQuestionFlag).mockRejectedValue(new TypeError('Failed to fetch'))
    await renderFlag()
    await click('Review later')

    expect(queued()).toEqual([{ questionId: 'q1', category: 'REVIEW' }])
    expect(pressed()).toEqual(['Review later'])
  })

  it.each([['GUESSED', ['Guessed']], [null, []]])('shows an unsent choice (%s) over the server', async (category, shown) => {
    syncQueue.enqueue('question_flag', { questionId: 'q1', category })
    serverHas('CONFUSED')
    await renderFlag()

    expect(pressed()).toEqual(shown)
    expect(api.getQuestionFlag).not.toHaveBeenCalled()
  })

  it('drops an unsent choice once a new one is saved, and keeps it if refused', async () => {
    syncQueue.enqueue('question_flag', { questionId: 'q1', category: 'GUESSED' })
    vi.mocked(api.setQuestionFlag).mockRejectedValueOnce(apiError(400, 'No'))
    await renderFlag()

    await click('Confused')
    expect(queued()).toEqual([{ questionId: 'q1', category: 'GUESSED' }])
    expect(pressed()).toEqual(['Guessed'])

    await click('Confused')
    expect(queued()).toEqual([])
  })

  it('waits for a sync that is sending the older choice', async () => {
    syncQueue.enqueue('question_flag', { questionId: 'q1', category: 'GUESSED' })
    const settled = deferred<void>()
    vi.spyOn(syncQueue, 'settled').mockReturnValueOnce(settled.promise)
    await renderFlag()

    await click('Confused')
    expect(api.setQuestionFlag).not.toHaveBeenCalled()
    await act(async () => settled.resolve())
    expect(api.setQuestionFlag).toHaveBeenCalledWith('q1', 'CONFUSED')
  })

  it("queues for the student who chose, and not after their data is cleared", async () => {
    let fail!: (e: unknown) => void
    vi.mocked(api.setQuestionFlag).mockImplementation(() => new Promise((_, reject) => { fail = reject }))

    await renderFlag()
    await click('Guessed')
    setStudyDataUser('u2')
    await act(async () => fail(new TypeError('offline')))
    expect(syncQueue.getQueue('u1')).toHaveLength(1)
    expect(syncQueue.getQueue('u2')).toEqual([])

    await click('Confused')
    clearUserStudyData('u2')
    await act(async () => fail(new TypeError('offline')))
    await waitFor(() => expect(button('Guessed')).toBeEnabled())
    expect(syncQueue.getQueue('u2')).toEqual([])
  })
})

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'
import { NGNCasePage } from '../../pages/NGNCasePage'
import type { CaseQuestionResult } from '../../components/NGNCaseStudy'
import { api } from '../../services/api'
import { syncQueue } from '../../services/sync-queue'
import { clearUserStudyData, setStudyDataUser } from '../../services/user-study-data'

vi.mock('../../components/NGNCaseStudy', () => ({
  NGNCaseStudyComponent: ({ caseStudy, onAnswer, onStartAnother }: {
    caseStudy: { title: string }
    onAnswer: (result: CaseQuestionResult) => void
    onStartAnother?: () => void
  }) => {
    const result = { questionId: 'q1', scored: true, score: 1, maxScore: 2, ncjmmStep: 'take_action' }
    return (
      <div>
        CaseStudy: {caseStudy.title}
        <button onClick={onStartAnother}>Another</button>
        <button onClick={() => onAnswer(result)}>Answer</button>
        <button onClick={() => onAnswer({ ...result, scored: false, score: 0, maxScore: 0 })}>Skip</button>
      </div>
    )
  },
}))

vi.mock('../../services/api', () => ({
  api: { saveCaseResult: vi.fn() },
}))

const mockFetch = vi.fn()
vi.stubGlobal('fetch', mockFetch)

describe('NGNCasePage', () => {
  beforeEach(() => {
    mockFetch.mockReset()
  })

  it('renders topic select and generate button', () => {
    render(<NGNCasePage />)
    expect(screen.getByText('NGN Case Studies')).toBeInTheDocument()
    expect(screen.getByText('Start Case Study')).toBeInTheDocument()
  })

  it('renders topic options', () => {
    render(<NGNCasePage />)
    expect(screen.getByText('Heart Failure')).toBeInTheDocument()
    expect(screen.getByText('Diabetic Ketoacidosis')).toBeInTheDocument()
  })

  it('generates case study on button click', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ title: 'HF Case', scenario: 'test', tabs: [], questions: [] }),
    })

    render(<NGNCasePage />)
    fireEvent.click(screen.getByText('Start Case Study'))

    await waitFor(() => {
      expect(screen.getByText('CaseStudy: HF Case')).toBeInTheDocument()
    })
  })

  it('shows error on generation failure', async () => {
    mockFetch.mockResolvedValue({ ok: false })

    render(<NGNCasePage />)
    fireEvent.click(screen.getByText('Start Case Study'))

    await waitFor(() => {
      expect(screen.getByText(/could not generate case study/i)).toBeInTheDocument()
    })
  })

  it('returns to the picker with the next topic for another case, wrapping at the end', async () => {
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    mockFetch.mockResolvedValue({ ok: true, json: () => Promise.resolve({ title: 'A Case' }) })
    render(<NGNCasePage />)
    expect(screen.getByRole('combobox')).not.toHaveFocus()

    async function playCase() {
      fireEvent.click(screen.getByText('Start Case Study'))
      fireEvent.click(await screen.findByText('Another'))
    }

    await playCase()
    expect(screen.queryByText('CaseStudy: A Case')).not.toBeInTheDocument()
    expect(screen.getByRole('combobox')).toHaveValue('Myocardial Infarction')
    expect(screen.getByRole('combobox')).toHaveFocus()
    expect(scrollTo).toHaveBeenCalledWith(0, 0)

    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'Heat Stroke' } })
    await playCase()
    expect(screen.getByRole('combobox')).toHaveValue('Heart Failure')
    scrollTo.mockRestore()
  })

  describe('typing a topic', () => {
    const input = () => screen.getByLabelText('Type your own topic')
    const startMine = () => screen.getByRole('button', { name: 'Start My Topic' })
    const type = (value: string) => fireEvent.change(input(), { target: { value } })
    const sent = () => mockFetch.mock.calls.map(([, init]) => JSON.parse(init.body))
    const reply = () => ({ ok: true, json: () => Promise.resolve({ title: 'My Case' }) })

    it('groups the listed topics', () => {
      render(<NGNCasePage />)
      expect(screen.getByLabelText('Choose a topic')).toHaveValue('Heart Failure')
      expect(screen.getByRole('group', { name: 'Mental Health' })).toContainElement(
        screen.getByRole('option', { name: 'Suicidal Ideation' })
      )
    })

    it('cannot start a blank topic', () => {
      render(<NGNCasePage />)
      expect(startMine()).toBeDisabled()
      type('   ')
      expect(startMine()).toBeDisabled()
      fireEvent.submit(input().closest('form')!)
      expect(mockFetch).not.toHaveBeenCalled()
      expect(input()).toHaveAttribute('maxlength', '100')
    })

    it('starts the typed topic on submit, and leaves the select where it was', async () => {
      vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
      mockFetch.mockResolvedValue(reply())
      render(<NGNCasePage />)
      fireEvent.change(screen.getByRole('combobox'), { target: { value: 'Sepsis' } })
      type('  Burns ')
      fireEvent.submit(input().closest('form')!)

      fireEvent.click(await screen.findByText('Another'))
      expect(sent()).toEqual([{ topic: 'Burns' }])
      expect(screen.getByRole('combobox')).toHaveValue('Sepsis')
      expect(input()).toHaveValue('')
      vi.restoreAllMocks()
    })

    it('keeps typed text when a listed topic is started', async () => {
      vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
      mockFetch.mockResolvedValue(reply())
      render(<NGNCasePage />)
      type('Burns')
      fireEvent.click(screen.getByRole('button', { name: 'Start Case Study' }))

      fireEvent.click(await screen.findByText('Another'))
      expect(input()).toHaveValue('Burns')
      vi.restoreAllMocks()
    })

    it('disables both starts and says it is working while loading', async () => {
      let finish!: (res: unknown) => void
      mockFetch.mockReturnValue(new Promise((resolve) => { finish = resolve }))
      render(<NGNCasePage />)
      type('Burns')
      fireEvent.click(startMine())

      expect(screen.getByRole('status')).toHaveTextContent('can take a minute or two')
      expect(startMine()).toBeDisabled()
      expect(screen.getByRole('button', { name: 'Start Case Study' })).toBeDisabled()

      await act(async () => { finish(reply()) })
      expect(screen.getByText('CaseStudy: My Case')).toBeInTheDocument()
    })

    it.each([400, 429, 502])('shows the server message for a %i and keeps the text', async (status) => {
      mockFetch.mockResolvedValue({ ok: false, status, json: () => Promise.resolve({ message: 'Try another.' }) })
      render(<NGNCasePage />)
      type('Cooking')
      fireEvent.click(startMine())

      expect(await screen.findByRole('alert')).toHaveTextContent('Try another.')
      expect(input()).toHaveValue('Cooking')
    })

    it.each([
      ['another status', { ok: false, status: 500, json: () => Promise.resolve({ message: 'Internal' }) }],
      ['an unreadable body', { ok: false, status: 502, json: () => Promise.reject(new SyntaxError()) }],
    ])('shows the generic text for %s', async (_name, response) => {
      mockFetch.mockResolvedValue(response)
      render(<NGNCasePage />)
      type('Burns')
      fireEvent.click(startMine())

      expect(await screen.findByRole('alert')).toHaveTextContent('Could not generate case study')
    })
  })

  it('sends the case category with a result', async () => {
    vi.mocked(api.saveCaseResult).mockReset().mockResolvedValue()
    mockFetch.mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ id: 'c', topic: 'Burns', category: 'Physiological Adaptation', title: 'T' }),
    })
    render(<NGNCasePage />)
    fireEvent.click(screen.getByText('Start Case Study'))
    fireEvent.click(await screen.findByText('Answer'))

    expect(api.saveCaseResult).toHaveBeenCalledWith(
      expect.objectContaining({ category: 'Physiological Adaptation' })
    )
    localStorage.clear()
  })

  describe('saving answers', () => {
    const submission = {
      caseId: 'case-1', questionId: 'q1', topic: 'Sepsis', ncjmmStep: 'take_action',
      score: 1, maxScore: 2, answeredAt: '2026-12-22T15:00:00.000Z',
    }

    beforeEach(() => {
      vi.mocked(api.saveCaseResult).mockReset().mockResolvedValue()
      localStorage.clear()
      setStudyDataUser('u1')
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ id: 'case-1', topic: 'Sepsis', title: 'Sepsis Case' }),
      })
    })

    afterEach(() => {
      vi.restoreAllMocks()
      vi.useRealTimers()
      setStudyDataUser(null)
    })

    async function startCase() {
      render(<NGNCasePage />)
      fireEvent.click(screen.getByText('Start Case Study'))
      await screen.findByText('Answer')
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date(submission.answeredAt))
    }

    const queued = () => syncQueue.getQueue('u1').map(({ type, payload }) => ({ type, payload }))
    const answer = () => act(async () => { fireEvent.click(screen.getByText('Answer')) })

    it('saves a scored answer with its case and the time it was submitted', async () => {
      await startCase()
      await answer()

      expect(api.saveCaseResult).toHaveBeenCalledTimes(1)
      expect(api.saveCaseResult).toHaveBeenCalledWith(submission)
      expect(queued()).toEqual([])
    })

    it('keeps the answer queued while it is being sent', async () => {
      let succeed!: () => void
      vi.mocked(api.saveCaseResult).mockReturnValue(new Promise((resolve) => { succeed = resolve }))
      await startCase()
      await answer()

      expect(queued()).toEqual([{ type: 'case_result', payload: submission }])
      await act(async () => { succeed() })
      expect(queued()).toEqual([])
    })

    it('does not send or queue an unscored question', async () => {
      await startCase()
      fireEvent.click(screen.getByText('Skip'))
      expect(api.saveCaseResult).not.toHaveBeenCalled()
      expect(queued()).toEqual([])
    })

    it('leaves an answer that could not be saved queued for the student who gave it', async () => {
      let fail!: (err: Error) => void
      vi.mocked(api.saveCaseResult).mockReturnValue(new Promise((_, reject) => { fail = reject }))
      await startCase()
      await answer()
      setStudyDataUser('u2')
      await act(async () => { fail(new TypeError('offline')) })

      expect(queued()).toEqual([{ type: 'case_result', payload: submission }])
      expect(syncQueue.getQueue('u2')).toEqual([])
    })

    it('sends the answer even when storage is full', async () => {
      vi.spyOn(syncQueue, 'enqueue').mockImplementation(() => {
        throw new DOMException('full', 'QuotaExceededError')
      })
      const remove = vi.spyOn(syncQueue, 'remove')
      await startCase()
      await answer()

      expect(api.saveCaseResult).toHaveBeenCalledWith(submission)
      expect(remove).not.toHaveBeenCalled()
    })

    it.each([
      ['succeeds', (settle: { resolve: () => void }) => settle.resolve()],
      ['fails', (settle: { reject: (err: Error) => void }) => settle.reject(new Error('gone'))],
    ])('stores nothing when a send %s after the study data was cleared', async (_name, finish) => {
      let settle!: { resolve: () => void; reject: (err: Error) => void }
      vi.mocked(api.saveCaseResult).mockReturnValue(
        new Promise((resolve, reject) => { settle = { resolve, reject } })
      )
      await startCase()
      await answer()
      clearUserStudyData('u1')
      await act(async () => { finish(settle) })

      expect(localStorage.getItem('nclex:sync_queue:user:u1')).toBeNull()
    })
  })
})

describe('NGNCasePage saved cases', () => {
  const savedCases = [
    { id: 'c1', title: 'Heart Case', topic: 'Heart Failure' },
    { id: 'c2', title: 'Kidney Case', topic: 'Acute Kidney Injury' },
  ]
  const save = () => localStorage.setItem('nclex:offline_cases', JSON.stringify(savedCases))
  let onLine: ReturnType<typeof vi.spyOn>
  const connect = (online: boolean) => act(async () => {
    onLine.mockReturnValue(online)
    window.dispatchEvent(new Event(online ? 'online' : 'offline'))
  })
  const savedPicker = () => screen.getByRole('combobox', { name: 'Choose a saved case study' })
  const click = (name: string) => act(async () => { fireEvent.click(screen.getByText(name)) })

  beforeEach(() => {
    localStorage.clear()
    mockFetch.mockReset()
    onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  })

  afterEach(() => vi.restoreAllMocks())

  it('offers only the saved cases offline, and steps through them', async () => {
    save()
    onLine.mockReturnValue(false)
    render(<NGNCasePage />)

    expect(screen.getByRole('status')).toHaveTextContent("You're offline. These case studies are saved on this device.")
    expect(screen.queryByText('Start Case Study')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Type your own topic')).not.toBeInTheDocument()

    await click('Start Saved Case')
    expect(screen.getByText('CaseStudy: Heart Case')).toBeInTheDocument()
    await click('Another')

    expect(savedPicker()).toHaveValue('c2')
    expect(savedPicker()).toHaveFocus()
    await click('Start Saved Case')
    expect(screen.getByText('CaseStudy: Kidney Case')).toBeInTheDocument()
    await click('Another')
    expect(savedPicker()).toHaveValue('c1')
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('starts the chosen saved case, and leaves it be when the connection returns', async () => {
    save()
    render(<NGNCasePage />)
    await connect(false)
    fireEvent.change(savedPicker(), { target: { value: 'c2' } })
    await click('Start Saved Case')

    await connect(true)
    expect(screen.getByText('CaseStudy: Kidney Case')).toBeInTheDocument()
    await click('Another')

    expect(screen.getByRole('combobox', { name: 'Choose a topic' })).toHaveFocus()
    expect(screen.queryByText('Start Saved Case')).not.toBeInTheDocument()
  })

  it('says so offline when none are saved', () => {
    onLine.mockReturnValue(false)
    render(<NGNCasePage />)

    expect(screen.getByRole('status')).toHaveTextContent(
      'Case studies need an internet connection. None are saved on this device yet.'
    )
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
  })

  it.each([
    ['a network error', () => mockFetch.mockRejectedValue(new TypeError('Failed to fetch'))],
    ['the offline answer', () => mockFetch.mockResolvedValue(new Response('{"error":"offline"}', { status: 503 }))],
  ])('offers the saved cases after %s', async (_name, arrange) => {
    save()
    arrange()
    render(<NGNCasePage />)

    await click('Start Case Study')

    expect(screen.getByRole('status')).toHaveTextContent("Couldn't reach the server. These case studies")
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByText('Start Case Study')).toBeInTheDocument()
    await click('Start Saved Case')
    await click('Another')
    expect(savedPicker()).toHaveFocus()
  })

  it.each([
    ['nothing is saved', () => mockFetch.mockRejectedValue(new TypeError('Failed to fetch')), false],
    ['the server answered', () => mockFetch.mockResolvedValue(new Response('{"error":"busy"}', { status: 503 })), true],
  ])('shows the usual error when %s', async (_name, arrange, saved) => {
    if (saved) save()
    arrange()
    render(<NGNCasePage />)

    await click('Start Case Study')

    expect(screen.getByRole('alert')).toHaveTextContent('Could not generate case study')
    expect(screen.queryByText('Start Saved Case')).not.toBeInTheDocument()
  })
})

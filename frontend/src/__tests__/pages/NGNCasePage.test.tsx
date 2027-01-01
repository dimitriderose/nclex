import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'
import { NGNCasePage } from '../../pages/NGNCasePage'
import { MemoryRouter } from 'react-router-dom'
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
    const result = { questionId: 'q1', scored: true, score: 1, maxScore: 2, ncjmmStep: 'take_action', answers: {} }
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

// Writing a new case, and the list of built-in ones, which is empty unless a test says so.
const mockFetch = vi.fn()
const mockBuiltIn = vi.fn()
vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
  // The check of the server that a failed request starts.
  if (url === '/api/health') return Promise.resolve(new Response('{"status":"UP"}'))
  return url === '/api/ngn/built-in' ? mockBuiltIn(url, init) : mockFetch(url, init)
})

const listOf = (cases: unknown) => () => Promise.resolve(new Response(JSON.stringify(cases)))

// jsdom has no layout, so no scrolling.
window.scrollTo = () => {}

describe('NGNCasePage', () => {
  beforeEach(() => {
    localStorage.clear()
    mockFetch.mockReset()
    mockBuiltIn.mockReset().mockImplementation(listOf([]))
  })

  it('renders topic select and generate button', () => {
    render(<NGNCasePage />, { wrapper: MemoryRouter })
    expect(screen.getByRole('heading', { name: 'Practice' })).toBeInTheDocument()
    expect(screen.getByText('Start Case Study')).toBeInTheDocument()
  })

  it('says how long a new case takes before it is asked for', () => {
    render(<NGNCasePage />, { wrapper: MemoryRouter })
    expect(screen.getByText('Claude writes it for you. This takes a minute or two.')).toBeInTheDocument()
  })

  it('renders topic options', () => {
    render(<NGNCasePage />, { wrapper: MemoryRouter })
    expect(screen.getByText('Heart Failure')).toBeInTheDocument()
    expect(screen.getByText('Diabetic Ketoacidosis')).toBeInTheDocument()
  })

  it('generates case study on button click', async () => {
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    mockFetch.mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ title: 'HF Case', scenario: 'test', tabs: [], questions: [] }),
    })

    render(<NGNCasePage />, { wrapper: MemoryRouter })
    fireEvent.click(screen.getByText('Start Case Study'))

    await waitFor(() => {
      expect(screen.getByText('CaseStudy: HF Case')).toBeInTheDocument()
    })
    expect(scrollTo).toHaveBeenCalledWith(0, 0)
    scrollTo.mockRestore()
  })

  it('shows error on generation failure', async () => {
    mockFetch.mockResolvedValue({ ok: false })

    render(<NGNCasePage />, { wrapper: MemoryRouter })
    fireEvent.click(screen.getByText('Start Case Study'))

    await waitFor(() => {
      expect(screen.getByText(/could not generate case study/i)).toBeInTheDocument()
    })
  })

  it('returns to the picker with the next topic for another case, wrapping at the end', async () => {
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    const scrolled: Element[] = []
    Element.prototype.scrollIntoView = function (this: Element) { scrolled.push(this) }
    mockFetch.mockResolvedValue({ ok: true, json: () => Promise.resolve({ title: 'A Case' }) })
    render(<NGNCasePage />, { wrapper: MemoryRouter })
    expect(screen.getByRole('combobox')).not.toHaveFocus()

    async function playCase() {
      fireEvent.click(screen.getByText('Start Case Study'))
      await screen.findByText('Another')
      scrollTo.mockClear()
      fireEvent.click(screen.getByText('Another'))
    }

    await playCase()
    expect(screen.queryByText('CaseStudy: A Case')).not.toBeInTheDocument()
    expect(screen.getByRole('combobox')).toHaveValue('Myocardial Infarction')
    expect(screen.getByRole('combobox')).toHaveFocus()
    expect(scrolled).toEqual([screen.getByRole('combobox')])
    expect(scrollTo).not.toHaveBeenCalled()

    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'Heat Stroke' } })
    await playCase()
    expect(screen.getByRole('combobox')).toHaveValue('Heart Failure')
    Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
    scrollTo.mockRestore()
  })

  describe('typing a topic', () => {
    const input = () => screen.getByLabelText('Type your own topic')
    const startMine = () => screen.getByRole('button', { name: 'Start My Topic' })
    const type = (value: string) => fireEvent.change(input(), { target: { value } })
    const sent = () => mockFetch.mock.calls.map(([, init]) => JSON.parse(init.body))
    const reply = () => ({ ok: true, json: () => Promise.resolve({ title: 'My Case' }) })

    it('groups the listed topics', () => {
      render(<NGNCasePage />, { wrapper: MemoryRouter })
      expect(screen.getByLabelText('Choose a topic')).toHaveValue('Heart Failure')
      expect(screen.getByRole('group', { name: 'Mental Health' })).toContainElement(
        screen.getByRole('option', { name: 'Suicidal Ideation' })
      )
    })

    it('cannot start a blank topic', () => {
      render(<NGNCasePage />, { wrapper: MemoryRouter })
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
      render(<NGNCasePage />, { wrapper: MemoryRouter })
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
      render(<NGNCasePage />, { wrapper: MemoryRouter })
      type('Burns')
      fireEvent.click(screen.getByRole('button', { name: 'Start Case Study' }))

      fireEvent.click(await screen.findByText('Another'))
      expect(input()).toHaveValue('Burns')
      vi.restoreAllMocks()
    })

    it('disables both starts and says it is working while loading', async () => {
      let finish!: (res: unknown) => void
      mockFetch.mockReturnValue(new Promise((resolve) => { finish = resolve }))
      render(<NGNCasePage />, { wrapper: MemoryRouter })
      type('Burns')
      fireEvent.click(startMine())

      expect(screen.getByText(/Writing your case study/)).toHaveTextContent('can take a minute or two')
      expect(startMine()).toBeDisabled()
      expect(screen.getByRole('button', { name: 'Start Case Study' })).toBeDisabled()

      await act(async () => { finish(reply()) })
      expect(screen.getByText('CaseStudy: My Case')).toBeInTheDocument()
    })

    it.each([400, 429])('shows the server message for a %i and keeps the text', async (status) => {
      mockFetch.mockResolvedValue({ ok: false, status, json: () => Promise.resolve({ message: 'Try another.' }) })
      render(<NGNCasePage />, { wrapper: MemoryRouter })
      type('Cooking')
      fireEvent.click(startMine())

      expect(await screen.findByRole('alert')).toHaveTextContent('Try another.')
      expect(input()).toHaveValue('Cooking')
    })

    it('says new cases cannot be written when the AI is down, and keeps the text', async () => {
      mockFetch.mockResolvedValue({ ok: false, status: 502, json: () => Promise.resolve({ error: 'ExternalServiceException', message: 'No case study.' }) })
      render(<NGNCasePage />, { wrapper: MemoryRouter })
      type('Cooking')
      fireEvent.click(startMine())

      expect((await screen.findByRole('alert')).textContent).toBe("New case studies can't be written right now.")
      expect(input()).toHaveValue('Cooking')
    })

    it.each([
      ['another status', { ok: false, status: 500, json: () => Promise.resolve({ message: 'Internal' }) }],
      ['an unreadable body', { ok: false, status: 502, json: () => Promise.reject(new SyntaxError()) }],
    ])('shows the generic text for %s', async (_name, response) => {
      mockFetch.mockResolvedValue(response)
      render(<NGNCasePage />, { wrapper: MemoryRouter })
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
    render(<NGNCasePage />, { wrapper: MemoryRouter })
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
      render(<NGNCasePage />, { wrapper: MemoryRouter })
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

describe('NGNCasePage ready cases', () => {
  const ready = [
    { id: 'c1', title: 'Heart Case', topic: 'Heart Failure' },
    { id: 'c2', title: 'Kidney Case', topic: 'Acute Kidney Injury' },
  ]
  const save = (cases = ready) => localStorage.setItem('nclex:offline_cases', JSON.stringify(cases))
  let onLine: ReturnType<typeof vi.spyOn>
  let scrollTo: ReturnType<typeof vi.spyOn>
  const connect = (online: boolean) => act(async () => {
    onLine.mockReturnValue(online)
    window.dispatchEvent(new Event(online ? 'online' : 'offline'))
  })
  const row = (title: string) => screen.getByRole('button', { name: new RegExp(title) })
  const queryRow = (title: string) => screen.queryByRole('button', { name: new RegExp(title) })
  const click = (name: string) => act(async () => { fireEvent.click(screen.getByText(name)) })
  const open = () => act(async () => { render(<NGNCasePage />, { wrapper: MemoryRouter }) })

  beforeEach(() => {
    localStorage.clear()
    mockFetch.mockReset()
    mockBuiltIn.mockReset().mockImplementation(listOf(ready))
    onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
    scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  })

  afterEach(() => vi.restoreAllMocks())

  it('shows a loading line, then the cases by title and topic', async () => {
    render(<NGNCasePage />, { wrapper: MemoryRouter })
    expect(screen.getByRole('status')).toHaveTextContent('Loading ready cases')
    expect(await screen.findByRole('button', { name: /Heart Case/ })).toHaveTextContent('Heart Failure')
    expect(screen.queryByRole('status')).not.toBeInTheDocument()

    await click('Kidney Case')
    expect(screen.getByText('CaseStudy: Kidney Case')).toBeInTheDocument()
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('shows the saved copy at once, and drops a case that has since been pulled', async () => {
    save()
    let finish!: (res: Response) => void
    mockBuiltIn.mockReturnValue(new Promise((resolve) => { finish = resolve }))
    render(<NGNCasePage />, { wrapper: MemoryRouter })
    expect(row('Kidney Case')).toBeInTheDocument()

    await act(async () => { finish(new Response(JSON.stringify([ready[0]]))) })
    expect(queryRow('Kidney Case')).not.toBeInTheDocument()
    expect(row('Heart Case')).toBeInTheDocument()
  })

  it('says so when every case has been pulled', async () => {
    save()
    mockBuiltIn.mockImplementation(listOf([]))
    await open()
    expect(screen.getByText('No ready cases right now.')).toBeInTheDocument()
  })

  it('shows the list when it cannot be saved', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError')
    })
    await open()
    expect(row('Heart Case')).toBeInTheDocument()
  })

  it('offers a retry when the cases cannot be fetched', async () => {
    mockBuiltIn.mockImplementation(() => Promise.resolve(new Response('', { status: 500 })))
    await open()
    expect(screen.getByRole('alert')).toHaveTextContent("Couldn't load the ready cases.")

    mockBuiltIn.mockImplementation(listOf(ready))
    await click('Try again')
    expect(row('Heart Case')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('offers only the saved cases offline, and steps through them', async () => {
    save()
    onLine.mockReturnValue(false)
    await open()

    expect(screen.getByRole('status')).toHaveTextContent('New cases need a connection.')
    expect(screen.queryByText('Write a new case')).not.toBeInTheDocument()

    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView
    await click('Heart Case')
    scrollTo.mockClear()
    await click('Another')
    expect(row('Kidney Case')).toHaveFocus()
    expect(scrollIntoView).toHaveBeenLastCalledWith({ block: 'center' })
    expect(scrollIntoView.mock.contexts.slice(-1)[0]).toBe(row('Kidney Case'))
    expect(scrollTo).not.toHaveBeenCalled()
    Reflect.deleteProperty(Element.prototype, 'scrollIntoView')

    await click('Kidney Case')
    await click('Another')
    expect(row('Heart Case')).toHaveFocus()
    expect(mockBuiltIn).not.toHaveBeenCalled()
  })

  it('scrolls to the top when there is nothing to focus on the way back', async () => {
    mockBuiltIn.mockImplementation(listOf([]))
    mockFetch.mockResolvedValue(new Response('{"title":"New Case"}'))
    await open()
    await click('Start Case Study')
    await connect(false)
    scrollTo.mockClear()

    await click('Another')

    expect(scrollTo).toHaveBeenCalledWith(0, 0)
  })

  it('leaves the case on screen when the connection returns, then fetches the list', async () => {
    save()
    onLine.mockReturnValue(false)
    await open()
    await click('Heart Case')

    await connect(true)
    expect(screen.getByText('CaseStudy: Heart Case')).toBeInTheDocument()
    expect(mockBuiltIn).toHaveBeenCalledTimes(1)
  })

  it('says so offline when none are saved', async () => {
    onLine.mockReturnValue(false)
    await open()

    expect(screen.getByRole('status')).toHaveTextContent(
      'Case studies need an internet connection. None are saved on this device yet.'
    )
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
  })

  it.each([
    ['answers', () => new Response('{"title":"Late Case"}')],
    ['fails', () => new Response('{"message":"Too many."}', { status: 429 })],
    ['cannot be reached', () => new Response('{"error":"offline"}', { status: 503 })],
  ])('drops a new case that %s after a ready one was opened', async (_name, response) => {
    let finish!: (res: Response) => void
    mockFetch.mockReturnValue(new Promise((resolve) => { finish = resolve }))
    await open()
    await click('Start Case Study')
    expect(screen.getByText(/Opening a ready case stops waiting/)).toBeInTheDocument()

    await click('Heart Case')
    await act(async () => { finish(response()) })
    expect(screen.getByText('CaseStudy: Heart Case')).toBeInTheDocument()

    await click('Another')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByText('Start Case Study')).toBeEnabled()
  })

  it('drops a network error that arrives after a ready case was opened', async () => {
    let fail!: (err: Error) => void
    mockFetch.mockReturnValue(new Promise((_, reject) => { fail = reject }))
    await open()
    await click('Start Case Study')
    await click('Heart Case')
    await act(async () => { fail(new TypeError('Failed to fetch')) })
    await click('Another')

    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it.each([
    ['a network error', () => mockFetch.mockRejectedValue(new TypeError('Failed to fetch'))],
    ['the offline answer', () => mockFetch.mockResolvedValue(new Response('{"error":"offline"}', { status: 503 }))],
  ])('points at the ready cases after %s', async (_name, arrange) => {
    arrange()
    await open()

    await click('Start Case Study')

    expect(screen.getByRole('alert')).toHaveTextContent('You can still open a ready case above.')
  })

  it('keeps saying a case was not written, offline and back online, until something is started', async () => {
    let fail!: (err: Error) => void
    mockFetch.mockReturnValue(new Promise((_, reject) => { fail = reject }))
    await open()
    await click('Start Case Study')
    await connect(false)
    await act(async () => { fail(new TypeError('Failed to fetch')) })
    expect(screen.getByRole('alert')).toHaveTextContent("your new case wasn't written")

    await connect(true)
    expect(screen.getByRole('alert')).toHaveTextContent("your new case wasn't written")

    await click('Heart Case')
    await click('Another')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it.each([
    ['loading fails', async () => {
      mockBuiltIn.mockImplementation(() => {
        save()
        return Promise.resolve(new Response('', { status: 500 }))
      })
      await open()
    }],
    ['the page goes offline', async () => {
      mockBuiltIn.mockReturnValue(new Promise(() => {}))
      await open()
      save()
      await connect(false)
    }],
  ])('reads the cases saved since it opened when %s', async (_name, arrange) => {
    await arrange()

    expect(row('Heart Case')).toBeInTheDocument()
    expect(screen.queryByText(/None are saved/)).not.toBeInTheDocument()
  })

  it('shows the error for a written case while offline too', async () => {
    mockFetch.mockResolvedValue(new Response('{"message":"Too many."}', { status: 429 }))
    await open()
    await click('Start Case Study')
    await connect(false)

    expect(screen.getByRole('alert')).toHaveTextContent('Too many.')
  })

  it.each([
    ['nothing is ready', () => mockFetch.mockRejectedValue(new TypeError('Failed to fetch')), []],
    ['the server answered', () => mockFetch.mockResolvedValue(new Response('{"error":"busy"}', { status: 503 })), ready],
  ])('shows the usual error when %s', async (_name, arrange, cases) => {
    mockBuiltIn.mockImplementation(listOf(cases))
    arrange()
    await open()

    await click('Start Case Study')

    expect(screen.getByRole('alert')).toHaveTextContent('Could not generate case study')
  })

  it('focuses the topic picker after a written case', async () => {
    mockFetch.mockResolvedValue(new Response('{"title":"New Case"}'))
    await open()
    await click('Heart Case')
    await click('Another')
    await click('Start Case Study')
    await click('Another')

    expect(screen.getByRole('combobox')).toHaveFocus()
  })
})

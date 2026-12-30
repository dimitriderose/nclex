import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { VoiceAssistant } from '../../components/VoiceAssistant'
import type { GeneratedQuestion } from '../../types/content'
import type { AnswerResult } from '../../components/QuestionCard'

vi.mock('../../components/VoiceAssistant.css', () => ({}))

const speech = {
  isListening: false, transcript: 'What am I weak on?', error: null, isSupported: true, endCount: 0,
  startListening: vi.fn(), stopListening: vi.fn(), cancelListening: vi.fn(), resetTranscript: vi.fn(),
}
const speak = vi.fn()
const stopSpeaking = vi.fn()
vi.mock('../../hooks/useSpeechRecognition', () => ({
  useSpeechRecognition: () => speech,
  speak: (...args: unknown[]) => speak(...args),
  stopSpeaking: () => stopSpeaking(),
}))

const practice = { kind: 'PRACTICE', title: 'Practice Pharmacology', detail: '12 of 20 right so far', url: '/?topic=Pharmacology' }
const video = { kind: 'VIDEO', title: 'Video: digoxin', detail: 'Search on YouTube', url: 'https://www.youtube.com/results?search_query=digoxin' }
const chapter = { kind: 'CHAPTER', title: 'Chapter 4', detail: 'Cardiac drugs', url: '/library' }

const question: GeneratedQuestion = {
  id: 'q1', type: 'mc', stem: 'Which drug?', options: [{ id: 'A', text: 'Digoxin', isCorrect: true }],
  rationale: 'Because.', ncjmmStep: 'take_action', ncjmmValidated: true, topic: 'Pharmacological Therapies',
  difficulty: 'medium', source: 'OpenStax', sourceKey: 'k', createdAt: '2026-01-01T00:00:00Z',
}
const result = {
  questionId: 'q1', correct: true, selectedIds: ['A'], topic: question.topic, ncjmmStep: 'take_action',
} as unknown as AnswerResult

const fetchMock = vi.fn()
const serve = (suggestions?: unknown) => fetchMock.mockResolvedValue({
  ok: true, status: 200, json: () => Promise.resolve({ answer: 'Here you go.', suggestions }),
})
const sent = () => JSON.parse(fetchMock.mock.calls[0][1].body)
const send = () => act(async () => { fireEvent.click(screen.getByText('Send')) })
const links = () => screen.queryAllByRole('link')

function Where() {
  const location = useLocation()
  return <div data-testid="where">{location.pathname + location.search}</div>
}
const inRouter = (ui: React.ReactElement) => (
  <MemoryRouter initialEntries={['/voice']}>
    <Routes>
      <Route path="/voice" element={ui} />
      <Route path="*" element={<Where />} />
    </Routes>
  </MemoryRouter>
)

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  vi.stubGlobal('fetch', fetchMock)
  serve([])
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('Voice answer length', () => {
  const short = () => screen.getByRole('radio', { name: 'Short answers' })
  const full = () => screen.getByRole('radio', { name: 'Full answers' })

  it('is short by default, and sends it with the time zone', async () => {
    render(<VoiceAssistant />)
    expect(screen.getByRole('radiogroup', { name: 'Answer length' })).toBeInTheDocument()
    expect(short()).toBeChecked()
    await send()
    expect(sent()).toMatchObject({
      answerLength: 'short', timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    })
  })

  it('is sent and remembered when changed', async () => {
    const first = render(<VoiceAssistant />)
    fireEvent.click(full())
    await send()
    expect(sent().answerLength).toBe('full')
    expect(localStorage.getItem('voice-answer-length')).toBe('full')
    first.unmount()
    render(<VoiceAssistant />)
    expect(full()).toBeChecked()
    fireEvent.click(short())
    expect(localStorage.getItem('voice-answer-length')).toBe('short')
  })

  it('treats an unknown saved value as short', () => {
    localStorage.setItem('voice-answer-length', 'huge')
    render(<VoiceAssistant />)
    expect(short()).toBeChecked()
  })

  it('works when storage fails', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked') })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full') })
    render(<VoiceAssistant />)
    expect(short()).toBeChecked()
    fireEvent.click(full())
    expect(full()).toBeChecked()
    await send()
    expect(sent().answerLength).toBe('full')
  })
})

describe('Voice empty state', () => {
  it('gives examples where there are no questions', () => {
    render(<VoiceAssistant isQuestionActive={false} />)
    expect(screen.getByText(/tap the mic/i)).toHaveTextContent('What am I weak on?')
    expect(screen.getByText(/tap the mic/i)).toHaveTextContent('What should I study today?')
  })

  it('leaves them out beside a question', () => {
    render(<VoiceAssistant question={question} />)
    expect(screen.queryByText(/weak on\?"/)).not.toBeInTheDocument()
  })
})

describe('Voice suggestions', () => {
  it('shows a card for each, in the app or on YouTube', async () => {
    serve([practice, video, chapter])
    render(inRouter(<VoiceAssistant />))
    await send()
    expect(links()).toHaveLength(3)
    expect(screen.getByRole('link', { name: /Practice Pharmacology.*12 of 20 right so far/ }))
      .toHaveAttribute('href', '/?topic=Pharmacology')
    const outside = screen.getByRole('link', { name: /Video: digoxin.*Opens in a new tab/ })
    expect(outside).toHaveAttribute('href', video.url)
    expect(outside).toHaveAttribute('target', '_blank')
    expect(outside).toHaveAttribute('rel', 'noopener noreferrer')
    expect(screen.getByRole('link', { name: /Chapter 4/ })).toHaveAttribute('href', '/library')
  })

  it.each([
    ['missing', undefined],
    ['not a list', { ...practice }],
    ['text', 'practice'],
    ['empty entries', [null, 1, 'x', {}]],
    ['no title', [{ ...practice, title: '' }]],
    ['no detail', [{ ...practice, detail: undefined }]],
    ['no url', [{ ...practice, url: 5 }]],
    ['an unknown kind', [{ ...practice, kind: 'OTHER' }]],
    ['another site', [{ ...practice, url: 'https://evil.example/' }]],
    ['a script', [{ ...practice, url: 'javascript:alert(1)' }]],
    ['a relative path', [{ ...chapter, url: 'library' }]],
    ['a protocol-relative url', [{ ...practice, url: '//evil.example' }]],
    ['a backslash', [{ ...practice, url: '/\\evil.example' }]],
    ['a hidden tab', [{ ...chapter, url: '/\t/evil.example' }]],
    ['a video elsewhere', [{ ...video, url: 'https://www.youtube.com.evil.example/' }]],
    ['an insecure video', [{ ...video, url: 'http://www.youtube.com/x' }]],
    ['an in-app video', [{ ...video, url: '/library' }]],
  ])('shows the reply and no card for %s', async (_name, suggestions) => {
    serve(suggestions)
    render(inRouter(<VoiceAssistant />))
    await send()
    expect(screen.getByText('Here you go.')).toBeInTheDocument()
    expect(links()).toHaveLength(0)
  })

  it('shows none while the question is unanswered, nor after submitting', async () => {
    serve([practice, video])
    const view = render(inRouter(<VoiceAssistant question={question} />))
    await send()
    expect(screen.getByText('Here you go.')).toBeInTheDocument()
    expect(links()).toHaveLength(0)
    view.rerender(inRouter(<VoiceAssistant question={question} result={result} />))
    expect(links()).toHaveLength(0)
  })

  it('shows none for an active question without one on screen', async () => {
    serve([practice])
    render(inRouter(<VoiceAssistant isQuestionActive={true} />))
    await send()
    expect(links()).toHaveLength(0)
  })

  it('shows them after submitting, and hides them if the question is unanswered again', async () => {
    serve([practice])
    const view = render(inRouter(<VoiceAssistant question={question} result={result} />))
    await send()
    expect(links()).toHaveLength(1)
    view.rerender(inRouter(<VoiceAssistant question={question} />))
    expect(links()).toHaveLength(0)
  })

  it.each([['Practice Pharmacology', practice], ['Video: digoxin', video]])(
    'stops speech, the mic and hands-free on opening %s',
    async (title, suggestion) => {
      serve([suggestion])
      render(inRouter(<VoiceAssistant />))
      fireEvent.click(screen.getByRole('checkbox'))
      await send()
      stopSpeaking.mockClear()
      speech.cancelListening.mockClear()
      fireEvent.click(screen.getByRole('link', { name: new RegExp(title) }))
      expect(stopSpeaking).toHaveBeenCalled()
      expect(speech.cancelListening).toHaveBeenCalled()
      if (suggestion.kind === 'VIDEO') expect(screen.getByRole('checkbox')).not.toBeChecked()
      else expect(screen.getByTestId('where')).toHaveTextContent('/?topic=Pharmacology')
    },
  )

  it('does not read a reply that arrives after a card was opened', async () => {
    serve([video])
    render(inRouter(<VoiceAssistant />))
    await send()
    let arrive: (value: unknown) => void = () => {}
    fetchMock.mockReturnValue(new Promise((resolve) => { arrive = resolve }))
    await send()
    fireEvent.click(screen.getByRole('link'))
    speak.mockClear()
    await act(async () => { arrive({ ok: true, json: () => Promise.resolve({ answer: 'Late reply.' }) }) })
    expect(screen.getByText('Late reply.')).toBeInTheDocument()
    expect(speak).not.toHaveBeenCalled()
  })
})

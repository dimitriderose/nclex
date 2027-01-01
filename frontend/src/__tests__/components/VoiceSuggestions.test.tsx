import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { VoiceAssistant } from '../../components/VoiceAssistant'
import type { GeneratedQuestion } from '../../types/content'
import type { AnswerResult } from '../../components/QuestionCard'

vi.mock('../../components/VoiceAssistant.css', () => ({}))
vi.mock('../../components/ChapterDrawer.css', () => ({}))
vi.mock('../../components/ChapterReader', () => ({
  ChapterReader: ({ bookKey, href, action }: { bookKey: string; href: string; action: React.ReactNode }) => (
    <div>Reading {bookKey}/{href}{action}</div>
  ),
}))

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
  unlockDeviceVoice: () => {},
}))

const practice = { kind: 'PRACTICE', title: 'Practice Pharmacology', detail: '12 of 20 right so far', url: '/?topic=Pharmacology' }
const video = { kind: 'VIDEO', title: 'Video: digoxin', detail: 'Search on YouTube', url: 'https://www.youtube.com/results?search_query=digoxin' }
const section = { bookKey: 'pharmacology', bookTitle: 'Nursing Pharmacology', title: '6.7 Cardiac Glycosides', href: 'c.xhtml' }
const chapter = {
  kind: 'CHAPTER', title: 'Read: 6.7 Cardiac Glycosides', detail: 'OpenRN Nursing Pharmacology',
  url: '/library?book=pharmacology&chapter=c.xhtml', chapter: section,
}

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
// The list of natural voices is also asked for.
const sent = () => JSON.parse(fetchMock.mock.calls.find(([url]) => url === '/api/voice/ask')![1].body)
const send = () => act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Send' })) })
const openSettings = () => fireEvent.click(screen.getByRole('button', { name: 'Voice settings' }))
/** Starts a conversation, with nothing heard yet, and puts a question in the box. */
const talkAndType = () => {
  speech.transcript = ''
  fireEvent.click(screen.getByRole('button', { name: 'Start talking' }))
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'What am I weak on?' } })
}
const talking = () => screen.queryByRole('button', { name: 'End conversation' })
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
  speech.transcript = 'What am I weak on?'
  vi.stubGlobal('fetch', fetchMock)
  serve([])
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('Voice answer length', () => {
  const short = () => screen.getByRole('radio', { name: /^Short/ })
  const full = () => screen.getByRole('radio', { name: /^Full/ })

  it('is short by default, and sends it with the time zone', async () => {
    render(<VoiceAssistant />)
    openSettings()
    expect(screen.getByRole('radiogroup', { name: 'Answer length' })).toBeInTheDocument()
    expect(short()).toBeChecked()
    await send()
    expect(sent()).toMatchObject({
      answerLength: 'short', timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    })
  })

  it('is sent and remembered when changed', async () => {
    const first = render(<VoiceAssistant />)
    openSettings()
    fireEvent.click(full())
    await send()
    expect(sent().answerLength).toBe('full')
    expect(localStorage.getItem('voice-answer-length')).toBe('full')
    first.unmount()
    render(<VoiceAssistant />)
    openSettings()
    expect(full()).toBeChecked()
    fireEvent.click(short())
    expect(localStorage.getItem('voice-answer-length')).toBe('short')
  })

  it('treats an unknown saved value as short', () => {
    localStorage.setItem('voice-answer-length', 'huge')
    render(<VoiceAssistant />)
    openSettings()
    expect(short()).toBeChecked()
  })

  it('works when storage fails', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked') })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full') })
    render(<VoiceAssistant />)
    openSettings()
    expect(short()).toBeChecked()
    fireEvent.click(full())
    expect(full()).toBeChecked()
    await send()
    expect(sent().answerLength).toBe('full')
  })
})

describe('Voice empty state', () => {
  it('offers questions to ask where there are none on screen', async () => {
    render(<VoiceAssistant isQuestionActive={false} />)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'What should I study today?' })) })
    expect(sent().question).toBe('What should I study today?')
    expect(screen.queryByRole('button', { name: 'What am I weak on?' })).not.toBeInTheDocument()
  })

  it('leaves them out beside a question', () => {
    render(<VoiceAssistant question={question} />)
    expect(screen.queryByRole('button', { name: /weak on/ })).not.toBeInTheDocument()
  })
})

describe('Voice suggestions', () => {
  it('shows a card for each, in the app or on YouTube', async () => {
    serve([practice, video, chapter])
    render(inRouter(<VoiceAssistant />))
    await send()
    expect(links()).toHaveLength(2)
    expect(screen.getByRole('button', { name: /Read: 6\.7 Cardiac Glycosides.*OpenRN Nursing Pharmacology/ }))
      .toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Practice Pharmacology.*12 of 20 right so far/ }))
      .toHaveAttribute('href', '/?topic=Pharmacology')
    const outside = screen.getByRole('link', { name: /Video: digoxin.*Opens in a new tab/ })
    expect(outside).toHaveAttribute('href', video.url)
    expect(outside).toHaveAttribute('target', '_blank')
    expect(outside).toHaveAttribute('rel', 'noopener noreferrer')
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
    ['a relative path', [{ ...practice, url: 'library' }]],
    ['a protocol-relative url', [{ ...practice, url: '//evil.example' }]],
    ['a backslash', [{ ...practice, url: '/\\evil.example' }]],
    ['a hidden tab', [{ ...practice, url: '/\t/evil.example' }]],
    ['a chapter card without its chapter', [{ ...chapter, chapter: undefined }]],
    ['a null chapter', [{ ...chapter, chapter: null }]],
    ['a chapter with no book', [{ ...chapter, chapter: { ...section, bookKey: undefined } }]],
    ['a chapter with no book title', [{ ...chapter, chapter: { ...section, bookTitle: 3 } }]],
    ['a chapter with no title', [{ ...chapter, chapter: { ...section, title: undefined } }]],
    ['a chapter file elsewhere', [{ ...chapter, chapter: { ...section, href: '../c.xhtml' } }]],
    ['a video elsewhere', [{ ...video, url: 'https://www.youtube.com.evil.example/' }]],
    ['an insecure video', [{ ...video, url: 'http://www.youtube.com/x' }]],
    ['an in-app video', [{ ...video, url: '/library' }]],
  ])('shows the reply and no card for %s', async (_name, suggestions) => {
    serve(suggestions)
    render(inRouter(<VoiceAssistant />))
    await send()
    expect(screen.getByText('Here you go.')).toBeInTheDocument()
    expect(links()).toHaveLength(0)
    expect(screen.queryByRole('button', { name: /Read: / })).not.toBeInTheDocument()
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
    'stops speech, the mic and the conversation on opening %s',
    async (title, suggestion) => {
      serve([suggestion])
      render(inRouter(<VoiceAssistant />))
      talkAndType()
      await send()
      expect(talking()).toBeInTheDocument()
      stopSpeaking.mockClear()
      speech.cancelListening.mockClear()
      fireEvent.click(screen.getByRole('link', { name: new RegExp(title) }))
      expect(stopSpeaking).toHaveBeenCalled()
      expect(speech.cancelListening).toHaveBeenCalled()
      if (suggestion.kind === 'VIDEO') expect(talking()).not.toBeInTheDocument()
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

describe('Voice chapter suggestions', () => {
  const card = () => screen.getByRole('button', { name: /Read: 6\.7/ })
  const drawer = () => screen.queryByRole('dialog', { name: 'Textbook: 6.7 Cardiac Glycosides' })

  it('opens the chapter beside the conversation, and keeps it on closing', async () => {
    serve([chapter])
    render(inRouter(<VoiceAssistant />))
    talkAndType()
    await send()
    stopSpeaking.mockClear()
    speech.cancelListening.mockClear()
    fireEvent.click(card())
    expect(drawer()).toHaveTextContent('Reading pharmacology/c.xhtml')
    expect(stopSpeaking).toHaveBeenCalled()
    expect(speech.cancelListening).toHaveBeenCalled()
    expect(talking()).not.toBeInTheDocument()
    expect(screen.getByText('Here you go.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Close textbook' }))
    expect(drawer()).not.toBeInTheDocument()
    expect(screen.getByText('Here you go.')).toBeInTheDocument()
    expect(card()).toBeInTheDocument()
  })

  it('starts over when another chapter is chosen', async () => {
    const other = { ...chapter, title: 'Read: 5.6 Falls', chapter: { ...section, title: '5.6 Falls', href: 'f.xhtml' } }
    serve([chapter, other])
    render(inRouter(<VoiceAssistant />))
    await send()
    fireEvent.click(card())
    fireEvent.click(screen.getByRole('button', { name: /Read: 5\.6/ }))
    expect(screen.getByRole('dialog', { name: 'Textbook: 5.6 Falls' })).toHaveTextContent('pharmacology/f.xhtml')
  })

  it.each([
    ['the next question', <VoiceAssistant question={{ ...question, id: 'q2' }} />],
    ['the next question loading', <VoiceAssistant question={null} />],
    ['the question unanswered again', <VoiceAssistant question={question} />],
    ['Voice out of sight', <VoiceAssistant question={question} result={result} active={false} />],
  ])('closes the chapter for %s', async (_name, next) => {
    serve([chapter])
    const view = render(inRouter(<VoiceAssistant question={question} result={result} />))
    await send()
    fireEvent.click(card())
    expect(drawer()).toBeInTheDocument()
    view.rerender(inRouter(next))
    expect(drawer()).not.toBeInTheDocument()
  })
})

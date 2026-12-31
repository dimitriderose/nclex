import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { useRef, useState } from 'react'
import { render, screen, fireEvent, act, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import App from '../../App'
import { QuestionCard } from '../../components/QuestionCard'
import type { AnswerResult, QuestionCardHandle } from '../../components/QuestionCard'
import { QuestionVoice } from '../../components/QuestionVoice'
import { VoiceAssistant } from '../../components/VoiceAssistant'
import { VoicePage } from '../../pages/VoicePage'
import { PracticePage } from '../../pages/PracticePage'
import { ReviewQueue } from '../../components/ReviewQueue'
import { loadReviewFlags } from '../../services/review-store'
import { questionService } from '../../services/question-service'
import type { GeneratedQuestion } from '../../types/content'

vi.mock('../../services/question-service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/question-service')>()
  return {
    questionService: Object.assign(actual.questionService, {
      generate: vi.fn(),
      generateBatch: vi.fn(),
      recordAttempt: vi.fn(),
      getSubtopics: vi.fn(() => Promise.resolve([])),
    }),
  }
})

vi.mock('../../services/review-store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/review-store')>()),
  loadReviewFlags: vi.fn(),
}))

const question: GeneratedQuestion = {
  id: 'q1',
  type: 'mc',
  stem: 'First stem?',
  options: [
    { id: 'A', text: 'Furosemide', isCorrect: false },
    { id: 'B', text: 'Digoxin', isCorrect: true },
    { id: 'C', text: 'Aspirin', isCorrect: false },
  ],
  rationale: 'The apical pulse is low.',
  ncjmmStep: 'take_action',
  ncjmmValidated: true,
  topic: 'Pharmacological Therapies',
  difficulty: 'medium',
  source: 'OpenStax',
  sourceKey: 'k',
  createdAt: '2026-01-01T00:00:00Z',
}
const sata: GeneratedQuestion = {
  ...question,
  type: 'sata',
  options: question.options.map((o) => ({ ...o, isCorrect: o.id !== 'A' })),
}
const dosage: GeneratedQuestion = {
  ...question,
  type: 'dosage',
  options: [],
  calculation: { formula: 'D/H', correctAnswer: 5, unit: 'mL' },
}

let mics: any[] = []
let spoken: any[] = []
const fetchMock = vi.fn()
// The audio context is made once and kept, so this is shared by every test.
const resume = vi.fn(() => Promise.resolve())

const reply = (body: unknown) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) })

beforeEach(() => {
  localStorage.clear()
  mics = []
  spoken = []
  fetchMock.mockReset().mockImplementation(() => reply({ answer: 'Think about the pulse.' }))
  vi.stubGlobal('fetch', fetchMock)
  vi.stubGlobal('AudioContext', vi.fn(() => ({ resume })))
  vi.stubGlobal('SpeechRecognition', vi.fn(() => {
    const mic = { start: vi.fn(), stop: vi.fn(), abort: vi.fn() }
    mics.push(mic)
    return mic
  }))
  vi.stubGlobal('speechSynthesis', { speak: vi.fn((u) => spoken.push(u)), cancel: vi.fn() })
  vi.stubGlobal('SpeechSynthesisUtterance', vi.fn((text: string) => ({ text })))
  vi.mocked(questionService.generate).mockResolvedValue(question)
  vi.mocked(questionService.generateBatch).mockResolvedValue([])
  vi.mocked(questionService.recordAttempt).mockResolvedValue(undefined as never)
})

afterEach(() => vi.unstubAllGlobals())

const mic = () => mics[mics.length - 1]
const said = () => spoken.map((u) => u.text).join(' ')
const box = () => screen.getByRole('textbox', { name: 'Type a question' })
const sendButton = () => screen.getByRole('button', { name: 'Send' })
const asked = () => fetchMock.mock.calls.filter(([url]) => url === '/api/voice/ask').map(([, init]) => JSON.parse(init.body).question)
const click = async (element: HTMLElement) => { await act(async () => { fireEvent.click(element) }) }
const type = (text: string) => fireEvent.change(box(), { target: { value: text } })
const hear = (transcript: string) => act(async () => {
  mic().onstart()
  mic().onresult({ results: [[{ transcript }]] })
})
async function finishSpeaking() {
  const last = spoken[spoken.length - 1]
  spoken = []
  await act(async () => { last.onend() })
}

/** Card and Voice wired as the pages wire them. */
function Practice({ q = question, next, loadError }: {
  q?: GeneratedQuestion | null
  next?: () => void
  loadError?: { message: string }
}) {
  const [result, setResult] = useState<AnswerResult | null>(null)
  const card = useRef<QuestionCardHandle>(null)
  return (
    <>
      {q && <QuestionCard question={q} onAnswer={setResult} voiceRef={card} allowFlag={false} />}
      <QuestionVoice question={q} questionNumber={4} result={result} card={card} onNext={next} loadError={loadError} />
    </>
  )
}

const view = () => screen.getByRole('dialog', { name: /Question 4/ })
const inView = () => within(view())
const option = (name: string) => inView().getByRole('button', { name: new RegExp(name) })
const submitted = () => !screen.queryByRole('button', { name: 'Submit Answer' })
async function handsFree(props: Parameters<typeof Practice>[0] = {}) {
  const rendered = render(<Practice {...props} />)
  await click(screen.getByRole('button', { name: 'Voice' }))
  await click(screen.getByRole('checkbox'))
  return rendered
}

describe('typing to Voice', () => {
  it('asks what was typed, by the button or Enter, and speaks the reply', async () => {
    render(<VoiceAssistant />)
    expect(sendButton()).toBeDisabled()
    type('what is digoxin')
    await click(sendButton())
    expect(box()).toHaveValue('')
    expect(said()).toContain('Think about the pulse.')

    type('and furosemide')
    fireEvent.keyDown(box(), { key: 'Enter', shiftKey: true })
    expect(box()).toHaveValue('and furosemide')
    await act(async () => { fireEvent.keyDown(box(), { key: 'Enter' }) })
    expect(asked()).toEqual(['what is digoxin', 'and furosemide'])
  })

  it('works with no speech recognition', async () => {
    vi.stubGlobal('SpeechRecognition', undefined)
    render(<VoiceAssistant />)
    expect(screen.getByText(/Web Speech API support/)).toHaveTextContent('Type your question instead.')
    expect(screen.queryByRole('button', { name: 'Tap to talk' })).not.toBeInTheDocument()
    type('what is digoxin')
    await click(sendButton())
    expect(screen.getByText('Think about the pulse.')).toBeInTheDocument()
  })

  it('works after the microphone is refused', async () => {
    render(<VoiceAssistant />)
    await click(screen.getByRole('button', { name: 'Tap to talk' }))
    await act(async () => { mic().onerror({ error: 'not-allowed' }) })
    expect(screen.getByRole('alert')).toHaveTextContent('not-allowed')
    type('what is digoxin')
    await click(sendButton())
    expect(asked()).toEqual(['what is digoxin'])
  })

  it('runs commands, and keeps typed words while a reply is on its way', async () => {
    render(<Practice />)
    await click(screen.getByRole('button', { name: 'Voice' }))
    type('b')
    await click(sendButton())
    expect(screen.getByText('B. Digoxin. Submit?')).toBeInTheDocument()
    expect(asked()).toEqual([])

    fetchMock.mockReturnValue(new Promise(() => {}))
    type('a hint')
    await click(sendButton())
    type('another')
    expect(sendButton()).toBeDisabled()
    await act(async () => { fireEvent.keyDown(box(), { key: 'Enter' }) })
    expect(box()).toHaveValue('another')
  })

  it('shows the heard words in the box, where editing them closes the mic', async () => {
    render(<VoiceAssistant />)
    type('left over')
    await click(screen.getByRole('button', { name: 'Tap to talk' }))
    expect(box()).toHaveValue('')
    await hear('what is the joxin')
    expect(box()).toHaveValue('what is the joxin')
    expect(screen.getByRole('button', { name: 'Stop listening' })).toBeInTheDocument()

    type('what is digoxin')
    expect(mic().abort).toHaveBeenCalled()
    await click(sendButton())
    expect(asked()).toEqual(['what is digoxin'])
  })

  it('stops what is being said when something is sent', async () => {
    render(<VoiceAssistant />)
    type('one')
    await click(sendButton())
    const cancels = vi.mocked(window.speechSynthesis.cancel).mock.calls.length
    fetchMock.mockReturnValue(new Promise(() => {}))
    type('two')
    await click(sendButton())
    expect(vi.mocked(window.speechSynthesis.cancel).mock.calls.length).toBeGreaterThan(cancels)
    expect(screen.queryByRole('button', { name: 'Stop speaking' })).not.toBeInTheDocument()
  })
})

describe('typing while hands-free', () => {
  async function typingWhileSpeaking() {
    render(<VoiceAssistant />)
    await click(screen.getByRole('button', { name: 'Voice settings' }))
    await click(screen.getByRole('checkbox'))
    await click(screen.getByRole('button', { name: 'Close' }))
    type('one')
    await click(sendButton())
    type('half typed')
    const opened = mics.length
    await finishSpeaking()
    expect(mics).toHaveLength(opened)
    expect(box()).toHaveValue('half typed')
    return opened
  }

  it('leaves the mic shut while there is a draft, and opens it once it is cleared', async () => {
    const opened = await typingWhileSpeaking()
    type('')
    expect(mics).toHaveLength(opened + 1)
  })

  it('listens again after the reply to a sent draft', async () => {
    const opened = await typingWhileSpeaking()
    await click(sendButton())
    await finishSpeaking()
    expect(mics).toHaveLength(opened + 1)
  })
})

describe('Voice settings', () => {
  const opener = () => screen.getByRole('button', { name: 'Voice settings' })

  it('takes the focus, keeps it, and gives it back on Escape, Close or a tap outside', async () => {
    render(<VoiceAssistant />)
    await click(opener())
    const dialog = screen.getByRole('dialog', { name: 'Voice settings' })
    expect(dialog).toHaveFocus()
    expect(dialog).toHaveAttribute('aria-modal', 'true')

    const close = within(dialog).getByRole('button', { name: 'Close' })
    const last = within(dialog).getByRole('checkbox')
    fireEvent.keyDown(dialog, { key: 'Tab' })
    expect(close).toHaveFocus()
    fireEvent.keyDown(close, { key: 'Tab', shiftKey: true })
    expect(last).toHaveFocus()
    fireEvent.keyDown(last, { key: 'Tab' })
    expect(close).toHaveFocus()
    act(() => box().focus())
    expect(dialog).toHaveFocus()

    fireEvent.keyDown(dialog, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(opener()).toHaveFocus()

    await click(opener())
    await click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    await click(opener())
    await click(screen.getByRole('dialog'))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    await click(screen.getByRole('dialog').parentElement!)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('tabs past radios that are not chosen and voices that are folded away', async () => {
    vi.stubGlobal('speechSynthesis', {
      speak: vi.fn(), cancel: vi.fn(),
      getVoices: () => ['Zira', 'David'].map((name) => ({ name, voiceURI: name, lang: 'en-US', localService: true })),
    })
    render(<VoiceAssistant question={question} />)
    await click(opener())
    await click(screen.getByRole('button', { name: 'Voices on this device' }))
    const length = screen.getByRole('radio', { name: /^Short/ })
    act(() => length.focus())
    fireEvent.keyDown(length, { key: 'Tab' })
    expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus()
  })

  it('leaves the hands-free switch out beside a question, and closes when out of sight', async () => {
    const view = render(<VoiceAssistant question={question} />)
    await click(opener())
    expect(within(screen.getByRole('dialog')).queryByRole('checkbox')).not.toBeInTheDocument()
    view.rerender(<VoiceAssistant question={question} active={false} />)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('turns conversation hands-free off from the screen too', async () => {
    render(<VoiceAssistant />)
    await click(opener())
    await click(screen.getByRole('checkbox'))
    await click(screen.getByRole('button', { name: 'Close' }))
    await click(screen.getByRole('button', { name: 'Turn off' }))
    expect(screen.queryByText('Hands-free is on.')).not.toBeInTheDocument()
  })
})

const PRIVACY =
  'Your browser may send your voice to its maker to turn it into text. ' +
  'Your words and a summary of your progress go to Claude, an AI made by Anthropic.'

describe('the privacy note', () => {
  it.each([['in the question panel', true], ['on the full screen', false]])(
    'is shown %s before a conversation starts',
    (_, inPractice) => {
      render(<MemoryRouter><VoiceAssistant isQuestionActive={inPractice} question={inPractice ? question : undefined} /></MemoryRouter>)
      expect(screen.getByText(PRIVACY)).toHaveClass('voice-privacy')
    },
  )
})

describe('the Voice panel', () => {
  it('closes from inside, giving the focus to the Voice button', async () => {
    render(<Practice />)
    const toggle = screen.getByRole('button', { name: 'Voice' })
    await click(toggle)
    await click(screen.getByRole('button', { name: 'Close Voice' }))
    expect(screen.queryByRole('region', { name: 'Voice assistant' })).not.toBeInTheDocument()
    expect(toggle).toHaveFocus()
  })

  it('is marked while out of sight, so that no room is made for it', () => {
    const { container } = render(<QuestionVoice question={question} active={false} />)
    expect(container.firstChild).toHaveClass('question-voice', 'off')
  })
})

describe('hands-free practice', () => {
  it('covers the screen with the question, leaving the card there, until Exit', async () => {
    await handsFree()
    expect(inView().getByRole('heading', { name: 'Question 4, Pharmacological Therapies' })).toBeInTheDocument()
    expect(inView().getByText('First stem?')).toBeInTheDocument()
    expect(document.querySelector('.question-card')).toBeInTheDocument()
    expect(view().textContent).not.toMatch(/apical|Right answer/)
    await click(inView().getByRole('button', { name: 'Exit' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('checkbox')).not.toBeChecked()
  })

  it('leaves on Escape', async () => {
    await handsFree()
    fireEvent.keyDown(view(), { key: 'Escape' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('says whether it is speaking, listening, thinking or your turn', async () => {
    await handsFree()
    const status = () => inView().getByRole('status').textContent
    expect(status()).toBe('Speaking')
    await click(inView().getByRole('button', { name: 'Stop speaking' }))
    expect(status()).toBe('Listening')
    await act(async () => { mic().onerror({ error: 'network' }) })
    expect(status()).toBe('Your turn')
    expect(inView().getByRole('alert')).toHaveTextContent('network')
    await click(inView().getByRole('button', { name: 'Tap to talk' }))
    expect(status()).toBe('Listening')

    fetchMock.mockReturnValue(new Promise(() => {}))
    await hear('a hint')
    expect(inView().getByText('“a hint”')).toBeInTheDocument()
    await act(() => new Promise((resolve) => setTimeout(resolve, 2100)))
    expect(status()).toBe('Thinking')
    expect(inView().getByText('“a hint”')).toBeInTheDocument()
  })

  it('asks about a tapped option, and submits it', async () => {
    await handsFree()
    await click(option('Digoxin'))
    expect(option('Digoxin')).toHaveAttribute('aria-pressed', 'true')
    expect(said()).toContain('B. Digoxin. Submit?')
    expect(inView().getByText('You chose B. Say “yes” to submit, or say another letter.')).toBeInTheDocument()
    expect(submitted()).toBe(false)

    await click(inView().getByRole('button', { name: 'Submit answer' }))
    expect(submitted()).toBe(true)
    expect(inView().getByRole('heading', { name: 'Correct' })).toBeInTheDocument()
    expect(option('Digoxin')).toHaveTextContent('You picked')
    expect(option('Digoxin')).toBeDisabled()
    expect(inView().getByText('The apical pulse is low.')).toBeInTheDocument()
    expect(inView().getByText('Exit to grade yourself and move on.')).toBeInTheDocument()
  })

  it('clears what was said before the result, and does not repeat an explanation below it', async () => {
    const footer = () => view().querySelector('.hf-said')
    const answered = await handsFree()
    await click(option('Digoxin'))
    expect(footer()).toHaveTextContent('Say “yes” to submit')
    await click(inView().getByRole('button', { name: 'Submit answer' }))
    expect(footer()).toBeNull()
    await click(inView().getByRole('button', { name: 'Wait' }))
    expect(footer()).toHaveTextContent('OK. Take your time.')
    answered.unmount()

    await handsFree()
    for (const words of ['I give up', 'give up']) {
      await finishSpeaking()
      await hear(words)
      await act(() => new Promise((resolve) => setTimeout(resolve, 2100)))
    }
    expect(submitted()).toBe(true)
    expect(footer()).toBeNull()
  }, 10_000)

  it('keeps an option tapped during a request for after the reply, where yes submits it', async () => {
    let answer: (value: unknown) => void = () => {}
    fetchMock.mockReturnValue(new Promise((resolve) => { answer = resolve }))
    await handsFree()
    await finishSpeaking()
    await hear('a hint')
    await act(() => new Promise((resolve) => setTimeout(resolve, 2100)))
    spoken = []
    await click(option('Digoxin'))
    expect(option('Digoxin')).toHaveAttribute('aria-pressed', 'true')
    expect(spoken).toEqual([])

    await act(async () => { answer(await reply({ answer: 'Think about the pulse.' })) })
    expect(said()).toContain('Think about the pulse. B. Digoxin. Submit?')
    expect(inView().getByText(/You chose B\./)).toBeInTheDocument()
    while (spoken.length) await finishSpeaking()
    await hear('yes')
    await act(() => new Promise((resolve) => setTimeout(resolve, 2100)))
    expect(submitted()).toBe(true)
  }, 10_000)

  it('grades on Review without leaving, and reads the next question', async () => {
    const flag = (n: number) => ({
      id: `f${n}`, questionId: `q${n}`, category: 'WRONG', createdAt: '2026-01-01T00:00:00Z',
      question: { ...question, id: `q${n}`, stem: `Stem ${n}?` },
      nextReviewDate: '2026-01-01T00:00:00Z', easeFactor: 2.5, interval: 1, repetitions: 0,
    })
    vi.mocked(loadReviewFlags).mockResolvedValue({ flags: [flag(1), flag(2)] as never, savedAt: '2026-01-01T00:00:00Z' })
    render(<ReviewQueue />, { wrapper: MemoryRouter })
    await click(await screen.findByRole('button', { name: 'Voice' }))
    await click(screen.getByRole('checkbox'))
    const dialog = () => within(screen.getByRole('dialog'))
    expect(dialog().queryByRole('button', { name: 'Knew it' })).not.toBeInTheDocument()
    await click(dialog().getByRole('button', { name: /Digoxin/ }))
    await click(dialog().getByRole('button', { name: 'Submit answer' }))
    expect(dialog().queryByText(/Exit to grade/)).not.toBeInTheDocument()
    const grades = within(dialog().getByRole('group')).getAllByRole('button')
    expect(grades.map((b) => b.textContent)).toEqual(['Guessed', 'Hard', 'Knew it'])
    spoken = []
    await click(dialog().getByRole('button', { name: 'Knew it' }))
    expect(dialog().getByText('Stem 2?')).toBeInTheDocument()
    expect(said()).toContain('Stem 2?')
    expect(dialog().queryByRole('group')).not.toBeInTheDocument()
  })

  it('offers Next, not grades, hands-free after a missed Review question', async () => {
    const flag = (n: number) => ({
      id: `f${n}`, questionId: `q${n}`, category: 'WRONG', createdAt: '2026-01-01T00:00:00Z',
      question: { ...question, id: `q${n}`, stem: `Stem ${n}?` },
      nextReviewDate: '2026-01-01T00:00:00Z', easeFactor: 2.5, interval: 1, repetitions: 0,
    })
    vi.mocked(loadReviewFlags).mockResolvedValue({ flags: [flag(1), flag(2)] as never, savedAt: '2026-01-01T00:00:00Z' })
    render(<ReviewQueue />, { wrapper: MemoryRouter })
    await click(await screen.findByRole('button', { name: 'Voice' }))
    await click(screen.getByRole('checkbox'))
    const dialog = () => within(screen.getByRole('dialog'))
    await click(dialog().getByRole('button', { name: /Furosemide/ }))
    await click(dialog().getByRole('button', { name: 'Submit answer' }))
    expect(dialog().queryByRole('button', { name: /Guessed|Hard|Knew it/ })).not.toBeInTheDocument()
    expect(dialog().getByText("We'll bring this back soon.")).toBeInTheDocument()
    // Sent already, before Next.
    const reviews = () => fetchMock.mock.calls.map(([url]) => url).filter((url) => url.endsWith('/review'))
    expect(reviews()).toEqual(['/api/flags/f1/review'])
    spoken = []
    await click(dialog().getByRole('button', { name: 'Next' }))
    expect(dialog().getByText('Stem 2?')).toBeInTheDocument()
    expect(said()).toContain('Stem 2?')
    expect(reviews()).toHaveLength(1)
  })

  it('marks a wrong pick and the right answer, and moves on', async () => {
    const next = vi.fn()
    await handsFree({ next })
    await click(option('Furosemide'))
    await click(inView().getByRole('button', { name: 'Submit answer' }))
    expect(inView().getByRole('heading', { name: 'Not quite' })).toBeInTheDocument()
    expect(option('Furosemide')).toHaveTextContent('Wrong pick')
    expect(option('Digoxin')).toHaveTextContent('Right answer')
    await click(inView().getByRole('button', { name: 'Next question' }))
    expect(next).toHaveBeenCalled()
  })

  it('adds to and takes from a select-all answer by tapping', async () => {
    await handsFree({ q: sata })
    expect(inView().getByText('Select all that apply.')).toBeInTheDocument()
    await click(option('Digoxin'))
    await click(option('Aspirin'))
    expect(inView().getByText('You chose B, C. Say “yes” to submit, or add another letter.')).toBeInTheDocument()
    await click(option('Aspirin'))
    expect(option('Aspirin')).toHaveAttribute('aria-pressed', 'false')
    expect(option('Digoxin')).toHaveAttribute('aria-pressed', 'true')
  })

  it('takes a typed dose, and no spoken yes for one that was not read back', async () => {
    await handsFree({ q: dosage })
    const dose = () => inView().getByRole('spinbutton', { name: /Your answer/ })
    await finishSpeaking()
    await hear('4')
    await act(() => new Promise((resolve) => setTimeout(resolve, 2100)))
    expect(inView().getByText('You answered 4 mL. Say “yes” to submit, or say another number.')).toBeInTheDocument()
    fireEvent.change(dose(), { target: { value: '5' } })
    expect(dose()).toHaveValue(5)
    await finishSpeaking()
    await hear('yes')
    await act(() => new Promise((resolve) => setTimeout(resolve, 2100)))
    expect(submitted()).toBe(false)
    await click(inView().getByRole('button', { name: 'Submit answer' }))
    expect(inView().getByText('Correct answer: 5 mL')).toBeInTheDocument()
    expect(dose()).toHaveValue(5)
    expect(dose()).toBeDisabled()
  }, 10_000)

  it('takes a dose typed before anything was asked', async () => {
    await handsFree({ q: dosage })
    fireEvent.change(inView().getByRole('spinbutton'), { target: { value: '5' } })
    await click(inView().getByRole('button', { name: 'Submit answer' }))
    expect(inView().getByRole('heading', { name: 'Correct' })).toBeInTheDocument()
  })

  it('repeats and waits, as when asked aloud', async () => {
    await handsFree()
    await finishSpeaking()
    await click(inView().getByRole('button', { name: 'Repeat' }))
    expect(said()).toContain('First stem?')
    await click(inView().getByRole('button', { name: 'Wait' }))
    expect(inView().getByText('OK. Take your time.')).toBeInTheDocument()
    expect(inView().getByRole('status')).toHaveTextContent('Listening')
  })

  it('can be answered by tapping where the browser cannot listen', async () => {
    vi.stubGlobal('SpeechRecognition', undefined)
    await handsFree()
    await finishSpeaking()
    expect(inView().getByText("This browser can't listen. Tap an answer instead.")).toBeInTheDocument()
    expect(inView().queryByRole('button', { name: /Wait|Tap to talk/ })).not.toBeInTheDocument()
  })

  it('shows that the next question is loading, or why it did not', async () => {
    const next = vi.fn()
    const card = { q: null, next }
    const rendered = await handsFree()
    rendered.rerender(<Practice {...card} />)
    expect(inView().getByText('Loading the next question...')).toBeInTheDocument()
    expect(inView().getByRole('status')).toHaveTextContent('Loading')
    rendered.rerender(<Practice {...card} loadError={{ message: 'No connection.' }} />)
    expect(inView().getByText('No connection.', { selector: '.hf-stem' })).toBeInTheDocument()
    await click(inView().getByRole('button', { name: 'Try again' }))
    expect(next).toHaveBeenCalled()
  })
})

describe('Practice hands-free from the Voice screen', () => {
  it('turns audio on at the tap, and goes to Practice to start it', () => {
    render(<VoicePage />, { wrapper: MemoryRouter })
    const link = screen.getByRole('link', { name: /Practice hands-free/ })
    expect(link).toHaveAttribute('href', '/practice')
    resume.mockClear()
    fireEvent.click(link)
    expect(resume).toHaveBeenCalled()
  })

  it('brings a question by itself and reads it', async () => {
    render(<PracticePage handsFree />, { wrapper: MemoryRouter })
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)))
    expect(screen.getByRole('dialog', { name: 'Question 1, Pharmacological Therapies' })).toBeInTheDocument()
    expect(said()).toContain('First stem?')

    // Turned off, then the panel opened again: it stays off.
    await click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Exit' }))
    await click(screen.getByRole('button', { name: 'Close Voice' }))
    await click(screen.getByRole('button', { name: 'Voice' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('stays off after "‹ Questions"', async () => {
    render(<PracticePage handsFree />, { wrapper: MemoryRouter })
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)))
    await click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Exit' }))

    await click(screen.getByRole('button', { name: 'Questions' }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'New Question' })).toHaveFocus()
  })

  it('is started by the link, once', async () => {
    fetchMock.mockImplementation((url: string) => String(url).includes('/api/auth/me')
      ? reply({ authenticated: true, userId: 'u', email: 'a@b.c', role: 'USER' })
      : reply({ voices: [] }))
    render(<MemoryRouter initialEntries={['/voice']}><App /></MemoryRouter>)
    await click(await screen.findByRole('link', { name: /Practice hands-free/ }))
    expect(await screen.findByRole('dialog', { name: /Question 1/ })).toBeInTheDocument()
  })
})

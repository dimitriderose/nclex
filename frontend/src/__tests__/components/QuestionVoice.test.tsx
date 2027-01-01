import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { useRef, useState } from 'react'
import { render, screen, fireEvent, act, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QuestionCard } from '../../components/QuestionCard'
import type { AnswerResult, QuestionCardHandle } from '../../components/QuestionCard'
import { QuestionVoice } from '../../components/QuestionVoice'
import { VoiceAssistant } from '../../components/VoiceAssistant'
import { ExamPage } from '../../pages/ExamPage'
import type { GeneratedQuestion } from '../../types/content'

const makeQuestion = (id: string, stem: string): GeneratedQuestion => ({
  id,
  type: 'mc',
  stem,
  options: [
    { id: 'A', text: 'Furosemide', isCorrect: false },
    { id: 'B', text: 'Digoxin', isCorrect: true },
  ],
  rationale: 'The apical pulse is low.',
  ncjmmStep: 'take_action',
  ncjmmValidated: true,
  topic: 'Pharmacological Therapies',
  subtopic: 'Cardiac glycosides',
  difficulty: 'medium',
  source: 'OpenStax',
  sourceKey: 'k',
  createdAt: '2026-01-01T00:00:00Z',
})
const first = makeQuestion('q1', 'First stem?')
const second = makeQuestion('q2', 'Second stem?')
const dosage: GeneratedQuestion = {
  ...makeQuestion('q3', 'How much?'),
  type: 'dosage',
  options: [],
  calculation: { formula: 'D/H', correctAnswer: 5, unit: 'mL' },
}

let mics: any[] = []
let spoken: any[] = []
let beeps = 0
let results: AnswerResult[] = []
const fetchMock = vi.fn()

/** Card and Voice wired as the pages wire them. */
function Harness({ questions = [first, second], next = true, active = true, inReview = false }: {
  questions?: (GeneratedQuestion | null)[]
  next?: boolean
  active?: boolean
  inReview?: boolean
}) {
  const [index, setIndex] = useState(0)
  const [result, setResult] = useState<AnswerResult | null>(null)
  const card = useRef<QuestionCardHandle>(null)
  const question = questions[index]
  const advance = () => {
    setResult(null)
    setIndex((i) => i + 1)
  }
  return (
    <>
      {question && <QuestionCard key={index} question={question} onAnswer={(r) => { results.push(r); setResult(r) }} voiceRef={card} allowFlag={false} />}
      <button onClick={advance}>Advance</button>
      <QuestionVoice question={question} result={result} card={card} active={active} inReview={inReview} onNext={next ? advance : undefined} />
    </>
  )
}

const tick = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
const said = () => spoken.map((u) => u.text).join(' ')
const mic = () => mics[mics.length - 1]
const panel = () => within(screen.getByRole('region', { name: 'Voice assistant' }))
/** The panel's own button where it has one: hands-free practice, over it, repeats some of them. */
const click = (name: RegExp | string) => {
  const own = screen.queryByRole('region', { name: 'Voice assistant' })
  fireEvent.click((own && within(own).queryByRole('button', { name })) || screen.getByRole('button', { name }))
}
/** Text on the question card, which hands-free practice shows too. */
const onCard = (text: string) => within(document.querySelector<HTMLElement>('.question-card')!).getByText(text)

/** The queued speech finishes. */
async function finishSpeaking() {
  const last = spoken[spoken.length - 1]
  spoken = []
  await act(async () => { last.onend() })
}

async function hear(transcript: string) {
  await act(async () => {
    mic().onstart()
    mic().onresult({ results: [[{ transcript }]] })
  })
}

const sayAndWait = async (transcript: string) => {
  await hear(transcript)
  await tick(2000)
}

/** The panel's Hands-free button: on, then off. */
const toggleHandsFree = () => click('Hands-free')
const handsFreeOn = () => screen.getByRole('button', { name: 'Hands-free' }).getAttribute('aria-pressed') === 'true'
/** Starts a conversation, or turns the mic back on in one. */
const talk = () => click(/^(Start talking|Turn mic on)$/)
const endConversation = () => click('End conversation')

function openHandsFree() {
  click('Voice')
  toggleHandsFree()
}

const reply = (body: unknown, status = 200) =>
  Promise.resolve({ ok: status === 200, status, json: () => Promise.resolve(body) })

beforeEach(() => {
  vi.useFakeTimers()
  mics = []
  spoken = []
  beeps = 0
  results = []
  vi.stubGlobal('AudioContext', vi.fn(() => ({
    currentTime: 0,
    destination: {},
    resume: () => Promise.resolve(),
    createOscillator: () => ({ frequency: {}, connect: vi.fn(), start: () => { beeps++ }, stop: vi.fn() }),
    createGain: () => ({ gain: {}, connect: vi.fn() }),
  })))
  fetchMock.mockReset().mockImplementation(() => reply({ answer: 'Think about the pulse.' }))
  vi.stubGlobal('fetch', fetchMock)
  vi.stubGlobal('SpeechRecognition', vi.fn(() => {
    const instance = { start: vi.fn(), stop: vi.fn(), abort: vi.fn() }
    mics.push(instance)
    return instance
  }))
  vi.stubGlobal('speechSynthesis', { speak: vi.fn((u) => spoken.push(u)), cancel: vi.fn() })
  vi.stubGlobal('SpeechSynthesisUtterance', vi.fn((text: string) => ({ text, onend: null, onerror: null })))
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const stoppedNotice = "I've stopped listening. Tap to talk when you're ready."

describe('QuestionVoice', () => {
  it('is collapsed until the Voice button is pressed', () => {
    render(<Harness />)
    const toggle = screen.getByRole('button', { name: 'Voice' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('region', { name: 'Voice assistant' })).not.toBeInTheDocument()
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('region', { name: 'Voice assistant' })).toBeInTheDocument()
  })

  it('renders nothing before the first question', () => {
    const { container } = render(<QuestionVoice question={null} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('reads the question, and the explanation only after submission', async () => {
    render(<Harness />)
    click('Voice')
    expect(screen.queryByRole('button', { name: 'Read explanation' })).not.toBeInTheDocument()
    click('Read question')
    expect(said()).toContain('First stem?')
    expect(said()).not.toContain('apical')
    endConversation()
    expect(screen.queryByRole('button', { name: 'End conversation' })).not.toBeInTheDocument()

    fireEvent.click(onCard('Furosemide'))
    click('Submit Answer')
    spoken = []
    click('Read explanation')
    expect(said()).toContain('Not quite. The correct answer is B. Digoxin.')
  })

  it('never has the mic and speech on together', async () => {
    render(<Harness />)
    click('Voice')
    talk()
    click('Read question')
    expect(mic().abort).toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Turn mic on' })).toBeInTheDocument()
    const cancels = vi.mocked(window.speechSynthesis.cancel).mock.calls.length
    talk()
    expect(vi.mocked(window.speechSynthesis.cancel).mock.calls.length).toBeGreaterThan(cancels)
    expect(screen.getByRole('button', { name: 'Turn mic off' })).toBeInTheDocument()
  })

  it('runs a whole question hands-free', async () => {
    render(<Harness />)
    openHandsFree()
    expect(said()).toContain('First stem?')
    expect(mics).toHaveLength(0)
    await finishSpeaking()
    expect(mics).toHaveLength(1)

    await sayAndWait('submit')
    expect(said()).toContain('Choose an answer first.')
    await finishSpeaking()

    await sayAndWait('option b')
    expect(said()).toContain('B. Digoxin. Submit?')
    expect(mics[mics.length - 1].abort).toHaveBeenCalled()
    await finishSpeaking()

    await sayAndWait('submit')
    expect(said()).toContain('Correct. The correct answer is B. Digoxin. The apical pulse is low.')
    await finishSpeaking()

    await sayAndWait('repeat')
    expect(said()).toContain('The apical pulse is low.')
    await finishSpeaking()

    await sayAndWait('next question')
    expect(said()).toContain('Second stem?')
    expect(screen.queryByText('next question')).not.toBeInTheDocument()
    await finishSpeaking()
    await hear('a')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('reads the result after a tapped submission', async () => {
    render(<Harness />)
    openHandsFree()
    await finishSpeaking()
    fireEvent.click(onCard('Digoxin'))
    click('Submit Answer')
    expect(said()).toContain('Correct.')
  })

  it('waits for two seconds without change before sending', async () => {
    render(<Harness />)
    openHandsFree()
    await finishSpeaking()
    await hear('what is')
    await tick(1500)
    await hear('what is digoxin')
    await tick(1500)
    expect(fetchMock).not.toHaveBeenCalled()
    await tick(500)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(said()).toContain('Think about the pulse.')
    await finishSpeaking()
    // The first, the one open while thinking, and the one after the reply.
    expect(mics).toHaveLength(3)
  })

  it('sends nothing that gives the answer away before submission', async () => {
    render(<Harness />)
    openHandsFree()
    await finishSpeaking()
    await sayAndWait('give me a hint')

    const sent = fetchMock.mock.calls[0][1].body as string
    expect(sent).not.toMatch(/isCorrect|rationale|subtopic|correctAnswer|answered|Cardiac|apical/)
    expect(JSON.parse(sent)).toMatchObject({ isQuestionActive: true, currentQuestion: { stem: 'First stem?' } })

    fireEvent.click(onCard('Furosemide'))
    click('Submit Answer')
    await finishSpeaking()
    await sayAndWait('why')
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toMatchObject({
      isQuestionActive: false,
      currentQuestion: { answered: { correct: false, correctAnswer: 'B. Digoxin.' } },
    })
  })

  const silence = () => act(async () => {
    mic().onerror({ error: 'no-speech' })
    mic().onend()
  })
  const stopped = stoppedNotice

  it('beeps after 15 seconds of silence and stops 15 seconds later', async () => {
    render(<Harness />)
    openHandsFree()
    await finishSpeaking()

    await silence()
    await tick(250)
    expect(mics).toHaveLength(2)

    await tick(14_749)
    expect(beeps).toBe(0)
    await tick(1)
    expect(beeps).toBe(1)
    // Still listening, and still reopened if the browser stops.
    await silence()
    await tick(250)
    expect(mics).toHaveLength(3)

    await tick(15_000)
    expect(mic().abort).toHaveBeenCalled()
    expect(said()).toBe(stopped)
    await finishSpeaking()
    await tick(60_000)
    expect(mics).toHaveLength(3)
    expect(panel().getByRole('button', { name: 'Turn mic on' })).toBeInTheDocument()
  })

  it('gives a minute when asked to wait', async () => {
    render(<Harness />)
    openHandsFree()
    await finishSpeaking()
    await sayAndWait('hold on')
    expect(panel().getByText('OK. Take your time.')).toBeInTheDocument()
    expect(mics).toHaveLength(2)
    await tick(59_999)
    expect(beeps).toBe(0)
    await tick(1)
    expect(beeps).toBe(1)
    expect(said()).not.toContain(stopped)
    await tick(15_000)
    expect(said()).toBe(stopped)
  })

  it('starts the wait again after repeating', async () => {
    render(<Harness />)
    openHandsFree()
    await finishSpeaking()
    await tick(10_000)
    await sayAndWait('repeat')
    expect(said()).toContain('First stem?')
    await finishSpeaking()
    await tick(14_999)
    expect(beeps).toBe(0)
    await tick(1)
    expect(beeps).toBe(1)
  })

  it('says nothing about stopping after a mic error', async () => {
    render(<Harness />)
    openHandsFree()
    await finishSpeaking()
    await act(async () => { mic().onerror({ error: 'network' }) })
    await tick(60_000)
    expect(beeps).toBe(0)
    expect(said()).not.toContain(stopped)
  })

  it('records nothing for silence', async () => {
    render(<Harness />)
    openHandsFree()
    await finishSpeaking()
    await sayAndWait('give up')
    await finishSpeaking()
    await tick(60_000)
    expect(screen.getByRole('button', { name: 'Submit Answer' })).toBeInTheDocument()
  })

  const offer = 'Want one guess first, or a hint? If not, say give up and I\'ll count this as missed, put it in Review, and explain.'

  async function handsFree(questions?: GeneratedQuestion[], inReview = false) {
    render(<Harness questions={questions} inReview={inReview} />)
    openHandsFree()
    await finishSpeaking()
  }
  async function heard(text: string) {
    spoken = []
    await sayAndWait(text)
    const reply = said()
    if (spoken.length) await finishSpeaking()
    return reply
  }
  const unanswered = () => screen.queryByRole('button', { name: 'Submit Answer' }) !== null

  it('counts a question as missed only after offering, then hearing give up', async () => {
    await handsFree()
    fireEvent.click(onCard('Furosemide'))
    expect(await heard('just tell me')).toBe(offer)
    expect(await heard('I don\'t know')).toBe(offer)
    expect(await heard('tell me the answer')).toBe(offer)
    expect(await heard('say that again')).toBe(offer)
    expect(unanswered()).toBe(true)
    expect(results).toHaveLength(0)

    await sayAndWait('give up')
    expect(results).toEqual([expect.objectContaining({ correct: false, credit: 0, selectedIds: [], gaveUp: true })])
    expect(said()).toContain('Counted as missed. The correct answer is B. Digoxin. The apical pulse is low.')
    expect(unanswered()).toBe(false)
    // What was selected is not marked as a wrong pick.
    expect(screen.queryByText('\u2717')).not.toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('leaves Review out of the offer on the Review screen', async () => {
    await handsFree(undefined, true)
    expect(await heard('I give up')).toBe(offer.replace(', put it in Review,', ''))
  })

  it.each([
    ['another question', async () => { await heard('what is a pulse') }],
    ['a picked option', async () => { fireEvent.click(onCard('Furosemide')) }],
    ['a spoken option', async () => { await heard('option a') }],
  ])('withdraws the offer after %s', async (_name, between) => {
    await handsFree()
    await heard('give up')
    await between()
    expect(await heard('give up')).toBe(offer)
    expect(results).toHaveLength(0)
  })

  it('gives up a select-all question as a miss with nothing selected', async () => {
    const sata: GeneratedQuestion = { ...first, type: 'sata' }
    await handsFree([sata])
    await heard('give up')
    await sayAndWait('give up')
    expect(results[0]).toMatchObject({ correct: false, credit: 0, selectedIds: [] })
  })

  it('confirms before submitting, and submits on yes', async () => {
    await handsFree()
    expect(await heard('b')).toBe('B. Digoxin. Submit?')
    expect(unanswered()).toBe(true)
    await sayAndWait('yeah')
    expect(results[0]).toMatchObject({ correct: true, selectedIds: ['B'] })
  })

  it('clears a single choice on no, and takes yes only straight after the prompt', async () => {
    await handsFree()
    await heard('b')
    expect(await heard('no')).toBe("OK. What's your answer?")
    expect(screen.getByRole('button', { name: 'Submit Answer' })).toBeDisabled()
    await heard('yes')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await heard('b')
    await heard('what is a pulse')
    await heard('yes')
    expect(results).toHaveLength(0)
  })

  it('does not submit on yes once the choice was changed by tap', async () => {
    await handsFree()
    await heard('b')
    fireEvent.click(onCard('Furosemide'))
    expect(await heard('yes')).toBe('Your answer on screen has changed. Say submit to send it.')
    expect(results).toHaveLength(0)
    await sayAndWait('submit')
    expect(results[0].selectedIds).toEqual(['A'])
  })

  it('adds to, removes from and clears a select-all answer', async () => {
    const sata: GeneratedQuestion = {
      ...first,
      type: 'sata',
      options: [...first.options, { id: 'C', text: 'Aspirin.', isCorrect: true }],
    }
    await handsFree([sata])
    fireEvent.click(onCard('Aspirin.'))
    expect(await heard('option a')).toBe('A. Furosemide, and C. Aspirin. Submit, or add another?')
    expect(await heard('no')).toBe("OK. What's your answer?")
    expect(await heard('option b')).toContain('A. Furosemide, and B. Digoxin, and C. Aspirin.')
    expect(await heard('not C')).toContain('A. Furosemide, and B. Digoxin. Submit')
    expect(await heard('remove B')).toContain('A. Furosemide. Submit')
    expect(await heard('take off A')).toBe("Nothing is selected. What's your answer?")
    await heard('b and c')
    expect(await heard('start over')).toBe("Nothing is selected. What's your answer?")
    await heard('b and c')
    await sayAndWait('yes')
    expect(results[0].selectedIds).toEqual(['B', 'C'])
  })

  it('confirms a dosage, clears it on no, and asks for the right unit', async () => {
    await handsFree([dosage])
    expect(await heard('5 mg')).toBe('Give your answer in mL.')
    expect(await heard('4 mL')).toBe('4 mL. Submit?')
    await heard('no')
    expect(screen.getByPlaceholderText('Enter your answer')).toHaveValue(null)
    await heard('5')
    await sayAndWait('yep')
    expect(results[0]).toMatchObject({ correct: true, dosageAnswer: '5' })
  })

  it('reads the question or explanation when asked, and repeats the last thing said', async () => {
    await handsFree()
    await heard('b')
    expect(await heard('read the question')).toContain('First stem?')
    expect(await heard('repeat that')).toContain('First stem?')
    fireEvent.click(onCard('Furosemide'))
    click('Submit Answer')
    await finishSpeaking()
    expect(await heard('read the explanation')).toContain('The apical pulse is low.')
    expect(await heard('read the question')).toContain('First stem?')
  })

  it('drops words still waiting to be sent when reading starts', async () => {
    render(<Harness />)
    click('Voice')
    talk()
    await hear('what is digoxin')
    click('Read question')
    expect(screen.getByRole('textbox', { name: 'Type a question' })).toHaveValue('')
    await finishSpeaking()
    await tick(2000)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('still asks about an option tapped while no answer came, and "yes" submits it', async () => {
    let fail: () => void = () => {}
    fetchMock.mockImplementationOnce(() => new Promise((_, reject) => { fail = () => reject(new TypeError('Failed to fetch')) }))
    await handsFree()
    await sayAndWait('hint one')
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /Digoxin/ }))
    spoken = []
    await act(async () => { fail() })
    const failure = "I can't reach the server right now. I can still read this question aloud."
    const heardBack = said().replace(/\s+/g, ' ').trim()
    expect(heardBack.startsWith(failure)).toBe(true)
    expect(heardBack).toMatch(/Digoxin.*Submit\?$/)
    const opened = mics.length
    await finishSpeaking()
    await tick(60_000)
    expect(mics).toHaveLength(opened)
    click('Tap to talk')
    await heard('yes')
    expect(results).toHaveLength(1)
    expect(fetchMock.mock.calls.filter(([url]) => url === '/api/voice/ask')).toHaveLength(1)
  })

  it('sends Claude only its own turns as history', async () => {
    await handsFree()
    // Not simply the last call: the connection check asks about the server too.
    const asks = () => fetchMock.mock.calls.filter(([url]) => url === '/api/voice/ask')
    const history = () => JSON.parse(asks()[asks().length - 1][1].body).conversationHistory
    await heard('b')
    await heard('hint one')
    expect(history()).toEqual([])
    fetchMock.mockImplementationOnce(() => reply({}, 429))
    await heard('hint two')
    fetchMock.mockImplementationOnce(() => reply({}, 500))
    await heard('hint three')
    // No answer closed the mic, as it does after the next one too.
    click('Tap to talk')
    fetchMock.mockImplementationOnce(() => reply({ answer: 'Trouble', error: true }))
    await heard('hint four')
    click('Tap to talk')
    fetchMock.mockImplementationOnce(() => reply({ answer: 'Withheld', withheld: true }))
    await heard('hint five')
    await heard('hint six')
    expect(history()).toEqual([
      { role: 'user', content: 'hint one' },
      { role: 'assistant', content: 'Think about the pulse.' },
      { role: 'user', content: 'hint five' },
      { role: 'assistant', content: 'Withheld' },
    ])
  })

  it('does not restart after a real error or a manual stop', async () => {
    render(<Harness />)
    openHandsFree()
    await finishSpeaking()
    await act(async () => {
      mic().onerror({ error: 'not-allowed' })
      mic().onend()
    })
    await tick(1000)
    expect(mics).toHaveLength(1)

    // The error goes with the next try, from the hands-free screen.
    click('Tap to talk')
    await tick(1000)
    expect(mics).toHaveLength(2)
    await act(async () => { mic().onstart() })
    click('Turn mic off')
    await act(async () => { mic().onend() })
    await tick(1000)
    expect(mics).toHaveLength(2)
  })

  it('stops speech, mic and timers when hands-free is turned off', async () => {
    render(<Harness />)
    openHandsFree()
    await finishSpeaking()
    await hear('what is digoxin')
    toggleHandsFree()
    expect(mic().abort).toHaveBeenCalled()
    await tick(60_000)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('turns hands-free off and stays quiet when hidden', async () => {
    const { rerender } = render(<Harness />)
    openHandsFree()
    await finishSpeaking()
    rerender(<Harness active={false} />)
    expect(handsFreeOn()).toBe(false)
    expect(mic().abort).toHaveBeenCalled()
  })

  it('stops speech and mic on closing', async () => {
    render(<Harness />)
    openHandsFree()
    await finishSpeaking()
    const cancels = vi.mocked(window.speechSynthesis.cancel).mock.calls.length
    click('Voice')
    expect(mic().abort).toHaveBeenCalled()
    expect(vi.mocked(window.speechSynthesis.cancel).mock.calls.length).toBeGreaterThan(cancels)
  })

  it('listens again after Stop Speaking, in a conversation only', async () => {
    const { rerender } = render(<Harness />)
    click('Voice')
    click('Read question')
    endConversation()
    expect(mics).toHaveLength(0)

    toggleHandsFree()
    click('Stop speaking')
    expect(mics).toHaveLength(1)
    await sayAndWait('option b')
    expect(said()).toContain('B. Digoxin. Submit?')

    toggleHandsFree()
    expect(screen.queryByRole('button', { name: 'End conversation' })).not.toBeInTheDocument()
    toggleHandsFree()
    rerender(<Harness active={false} />)
    expect(screen.queryByRole('button', { name: 'End conversation' })).not.toBeInTheDocument()
    click('Read question')
    endConversation()
    expect(mics).toHaveLength(1)
  })

  it('stays stopped after Stop Speaking cuts off the notice that it stopped listening', async () => {
    render(<Harness />)
    openHandsFree()
    await finishSpeaking()
    await tick(30_000)
    expect(said()).toContain(stoppedNotice)
    click('Stop speaking')
    expect(mics).toHaveLength(1)
  })

  it('clears the conversation and drops a late reply on a new question', async () => {
    let resolve: (value: unknown) => void = () => {}
    fetchMock.mockImplementation(() => new Promise((r) => { resolve = r }))
    render(<Harness questions={[first, null, second]} />)
    openHandsFree()
    await finishSpeaking()
    await sayAndWait('a hint please')
    const status = 'Thinking. Keep talking to add more.'
    expect(panel().getByText(status)).toBeInTheDocument()

    click('Advance')
    expect(handsFreeOn()).toBe(true)
    click('Advance')
    expect(said()).toContain('Second stem?')
    expect(screen.queryByText('a hint please')).not.toBeInTheDocument()
    expect(screen.queryByText(status)).not.toBeInTheDocument()

    await act(async () => { resolve(await reply({ answer: 'Old reply' })) })
    expect(screen.queryByText('Old reply')).not.toBeInTheDocument()
  })

  it('shows a reply that arrives after submission without talking over the result', async () => {
    let resolve: (value: unknown) => void = () => {}
    fetchMock.mockImplementation(() => new Promise((r) => { resolve = r }))
    render(<Harness />)
    openHandsFree()
    await finishSpeaking()
    await sayAndWait('a hint please')
    fireEvent.click(onCard('Digoxin'))
    click('Submit Answer')
    spoken = []
    await act(async () => { resolve(await reply({ answer: 'Late hint' })) })
    expect(panel().getByText('Late hint')).toBeInTheDocument()
    expect(spoken).toHaveLength(0)
  })

  it('enters a dosage by voice', async () => {
    render(<Harness questions={[dosage]} />)
    openHandsFree()
    await finishSpeaking()
    await sayAndWait('5 mL')
    expect(screen.getByPlaceholderText('Enter your answer')).toHaveValue(5)
    expect(said()).toContain('5 mL. Submit?')
    await finishSpeaking()
    await sayAndWait('submit')
    expect(said()).toContain('Correct. The correct answer is 5 mL.')
  })

  it('says to grade on the screen where there is no next', async () => {
    render(<Harness next={false} />)
    click('Voice')
    fireEvent.click(onCard('Digoxin'))
    click('Submit Answer')
    talk()
    await hear('next')
    await act(async () => { click('Send') })
    expect(panel().getByText('Grade yourself on the screen to move on.')).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  async function send(text: string) {
    talk()
    await hear(text)
    await act(async () => { click('Send') })
  }

  it('says when it is offline or over the limit', async () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    render(<Harness />)
    click('Voice')
    await send('a hint')
    expect(panel().getByText(
      "You're offline, so I can't answer that. I can still read this question aloud."
    )).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()

    online.mockReturnValue(true)
    fetchMock.mockImplementation(() => reply({}, 429))
    await send('a hint')
    expect(screen.getByText("You've reached the hourly limit for questions to Voice. Try again later.")).toBeInTheDocument()
    online.mockRestore()
  })

  it('leaves out reading aloud from the offline reply when there is no question', async () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    render(<VoiceAssistant />)
    await send('what is digoxin')
    expect(screen.getByText("You're offline, so I can't answer that.")).toBeInTheDocument()
    online.mockRestore()
  })

  it('still reads aloud where speech recognition is unsupported', async () => {
    vi.stubGlobal('SpeechRecognition', undefined)
    render(<Harness />)
    openHandsFree()
    expect(said()).toContain('First stem?')
    await finishSpeaking()
    expect(screen.getByRole('button', { name: 'Read question' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Start talking|Turn mic/ })).not.toBeInTheDocument()
    expect(screen.getByText(/Web Speech API support/)).toBeInTheDocument()
  })

  it('is absent from the exam', () => {
    render(<ExamPage />, { wrapper: MemoryRouter })
    expect(screen.queryByRole('button', { name: /voice|read question|listen/i })).not.toBeInTheDocument()
    // The Voice pill on the start screen is a link to the Voice page, not Voice itself.
    expect(screen.queryByText(/voice/i, { ignore: '.pill' })).not.toBeInTheDocument()
  })
})

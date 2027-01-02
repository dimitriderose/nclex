import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { ReviewQueue } from '../../components/ReviewQueue'
import { parseGrade, CARD_GRADES } from '../../components/voice/grades'
import { plainSpeech } from '../../components/voice/spoken-text'
import { api } from '../../services/api'
import { examApi } from '../../services/exam-api'
import { loadNaturalVoices } from '../../services/natural-voice'
import { setStudyDataUser } from '../../services/user-study-data'
import type { FlaggedQuestion } from '../../types'

vi.mock('../../services/api', () => ({
  api: { getFlags: vi.fn(), updateFlagReview: vi.fn(), findTextbookChapters: vi.fn(), deleteFlag: vi.fn() },
}))
vi.mock('../../services/exam-api', () => ({ examApi: { getCurrentExam: vi.fn() } }))
vi.mock('../../services/natural-voice', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/natural-voice')>()),
  loadNaturalVoices: vi.fn(() => Promise.resolve()),
}))

// Looked-up textbook sections are cached by the card's words.
let backs = 'Hold it below 60.'

const flag = (n: number) => ({
  id: `c${n}`,
  userId: 'u1',
  category: 'FLASHCARD',
  topic: 'Pharmacological Therapies',
  repetitionCount: 1,
  intervalDays: 1,
  easinessFactor: 2.5,
  lastReviewedAt: '2026-01-01T00:00:00.000Z',
  nextReviewDate: `2026-01-0${n}T00:00:00.000Z`,
  createdAt: '2026-01-01T00:00:00.000Z',
  question: { front: `Front ${n}?`, back: `${backs} Back ${n}.`, source: 'OpenStax' },
}) as unknown as FlaggedQuestion

let mics: any[] = []
let spoken: any[] = []
// Everything ever handed to speech.
let everSaid: string[] = []
const fetchMock = vi.fn()

const tick = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
const said = () => spoken.map((u) => u.text).join(' ')
const dialog = () => screen.getByRole('dialog', { name: /^Flashcard/ })
const view = () => within(dialog())
const click = async (name: RegExp | string) => {
  fireEvent.click(view().getByRole('button', { name }))
  await tick()
}
async function finishSpeaking() {
  const last = spoken[spoken.length - 1]
  spoken = []
  await act(async () => { last?.onend() })
}
const mic = () => mics[mics.length - 1]
const words = (transcript: string) => act(async () => {
  mic().onstart()
  mic().onresult({ results: [[{ transcript }]] })
})
/** Says something, waits out the pause, and returns what Voice then said. */
async function hear(transcript: string, ms = 2000) {
  spoken = []
  await words(transcript)
  await tick(ms)
  const reply = said()
  if (spoken.length) await finishSpeaking()
  return reply
}
const reviews = () => vi.mocked(api.updateFlagReview).mock.calls.map(([id, data]) => ({ id, ...data }))

async function open(count = 3) {
  vi.mocked(api.getFlags).mockResolvedValue(Array.from({ length: count }, (_, i) => flag(i + 1)))
  render(<ReviewQueue />, { wrapper: MemoryRouter })
  await tick(10)
}

async function start(count = 3) {
  await open(count)
  fireEvent.click(screen.getByRole('button', { name: 'Hands-free' }))
  await tick()
  const first = said()
  await finishSpeaking()
  return first
}

const FIRST_ASK = "Say didn't know, hard or knew it."

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-03-10T12:00:00'))
  localStorage.clear()
  setStudyDataUser('u1')
  backs = 'Hold it below 60.'
  mics = []
  spoken = []
  everSaid = []
  vi.mocked(api.updateFlagReview).mockReset().mockResolvedValue({} as never)
  vi.mocked(api.findTextbookChapters).mockReset().mockResolvedValue([])
  vi.mocked(examApi.getCurrentExam).mockReset().mockResolvedValue(null)
  fetchMock.mockReset().mockRejectedValue(new Error('nothing here is fetched'))
  vi.stubGlobal('fetch', fetchMock)
  vi.stubGlobal('AudioContext', vi.fn(() => ({
    currentTime: 0,
    destination: {},
    resume: () => Promise.resolve(),
    createOscillator: () => ({ frequency: {}, connect: vi.fn(), start: vi.fn(), stop: vi.fn() }),
    createGain: () => ({ gain: {}, connect: vi.fn() }),
  })))
  vi.stubGlobal('SpeechRecognition', vi.fn(() => {
    const instance = { start: vi.fn(), stop: vi.fn(), abort: vi.fn() }
    mics.push(instance)
    return instance
  }))
  vi.stubGlobal('speechSynthesis', {
    speak: vi.fn((u) => { spoken.push(u); everSaid.push(u.text) }),
    cancel: vi.fn(),
  })
  vi.stubGlobal('SpeechSynthesisUtterance', vi.fn((text: string) => ({ text, onend: null, onerror: null })))
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('the front of a card', () => {
  it('is announced and read, with how to go on said on the first only', async () => {
    const first = await start()
    expect(first).toContain("Flashcard 1 of 3. Front 1? Say show answer when you're ready.")
    expect(view().getByRole('status')).toHaveTextContent('Take your time')
    await hear('show answer')
    await hear('hard')
    expect(everSaid.join(' ').match(/when you're ready/g)).toHaveLength(1)
    expect(view().getByRole('heading', { name: 'Flashcard 2 of 3' })).toBeInTheDocument()
  })

  it('keeps the answer and the textbook from speech and the screen until asked', async () => {
    backs = 'Secret apex.'
    vi.mocked(api.findTextbookChapters).mockResolvedValue([
      { bookKey: 'pharmacology', href: 'x.xhtml', title: '6.7 Glycosides', bookTitle: 'Pharmacology' },
    ] as never)
    await start()
    await click('Repeat')
    await finishSpeaking()
    await hear('is it the apex one', 6000)
    expect(everSaid.join(' ')).not.toContain('Secret')
    expect(view().queryByText(/Secret/)).not.toBeInTheDocument()
    expect(view().queryByRole('button', { name: /6\.7 Glycosides/ })).not.toBeInTheDocument()
    expect(api.findTextbookChapters).not.toHaveBeenCalled()

    expect(await hear('show answer')).toContain(`Secret apex. Back 1. ${FIRST_ASK}`)
    expect(view().getByRole('button', { name: /6\.7 Glycosides/ })).toBeInTheDocument()
  })

  it('gives a long attempt time, and takes "show answer" at the end of it without judging it', async () => {
    await start()
    spoken = []
    await words('well the pulse is low')
    await tick(5000)
    expect(spoken).toHaveLength(0)
    expect(await hear('well the pulse is low so hold it, show answer')).toContain('Back 1.')
    expect(reviews()).toHaveLength(0)
    expect(localStorage.getItem('nclex:sync_queue:user:u1')).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('says what it wants after anything else', async () => {
    await start()
    expect(await hear('what is digoxin', 6000)).toBe("I didn't catch that. Say show answer when you're ready.")
    expect(await hear('knew it', 6000)).toBe("I didn't catch that. Say show answer when you're ready.")
    expect(await hear('change that')).toBe("There's no grade to change.")
    expect(await hear('wait')).toBe('OK. Take your time.')
    expect(await hear('repeat')).toBe("Flashcard 1 of 3. Front 1? Say show answer when you're ready.")
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('beeps after a minute, then turns the mic off for the rest of the cards', async () => {
    await start()
    await tick(60_000)
    expect(view().getByRole('button', { name: 'Mic is on' })).toBeInTheDocument()
    await tick(15_000)
    expect(view().getByRole('button', { name: 'Mic is off' })).toBeInTheDocument()
    expect(view().getByRole('status')).toHaveTextContent("Tap Show answer when you're ready")
    const opened = mics.length
    await click('Show answer')
    await finishSpeaking()
    expect(view().getByRole('status')).toHaveTextContent('Tap how well you knew it')
    await click('Knew it')
    expect(said()).toContain('Flashcard 2 of 3. Front 2?')
    await finishSpeaking()
    expect(mics).toHaveLength(opened)
    await click('Mic is off')
    expect(mics).toHaveLength(opened + 1)
  })
})

describe('the grade', () => {
  it('is said, read back and saved, with the bar until the next answer is shown', async () => {
    await start()
    await click('Show answer')
    await finishSpeaking()
    const next = await hear("didn't know it")
    expect(next).toBe("Didn't know. Say change that if I got it wrong. Flashcard 2 of 3. Front 2?")
    expect(reviews()).toMatchObject([{ id: 'c1', repetitionCount: 0, intervalDays: 1 }])
    expect(view().getByText("Saved: Didn't know")).toBeInTheDocument()
    expect(view().getByText('Back tomorrow')).toBeInTheDocument()
    expect(view().getByText('Say “show answer” or “change that”.')).toBeInTheDocument()

    expect(await hear('show answer')).toBe('Hold it below 60. Back 2.')
    expect(view().queryByText(/^Saved:/)).not.toBeInTheDocument()
    expect(await hear('change that')).toBe("There's no grade to change.")
    expect(await hear('no')).toBe("I didn't catch that. Didn't know, Hard or Knew it?")
    expect(await hear('new it')).toBe('Knew it. Flashcard 3 of 3. Front 3?')
  })

  it('is changed from before the first grade, offline too, so that the card is graded once', async () => {
    vi.mocked(api.updateFlagReview).mockRejectedValue(new TypeError('offline'))
    await start()
    await hear('show answer')
    await hear('knew it')
    expect(await hear('change that')).toBe("Saved as Knew it. What should it be? Didn't know, Hard or Knew it.")
    expect(view().getByRole('heading', { name: 'Flashcard 1 of 3' })).toBeInTheDocument()
    expect(await hear('um', 6000)).toBe("I didn't catch that. Didn't know, Hard or Knew it?")
    expect(await hear("I don't know")).toBe("Didn't know. Flashcard 2 of 3. Front 2?")
    let queue = JSON.parse(localStorage.getItem('nclex:sync_queue:user:u1')!)
    expect(queue).toHaveLength(1)
    expect(queue[0].payload).toMatchObject({ id: 'c1', repetitionCount: 0, intervalDays: 1 })

    // "Didn't know" can be changed too, by tap.
    await click('Change')
    await click('Hard')
    queue = JSON.parse(localStorage.getItem('nclex:sync_queue:user:u1')!)
    expect(queue).toHaveLength(1)
    // From one repetition, as before the first grade.
    expect(queue[0].payload).toMatchObject({ repetitionCount: 2, intervalDays: 6 })
  })

  it('is read back after the last card, which can still be changed, and then the review is done', async () => {
    await start(1)
    await hear('show answer')
    expect(await hear('hard')).toBe('Hard. Say change that if I got it wrong. That was the last one.')
    expect(await hear('what now')).toBe('Say “change that”, or just wait.')
    await hear('change that')
    expect(await hear('knew it')).toBe('Knew it. That was the last one.')
    await tick(12_000)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByText('Review done. 1 card reviewed.')).toBeInTheDocument()
    expect(screen.getByText('In 6 days')).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('finishes at once on Exit after the last card', async () => {
    await start(1)
    await click('Show answer')
    await click('Knew it')
    await click('Exit')
    expect(screen.getByText(/Review done/)).toBeInTheDocument()
  })
})

describe('what can go wrong around a session', () => {
  const chapters = [{ bookKey: 'pharmacology', href: 'x.xhtml', title: '6.9 Digoxin', bookTitle: 'Pharmacology' }] as never
  const exam = { expired: false } as never
  const behind = () => within(screen.getByRole('region', { name: 'Flashcards' }))
  const startExamElsewhere = async (event = () => window.dispatchEvent(new Event('focus'))) => {
    vi.mocked(examApi.getCurrentExam).mockResolvedValue(exam)
    await act(async () => { event() })
    await tick()
  }

  it('is not left hidden by a card graded behind the open textbook', async () => {
    backs = 'Open book.'
    vi.mocked(api.findTextbookChapters).mockResolvedValue(chapters)
    await start()
    await hear('show answer')
    await click(/6\.9 Digoxin/)
    fireEvent.click(behind().getByRole('button', { name: 'Knew it', hidden: true }))
    await tick()
    expect(dialog()).toBeVisible()
    expect(said()).toContain('Flashcard 2 of 3.')
  })

  it('still finishes the review where an exam closes it after the last card', async () => {
    await start(1)
    await hear('show answer')
    await hear('hard')
    await startExamElsewhere()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByText(/Review done/)).toBeInTheDocument()
  })

  it('does not open by itself on the way back to a tab left as it was starting', async () => {
    vi.mocked(api.getFlags).mockResolvedValue([flag(1), { ...flag(2), id: 'q', category: 'WRONG', questionId: 'q', question: {
      id: 'q', type: 'mc', stem: 'Stem?', options: [], rationale: 'Because.', topic: 'Pharmacological Therapies',
    } } as unknown as FlaggedQuestion])
    render(<ReviewQueue />, { wrapper: MemoryRouter })
    await tick(10)
    fireEvent.click(screen.getByRole('button', { name: /^Flashcards/ }))
    await tick()
    let answer!: () => void
    vi.mocked(examApi.getCurrentExam).mockReturnValue(new Promise((resolve) => { answer = () => resolve(null) }))
    fireEvent.click(screen.getByRole('button', { name: 'Hands-free' }))
    fireEvent.click(screen.getByRole('button', { name: /^Questions/ }))
    await act(async () => { answer() })
    await tick()
    fireEvent.click(screen.getByRole('button', { name: /^Flashcards/ }))
    await tick()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('asks for the natural voices as the flashcards come into sight', async () => {
    vi.mocked(loadNaturalVoices).mockClear()
    await open()
    expect(loadNaturalVoices).toHaveBeenCalled()
  })

  it('drops the words heard as the mic was lost', async () => {
    await start(1)
    await hear('show answer')
    await hear('hard')
    await words('um so')
    await act(async () => { mic().onerror({ error: 'not-allowed' }) })
    await tick()
    expect(view().queryByText('“um so”')).not.toBeInTheDocument()
    await tick(12_000)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('stays up longer after "wait" following the last card', async () => {
    await start(1)
    await hear('show answer')
    await hear('hard')
    expect(await hear('wait')).toBe('OK. Take your time.')
    await tick(30_000)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    await tick(30_000)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('still says how to show the answer where the first card was already turned', async () => {
    await open()
    fireEvent.click(screen.getByRole('button', { name: 'Show answer' }))
    fireEvent.click(screen.getByRole('button', { name: 'Hands-free' }))
    await tick()
    await finishSpeaking()
    await click('Knew it')
    expect(said()).toContain("Front 2? Say show answer when you're ready.")
  })

  it('keeps "Show answer" and the grades where a second tap is ignored', async () => {
    await start()
    const ignored = '.hf-cards > .hf-grades, .hf-cards > .hf-primary'
    expect(view().getByRole('button', { name: 'Show answer' }).matches(ignored)).toBe(true)
    await click('Show answer')
    expect(view().getByRole('group', { name: 'How well did you know this?' }).matches(ignored)).toBe(true)
  })
})

describe('what is heard as a card grade', () => {
  it('keeps "didn\'t know" apart from "knew it", and takes no bare "no" or "know"', () => {
    const grade = (heard: string) => parseGrade(heard, CARD_GRADES)?.label
    for (const heard of ["didn't know", "didn't know it", "I didn't know it", 'did not know', "don't know", 'I don’t know']) {
      expect(grade(heard)).toBe("Didn't know")
    }
    expect(grade('new it')).toBe('Knew it')
    for (const heard of ['no', 'know', 'know it', "didn't knew it was that", 'no I knew']) expect(grade(heard)).toBeUndefined()
  })
})

describe('around the cards', () => {
  it('shows the privacy line until the mic has first been opened', async () => {
    await start()
    await click('Exit')
    expect(screen.queryByText(/Your browser may send your voice/)).not.toBeInTheDocument()
  })

  it('says only what is true of the mic before it is first opened', async () => {
    await open()
    expect(screen.getByText(/Your browser may send your voice/).textContent).toBe(
      'Your browser may send your voice to its maker to turn it into text. The mic may also hear people near you.',
    )
  })

  it('leaves the card as it stood on Exit', async () => {
    await start()
    await hear('show answer')
    await click('Exit')
    expect(screen.getByRole('button', { name: 'Knew it' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Show answer' })).not.toBeInTheDocument()
  })

  it('reads the answer already on screen when started there', async () => {
    await open()
    fireEvent.click(screen.getByRole('button', { name: 'Show answer' }))
    fireEvent.click(screen.getByRole('button', { name: 'Hands-free' }))
    await tick()
    expect(said()).toBe(`Flashcard 1 of 3. Front 1? Hold it below 60. Back 1. ${FIRST_ASK}`)
  })

  it('is off during an exam, asked on arrival and again at the tap', async () => {
    vi.mocked(examApi.getCurrentExam).mockResolvedValue({ expired: false } as never)
    await open()
    expect(screen.getByRole('button', { name: 'Hands-free' })).toBeDisabled()
    expect(screen.getByText('Off during your exam.')).toBeInTheDocument()
  })

  it('refuses a tap once an exam has started elsewhere, and closes if one has on return', async () => {
    await start()
    vi.mocked(examApi.getCurrentExam).mockResolvedValue({ expired: false } as never)
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Hands-free' })).toBeDisabled()
  })

  it('refuses at the tap where the exam started after arrival', async () => {
    await open()
    vi.mocked(examApi.getCurrentExam).mockResolvedValue({ expired: false } as never)
    fireEvent.click(screen.getByRole('button', { name: 'Hands-free' }))
    await tick()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(spoken.map((u) => u.text).join('')).toBe('')
  })

  it('waits while the textbook is open, and asks for the grade again after', async () => {
    backs = 'Halos are a sign.'
    vi.mocked(api.findTextbookChapters).mockResolvedValue([
      { bookKey: 'pharmacology', href: 'x.xhtml', title: '6.8 Toxicity', bookTitle: 'Pharmacology' },
    ] as never)
    await start()
    await hear('show answer')
    await click(/6\.8 Toxicity/)
    const opened = mics.length
    spoken = []
    await tick(90_000)
    expect(mics).toHaveLength(opened)
    expect(spoken).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: 'Close textbook' }))
    await tick()
    expect(said()).toBe('How well did you know this?')
  })

  it('stops speaking, and warns where the screen cannot be kept on', async () => {
    await open()
    fireEvent.click(screen.getByRole('button', { name: 'Hands-free' }))
    await tick()
    expect(view().getByText(/Your screen may turn off/)).toBeInTheDocument()
    await click('Stop')
    expect(window.speechSynthesis.cancel).toHaveBeenCalled()
    expect(view().getByRole('button', { name: 'Mic is on' })).toBeInTheDocument()
  })
})

describe('a card as it is spoken', () => {
  it('loses its markdown and keeps its symbols', () => {
    expect(plainSpeech('**Hold** `digoxin` if HR < 60 mEq/L')).toBe('Hold digoxin if HR < 60 mEq/L.')
    expect(plainSpeech('## Signs\n- *Nausea*\n2. [Halos](http://x)')).toBe('Signs. Nausea. Halos.')
    expect(plainSpeech('Give 2 * 3 mg of drug_name.')).toBe('Give 2 * 3 mg of drug_name.')
  })
})

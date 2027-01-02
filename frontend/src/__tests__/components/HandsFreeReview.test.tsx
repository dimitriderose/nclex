import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { ReviewQueue } from '../../components/ReviewQueue'
import { VoiceAssistant } from '../../components/VoiceAssistant'
import { savedReviewFlags } from '../../services/review-store'
import { judgeHeard, listenForInterrupt } from '../../services/talk-to-interrupt'
import { api } from '../../services/api'
import { setStudyDataUser } from '../../services/user-study-data'
import type { FlaggedQuestion } from '../../types'

vi.mock('../../services/api', () => ({
  api: {
    getFlags: vi.fn(),
    updateFlagReview: vi.fn(),
    findTextbookChapters: vi.fn(),
    deleteFlag: vi.fn(),
  },
}))

// A natural voice that is speaking, where a test says so, and a browser that can hear past it.
const natural = vi.hoisted(() => ({ speaking: false }))
vi.mock('../../services/natural-voice', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/natural-voice')>()),
  naturalSpeaking: () => natural.speaking,
}))
vi.mock('../../services/talk-to-interrupt', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/talk-to-interrupt')>()),
  canInterrupt: () => natural.speaking,
  listenForInterrupt: vi.fn(() => () => {}),
}))

// Looked-up textbook sections are cached by the question's words.
let rationale = 'The apical pulse is low.'

const flag = (n: number) => ({
  id: `f${n}`,
  userId: 'u1',
  questionId: `q${n}`,
  category: 'WRONG',
  topic: 'Pharmacological Therapies',
  repetitionCount: 1,
  intervalDays: 1,
  easinessFactor: 2.5,
  lastReviewedAt: '2026-01-01T00:00:00.000Z',
  nextReviewDate: `2026-01-0${n}T00:00:00.000Z`,
  createdAt: '2026-01-01T00:00:00.000Z',
  question: {
    id: `q${n}`,
    type: 'mc',
    stem: `Stem ${n}?`,
    options: [
      { id: 'A', text: 'Furosemide', isCorrect: false },
      { id: 'B', text: 'Digoxin', isCorrect: true },
    ],
    rationale,
    topic: 'Pharmacological Therapies',
    source: 'OpenStax',
  },
}) as unknown as FlaggedQuestion

let mics: any[] = []
let spoken: any[] = []
const fetchMock = vi.fn()

const tick = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
const said = () => spoken.map((u) => u.text).join(' ')
const view = () => within(screen.getByRole('dialog', { name: /Question|Hands-free/ }))
const click = async (name: RegExp | string) => {
  fireEvent.click(view().getByRole('button', { name }))
  await tick()
}
async function finishSpeaking() {
  const last = spoken[spoken.length - 1]
  spoken = []
  await act(async () => { last?.onend() })
}
/** Says something, waits out the pause, and returns what Voice then said. */
async function hear(transcript: string) {
  spoken = []
  const mic = mics[mics.length - 1]
  await act(async () => {
    mic.onstart()
    mic.onresult({ results: [[{ transcript }]] })
  })
  await tick(2000)
  const reply = said()
  if (spoken.length) await finishSpeaking()
  return reply
}
const reviews = () => vi.mocked(api.updateFlagReview).mock.calls.map(([id, data]) => ({ id, ...data }))

async function start(count = 3) {
  vi.mocked(api.getFlags).mockResolvedValue(Array.from({ length: count }, (_, i) => flag(i + 1)))
  render(<ReviewQueue />, { wrapper: MemoryRouter })
  await tick(10)
  fireEvent.click(screen.getByRole('button', { name: 'Voice' }))
  fireEvent.click(screen.getByRole('button', { name: 'Hands-free' }))
  await tick()
  await finishSpeaking()
}

async function answerRight() {
  await hear('b')
  return hear('yes')
}

const ask = 'How well did you know this? Say Guessed, Hard or Knew it.'

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-03-10T12:00:00'))
  localStorage.clear()
  setStudyDataUser('u1')
  mics = []
  spoken = []
  natural.speaking = false
  vi.mocked(listenForInterrupt).mockClear()
  vi.mocked(api.updateFlagReview).mockReset().mockResolvedValue({} as never)
  vi.mocked(api.findTextbookChapters).mockReset().mockResolvedValue([])
  fetchMock.mockReset().mockResolvedValue({ ok: true, status: 200, json: () => Promise.resolve({ answer: 'Waiting delays care.' }) })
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
  vi.stubGlobal('speechSynthesis', { speak: vi.fn((u) => spoken.push(u)), cancel: vi.fn() })
  vi.stubGlobal('SpeechSynthesisUtterance', vi.fn((text: string) => ({ text, onend: null, onerror: null })))
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('the spoken grade', () => {
  it('is asked for, saved, read back and followed by the next question, explaining the undo once', async () => {
    await start()
    expect(await answerRight()).toContain(ask)
    expect(view().getByText('How well did you know this? Say it, or tap.')).toBeInTheDocument()

    const next = await hear('new it')
    expect(next).toContain('Knew it. Say change that if I got it wrong. Question. Stem 2?')
    expect(reviews()).toMatchObject([{ id: 'f1', repetitionCount: 2, intervalDays: 6 }])
    expect(view().getByText('Saved: Knew it')).toBeInTheDocument()
    expect(view().getByText('Back in 6 days')).toBeInTheDocument()
    expect(view().getByText('Say your answer, or “change that”.')).toBeInTheDocument()

    await answerRight()
    expect(view().queryByText(/^Saved:/)).not.toBeInTheDocument()
    expect(await hear('hard')).toMatch(/Hard\. Question\. Stem 3\?/)
  })

  it('does the same on a tap', async () => {
    await start()
    await answerRight()
    await click('Guessed')
    expect(said()).toContain('Guessed. Say change that if I got it wrong.')
    expect(reviews()).toMatchObject([{ id: 'f1', repetitionCount: 0, intervalDays: 1 }])
    expect(view().getByText('Back tomorrow')).toBeInTheDocument()
  })

  it('asks again after a stray phrase, saving nothing and asking nobody', async () => {
    await start()
    await answerRight()
    expect(await hear('the middle one')).toBe("I didn't catch that. Guessed, Hard or Knew it?")
    expect(api.updateFlagReview).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('answers a question, then asks for the grade again', async () => {
    await start()
    await answerRight()
    expect(await hear('why not furosemide')).toContain('Waiting delays care. So, Guessed, Hard or Knew it?')
    expect(view().getByText('You asked: “why not furosemide”')).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(api.updateFlagReview).not.toHaveBeenCalled()
    await hear('hard')
    expect(reviews()).toHaveLength(1)
  })

  it('says how to move on to "next", and never grades a miss', async () => {
    await start()
    await answerRight()
    expect(await hear('next')).toBe('Say Guessed, Hard or Knew it to move on.')
    await hear('knew it')
    await hear('a')
    await hear('yes')
    const before = reviews().length
    expect(await hear('knew it')).toBe("We'll bring this back soon. Say next to go on.")
    expect(reviews()).toHaveLength(before)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('changing the grade', () => {
  it('works it out again from before the first grade, then reads the question from the top', async () => {
    await start()
    await answerRight()
    await hear('knew it')
    expect(await hear('change that')).toBe('Saved as Knew it. What should it be? Guessed, Hard or Knew it.')
    expect(screen.getByRole('dialog', { name: 'Question 1, Pharmacological Therapies' })).toBeInTheDocument()
    expect(view().getByRole('button', { name: 'Knew it' })).toHaveAttribute('aria-pressed', 'true')
    expect(view().getByText(/Then question 2 starts again/)).toBeInTheDocument()

    expect(await hear('um yes')).toBe("I didn't catch that. Guessed, Hard or Knew it?")
    expect(await hear('guessed')).toContain('Guessed. Question. Stem 2?')

    const [first, changed] = reviews()
    expect(first).toMatchObject({ id: 'f1', repetitionCount: 2, intervalDays: 6 })
    // From one repetition, as before the first grade: not a second review on top of it.
    expect(changed).toMatchObject({ id: 'f1', repetitionCount: 0, intervalDays: 1, easinessFactor: expect.closeTo(2.18) })
    expect(Date.parse(changed.lastReviewedAt!)).toBeGreaterThan(Date.parse(first.lastReviewedAt!))
    expect(view().getByText('Saved: Guessed')).toBeInTheDocument()

    // Changed again, and back: still from the same start.
    await click('Change')
    await click('Knew it')
    expect(reviews()[2]).toMatchObject({ repetitionCount: 2, intervalDays: 6, easinessFactor: expect.closeTo(2.6) })
    await click('Change')
    await hear('never mind')
    expect(reviews()).toHaveLength(3)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('replaces a grade still waiting to be sent, so only the last one goes', async () => {
    vi.mocked(api.updateFlagReview).mockRejectedValue(new TypeError('offline'))
    await start()
    await answerRight()
    await hear('knew it')
    await hear('change that')
    await hear('hard')
    const queue = JSON.parse(localStorage.getItem('nclex:sync_queue:user:u1')!)
    expect(queue).toHaveLength(1)
    expect(queue[0].payload).toMatchObject({ id: 'f1', repetitionCount: 2, easinessFactor: expect.closeTo(2.36) })
  })

  it('puts a flag the grade had cleared back in the offline copy', async () => {
    const cleared = { ...flag(1), category: 'GUESSED', repetitionCount: 2, intervalDays: 7 } as FlaggedQuestion
    vi.mocked(api.getFlags).mockResolvedValue([cleared, flag(2)])
    vi.mocked(api.updateFlagReview).mockRejectedValue(new TypeError('offline'))
    render(<ReviewQueue />, { wrapper: MemoryRouter })
    await tick(10)
    fireEvent.click(screen.getByRole('button', { name: 'Voice' }))
    fireEvent.click(screen.getByRole('button', { name: 'Hands-free' }))
    await tick()
    await finishSpeaking()
    const kept = () => savedReviewFlags()!.find((f) => f.id === 'f1')

    await answerRight()
    await hear('knew it')
    expect(kept()).toBeUndefined()
    await hear('change that')
    await hear('guessed')
    expect(kept()).toMatchObject({ category: 'GUESSED', repetitionCount: 0, intervalDays: 3 })
  })

  it('drops a reply still on its way, so that it does not talk over the choice', async () => {
    await start()
    await answerRight()
    await hear('knew it')
    let reply!: (value: unknown) => void
    fetchMock.mockReturnValue(new Promise((resolve) => { reply = resolve }))
    await hear('why is the other one wrong')
    spoken = []
    await click('Change')
    expect(said()).toContain('Saved as Knew it.')
    spoken = []
    await act(async () => { reply({ ok: true, status: 200, json: () => Promise.resolve({ answer: 'Because.' }) }) })
    await tick()
    expect(said()).toBe('')
  })

  it('is heard over Voice, which is saying the same words', async () => {
    await start()
    await answerRight()
    await hear('knew it')
    const whole = 'Say change that if I got it wrong. Say Guessed, Hard or Knew it.'
    const heard = (words: string, saying: string) => {
      const { isCommand, isChoice } = vi.mocked(listenForInterrupt).mock.lastCall![0]
      return judgeHeard(words, whole, isCommand, isChoice, saying).words
    }
    /** Has Voice speak, then checks the words against a phrase without them, and with. */
    const talkOver = (all: string[]) => {
      for (const words of all) {
        expect(heard(words, 'The apical pulse is low.')).toBe(words)
        // Being read at that moment, they are Voice itself.
        expect(heard(words, whole)).toBeUndefined()
      }
    }
    natural.speaking = true
    await click('Repeat')
    talkOver(['change that'])

    natural.speaking = false
    await finishSpeaking()
    await hear('b')
    natural.speaking = true
    spoken = []
    await act(async () => { mics[mics.length - 1].onresult({ results: [[{ transcript: 'yes' }]] }) })
    await tick(2000)
    talkOver(['knew it', 'hard', 'guessed'])
  })

  it('has nothing to change once the next answer is in', async () => {
    await start()
    await answerRight()
    await hear('knew it')
    await answerRight()
    await hear('hard')
    await hear('a')
    await hear('yes')
    expect(await hear('change that')).toBe("There's no grade to change.")
  })
})

describe('after the last question', () => {
  it('reads the grade back, listens once more, then closes to the summary', async () => {
    await start(1)
    await answerRight()
    expect(await hear('hard')).toBe('Hard. Say change that if I got it wrong. That was the last one.')
    expect(view().getByText('Say “change that”, or just wait.')).toBeInTheDocument()
    expect(view().getByText('Hands-free closes by itself.')).toBeInTheDocument()
    expect(await hear('what now')).toBe('Say “change that”, or just wait.')

    await hear('change that')
    expect(view().getByText('Say or tap the right one.')).toBeInTheDocument()
    expect(await hear('knew it')).toBe('Knew it. That was the last one.')

    await tick(12_000)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByText(/Review done\. 1 of 1 right\./)).toBeInTheDocument()
    expect(screen.getByText('In 6 days')).toBeInTheDocument()
    expect(reviews()).toHaveLength(2)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('stays up longer after "Wait"', async () => {
    await start(1)
    await answerRight()
    await hear('hard')
    await click('Wait')
    await tick(30_000)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    await tick(30_000)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('does not carry a "Wait" from before the last grade into the close', async () => {
    await start(1)
    await answerRight()
    await click('Wait')
    await hear('hard')
    await tick(12_000)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('finishes at once on Exit', async () => {
    await start(1)
    await answerRight()
    await click('Knew it')
    await click('Exit')
    expect(screen.getByText(/Review done/)).toBeInTheDocument()
  })
})

describe('the textbook link', () => {
  beforeEach(() => {
    rationale = 'Halos are a sign of toxicity.'
    vi.mocked(api.findTextbookChapters).mockResolvedValue([
      { bookKey: 'pharmacology', href: 'x.xhtml', title: '6.7 Cardiac Glycosides', bookTitle: 'Nursing Pharmacology 3e' },
    ] as never)
  })

  it('comes after the answer only, and pauses hands-free while the book is open', async () => {
    await start()
    const link = /6\.7 Cardiac Glycosides/
    expect(view().queryByRole('button', { name: link })).not.toBeInTheDocument()
    await answerRight()
    await click(link)
    expect(screen.queryByRole('dialog', { name: /^Question/ })).not.toBeInTheDocument()
    const before = mics.length
    spoken = []
    await tick(40_000)
    expect(mics).toHaveLength(before)
    expect(spoken).toHaveLength(0)

    fireEvent.click(screen.getByRole('button', { name: 'Close textbook' }))
    await tick()
    expect(said()).toBe(ask)
    expect(screen.getByRole('dialog', { name: /^Question/ })).toBeInTheDocument()
  })

  /** The book's section, for Listen; the device voice reads it. */
  const servesSection = () => {
    vi.stubGlobal('Audio', class { play = () => Promise.resolve(); pause = () => {} })
    URL.createObjectURL = vi.fn(() => 'blob:silence')
    URL.revokeObjectURL = vi.fn()
    fetchMock.mockImplementation(async (url: string) => {
    if (url.startsWith('/books/')) {
      return new Response('<html xmlns="http://www.w3.org/1999/xhtml"><body><p>Check the pulse.</p><p>Hold the dose.</p></body></html>',
        { headers: { 'content-type': 'application/xhtml+xml' } })
    }
    return new Response(JSON.stringify(url === '/api/voice/voices' ? { voices: [] } : { exam: null }))
    })
  }
  const book = () => within(screen.getByRole('dialog', { name: /^Textbook/ }))
  const listen = async () => {
    await tick(10)
    spoken = []
    fireEvent.click(book().getByRole('button', { name: 'Listen' }))
    await tick(10)
  }
  const reading = () => screen.queryByRole('group', { name: 'Reading aloud' })

  it.each([['on'], ['off']])('reads the section with hands-free still paused, then resumes with the mic %s', async (mic) => {
    servesSection()
    await start()
    await answerRight()
    if (mic === 'off') await click('Mic is on')
    await click(/6\.7 Cardiac Glycosides/)
    const before = mics.length
    await listen()

    expect(said()).toBe('Check the pulse.')
    expect(screen.queryByRole('dialog', { name: /^Question/ })).not.toBeInTheDocument()
    await finishSpeaking()
    expect(said()).toBe('Hold the dose.')
    await tick(40_000)
    expect(mics).toHaveLength(before)

    spoken = []
    fireEvent.click(book().getByRole('button', { name: 'Close textbook' }))
    await tick()
    expect(reading()).not.toBeInTheDocument()
    expect(said()).toBe(ask)
    await finishSpeaking()
    expect(mics).toHaveLength(mic === 'on' ? before + 1 : before)
    expect(view().getByRole('button', { name: `Mic is ${mic}` })).toBeInTheDocument()
  })

  it('stops reading and says the new question when it changes while listening', async () => {
    servesSection()
    const question = (n: number) => flag(n).question as never
    const result = { correct: true, selectedIds: ['B'], topic: 'Pharmacological Therapies', credit: 1, timeTaken: 1 } as never
    const voice = (n: number, answered: boolean) => (
      <VoiceAssistant startHandsFree questionNumber={n} question={question(n)} questionKey={`q${n}`} result={answered ? result : null} />
    )
    const { rerender } = render(voice(1, true), { wrapper: MemoryRouter })
    await tick(10)
    await click(/6\.7 Cardiac Glycosides/)
    await listen()
    expect(reading()).toBeInTheDocument()
    spoken = []
    rerender(voice(2, false))
    await tick()

    expect(reading()).not.toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: /^Textbook/ })).not.toBeInTheDocument()
    expect(said()).toContain('Stem 2?')
  })

  it('does not leave hands-free hidden when the question changes with the book open', async () => {
    const question = (n: number) => flag(n).question as never
    const result = {
      correct: true, selectedIds: ['B'], topic: 'Pharmacological Therapies', credit: 1, timeTaken: 1,
    } as never
    const voice = (n: number, answered: boolean) => (
      <VoiceAssistant startHandsFree questionNumber={n} question={question(n)} questionKey={`q${n}`} result={answered ? result : null} />
    )
    const { rerender } = render(voice(1, true), { wrapper: MemoryRouter })
    await tick(10)
    await click(/6\.7 Cardiac Glycosides/)
    spoken = []
    rerender(voice(2, false))
    await tick()
    expect(screen.getByRole('dialog', { name: /Question|Hands-free/ })).toBeVisible()
    expect(said()).toContain('Stem 2?')
  })
})

describe('the mic button', () => {
  it('turns the mic off, and it stays off until tapped again', async () => {
    await start()
    await click('Mic is on')
    expect(view().getByRole('status')).toHaveTextContent('Your turn')
    const before = mics.length
    await click('Repeat')
    await finishSpeaking()
    expect(mics).toHaveLength(before)
    await click('Mic is off')
    expect(mics).toHaveLength(before + 1)
  })

  it('is not turned on by "Wait"', async () => {
    await start(1)
    await click('Mic is on')
    const before = mics.length
    await click('Wait')
    expect(mics).toHaveLength(before)
    expect(view().getByRole('button', { name: 'Mic is off' })).toBeInTheDocument()
  })

  it('is on as hands-free starts, even if it was turned off in the conversation', async () => {
    vi.mocked(api.getFlags).mockResolvedValue([flag(1)])
    render(<ReviewQueue />, { wrapper: MemoryRouter })
    await tick(10)
    fireEvent.click(screen.getByRole('button', { name: 'Voice' }))
    fireEvent.click(screen.getByRole('button', { name: 'Start talking' }))
    fireEvent.click(screen.getByRole('button', { name: 'Turn mic off' }))
    fireEvent.click(screen.getByRole('button', { name: 'Hands-free' }))
    await tick()
    await finishSpeaking()
    expect(view().getByRole('button', { name: 'Mic is on' })).toBeInTheDocument()
  })
})

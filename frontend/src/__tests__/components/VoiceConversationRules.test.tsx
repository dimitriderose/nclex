/** The rules of a conversation: what the mic does, and when words send. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { useRef, useState } from 'react'
import { render, screen, fireEvent, act } from '@testing-library/react'
import { QuestionCard } from '../../components/QuestionCard'
import type { AnswerResult, QuestionCardHandle } from '../../components/QuestionCard'
import { VoiceAssistant } from '../../components/VoiceAssistant'
import { resetInterrupt } from '../../services/talk-to-interrupt'
import type { GeneratedQuestion } from '../../types/content'

// A natural voice that is speaking, or not, as a test says.
const natural = vi.hoisted(() => {
  const listeners = new Set<() => void>()
  const state = { speaking: false }
  return {
    state,
    listeners,
    set(speaking: boolean) {
      state.speaking = speaking
      listeners.forEach((listener) => listener())
    },
  }
})
vi.mock('../../services/natural-voice', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/natural-voice')>()),
  naturalSpeaking: () => natural.state.speaking,
  onNaturalSpeaking: (listener: () => void) => {
    natural.listeners.add(listener)
    return () => natural.listeners.delete(listener)
  },
}))

const makeQuestion = (id: string, stem: string): GeneratedQuestion => ({
  id, type: 'mc', stem,
  options: [{ id: 'A', text: 'Furosemide', isCorrect: false }, { id: 'B', text: 'Digoxin', isCorrect: true }],
  rationale: 'The apical pulse is low.', ncjmmStep: 'take_action', ncjmmValidated: true,
  topic: 'Pharmacological Therapies', difficulty: 'medium', source: 'OpenStax', sourceKey: 'k',
  createdAt: '2026-01-01T00:00:00Z',
})

let mics: any[] = []
let spoken: any[] = []
let beeps = 0
const fetchMock = vi.fn()

const tick = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
const mic = () => mics[mics.length - 1]
const said = () => spoken.map((u) => u.text).join(' ')
const box = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Type a question' })
const button = (name: string) => screen.getByRole('button', { name })
const gone = (name: string) => expect(screen.queryByRole('button', { name })).not.toBeInTheDocument()
const click = (name: string) => act(async () => { fireEvent.click(button(name)) })
const type = (value: string) => act(async () => { fireEvent.change(box(), { target: { value } }) })
const autoSend = () => screen.getByRole('checkbox', { name: 'Send when I stop talking' })
const status = () => document.querySelector('.voice-state')!.textContent
const bubbles = () => [...document.querySelectorAll('.voice-msg-user')].map((e) => e.textContent)
const bodies = () => fetchMock.mock.calls.filter(([url]) => url === '/api/voice/ask').map(([, init]) => JSON.parse(init.body))
const asked = () => bodies().map((b) => b.question)
const wave = () => document.querySelector<HTMLElement>('.voice-wave')?.dataset.state

const hear = (transcript: string, isFinal = true) => act(async () => {
  mic().onresult({ results: [Object.assign([{ transcript }], { isFinal })] })
})
const browserEnds = () => act(async () => { mic().onend?.() })
async function finishSpeaking() {
  const last = spoken[spoken.length - 1]
  spoken = []
  await act(async () => { last.onend() })
}
const reply = (body: unknown) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) })
/** A reply that has not arrived. */
function pending() {
  let resolve: (body: unknown) => void = () => {}
  fetchMock.mockImplementationOnce(() => new Promise((r) => { resolve = (body) => r(reply(body)) }))
  return (body: unknown = { answer: 'Answered.' }) => act(async () => { resolve(body) })
}

async function talk(ui = <VoiceAssistant />) {
  const view = render(ui)
  await click('Start talking')
  return view
}

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
  resetInterrupt()
  natural.state.speaking = false
  mics = []
  spoken = []
  beeps = 0
  vi.stubGlobal('AudioContext', vi.fn(() => ({
    currentTime: 0, destination: {}, resume: () => Promise.resolve(),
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
  vi.stubGlobal('SpeechSynthesisUtterance', vi.fn((text: string) => ({ text })))
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('starting and ending', () => {
  it('shows the first-time line until the first conversation on this device', async () => {
    const line = 'Tap Start talking once, then just talk.'
    const first = render(<VoiceAssistant question={null} />)
    expect(status()).toBe(line)
    expect(box()).toHaveAttribute('placeholder', 'Ask anything')
    expect(button('Send')).toBeDisabled()
    gone('Turn mic off')
    await click('Start talking')
    first.unmount()
    render(<VoiceAssistant question={null} />)
    expect(status()).toBe('')
  })

  it('has the privacy note above the box until the mic has first been opened', async () => {
    const note = () => screen.getByText(/Your browser may send your voice to its maker/)
    const first = render(<VoiceAssistant />)
    expect(note().closest('.voice-bar')).not.toBeNull()
    expect(status()).toBe('')
    await click('Start talking')
    first.unmount()
    render(<VoiceAssistant />)
    expect(note().closest('.voice-bar')).toBeNull()
  })

  it('opens the mic and hides the starters, and the X ends it with the words kept', async () => {
    await talk()
    expect(mics).toHaveLength(1)
    expect(mic().start).toHaveBeenCalled()
    expect(box()).toHaveAttribute('placeholder', 'Listening...')
    expect(status()).toBe('Listening...')
    expect(screen.queryByText('What am I weak on?')).not.toBeInTheDocument()
    expect(button('End conversation')).toHaveAttribute('title', 'End conversation')

    await hear('half a question')
    await click('End conversation')
    expect(mic().abort).toHaveBeenCalled()
    expect(box()).toHaveValue('half a question')
    gone('End conversation')
    await tick(60_000)
    expect(asked()).toEqual([])
    expect(mics).toHaveLength(1)
  })

  it('stops the speech, and drops a reply on its way', async () => {
    await talk()
    await hear('a question')
    await tick(2000)
    await finishSpeaking()
    const answer = pending()
    await hear('another')
    await tick(2000)
    const { signal } = fetchMock.mock.calls[1][1]
    await click('End conversation')
    expect(signal.aborted).toBe(true)
    await answer()
    expect(screen.queryByText('Answered.')).not.toBeInTheDocument()
    gone('End conversation')
  })

  it('offers the X while a typed question is answered, and never opens the mic for one', async () => {
    const answer = pending()
    render(<VoiceAssistant />)
    await type('typed')
    await click('Send')
    expect(status()).toBe('Thinking.')
    await answer()
    expect(status()).toBe('Speaking.')
    const cancels = vi.mocked(window.speechSynthesis.cancel).mock.calls.length
    await click('End conversation')
    expect(vi.mocked(window.speechSynthesis.cancel).mock.calls.length).toBeGreaterThan(cancels)
    gone('End conversation')
    expect(mics).toHaveLength(0)
  })
})

describe('sending after a pause', () => {
  it('waits 2 seconds after the last new word', async () => {
    await talk()
    await hear('what is')
    await tick(1500)
    await hear('what is digoxin')
    await tick(1999)
    expect(asked()).toEqual([])
    await tick(1)
    expect(asked()).toEqual(['what is digoxin'])
  })

  it('waits 6 seconds with Longer, and after an unfinished sentence', async () => {
    localStorage.setItem('voice-pause', 'longer')
    await talk()
    await hear('what is digoxin')
    await tick(5999)
    expect(asked()).toEqual([])
    await tick(1)
    expect(asked()).toHaveLength(1)
  })

  it('waits 6 seconds after "because"', async () => {
    await talk()
    await hear('I ask because')
    await tick(5999)
    expect(asked()).toEqual([])
    await tick(1)
    expect(asked()).toEqual(['I ask because'])
  })

  it('waits only 2 seconds for a command', async () => {
    localStorage.setItem('voice-pause', 'longer')
    await talk()
    await hear('wait')
    await tick(2000)
    expect(screen.getByText('OK. Take your time.')).toBeInTheDocument()
    // Nothing was said, so the mic opened again.
    expect(button('Turn mic off')).toBeInTheDocument()
  })

  it('never sends by itself when unticked, and remembers the choice', async () => {
    const first = await talk()
    fireEvent.click(autoSend())
    expect(localStorage.getItem('voice-auto-send')).toBe('off')
    expect(box()).toHaveAttribute('placeholder', "Listening... press Send when you're done")
    await hear('what is digoxin')
    expect(status()).toBe("Listening... press Send when you're done")
    await tick(20_000)
    expect(asked()).toEqual([])
    first.unmount()
    render(<VoiceAssistant />)
    expect(autoSend()).not.toBeChecked()
  })

  it('keeps the words when ticked again, and starts a fresh wait', async () => {
    await talk()
    fireEvent.click(autoSend())
    await hear('what is digoxin')
    await tick(10_000)
    fireEvent.click(autoSend())
    expect(box()).toHaveValue('what is digoxin')
    await tick(1999)
    expect(asked()).toEqual([])
    await tick(1)
    expect(asked()).toEqual(['what is digoxin'])
  })

  it('works with storage blocked', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked') })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full') })
    await talk()
    expect(autoSend()).toBeChecked()
    fireEvent.click(autoSend())
    expect(autoSend()).not.toBeChecked()
    fireEvent.click(button('Voice settings'))
    fireEvent.click(screen.getByRole('radio', { name: /^Longer/ }))
    expect(screen.getByRole('radio', { name: /^Longer/ })).toBeChecked()
  })

  it('has a Pause setting that is remembered', () => {
    render(<VoiceAssistant />)
    fireEvent.click(button('Voice settings'))
    const group = screen.getByRole('radiogroup', { name: 'Pause before sending' })
    expect(group).toHaveAccessibleDescription(
      'For when Voice sends by itself. Short answers like "B" or "yes" always take 2 seconds.')
    expect(screen.getByRole('radio', { name: /^Normal/ })).toBeChecked()
    expect(screen.getByText('2 seconds')).toBeInTheDocument()
    expect(screen.getByText('6 seconds')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('radio', { name: /^Longer/ }))
    expect(localStorage.getItem('voice-pause')).toBe('longer')
    fireEvent.click(screen.getByRole('radio', { name: /^Normal/ }))
    expect(localStorage.getItem('voice-pause')).toBe('normal')
  })
})

describe('sending now', () => {
  const enter = (target: Element = document.body) => act(async () => { fireEvent.keyDown(target, { key: 'Enter' }) })

  it('goes by the arrow, or Enter with nothing focused', async () => {
    await talk()
    await hear('one')
    await click('Send')
    await finishSpeaking()
    await hear('two')
    await enter()
    expect(asked()).toEqual(['one', 'two'])
  })

  it('leaves Enter to a button that has focus, and to a dialog', async () => {
    await talk()
    await hear('words')
    fireEvent.click(autoSend())
    act(() => button('Voice settings').focus())
    await enter(button('Voice settings'))
    act(() => button('Voice settings').blur())
    await enter()
    for (const modifier of ['shiftKey', 'ctrlKey', 'metaKey', 'altKey']) {
      fireEvent.keyDown(document.body, { key: 'Enter', [modifier]: true })
    }
    expect(asked()).toEqual(['words'])

    await finishSpeaking()
    await hear('more words')
    fireEvent.click(button('Voice settings'))
    act(() => (document.activeElement as HTMLElement).blur())
    await enter()
    expect(asked()).toEqual(['words'])
  })

  it('gives a guess up to a second to become final', async () => {
    await talk()
    await hear('what is the joxin', false)
    await click('Send')
    expect(mic().stop).toHaveBeenCalled()
    await click('Send')
    await tick(999)
    expect(asked()).toEqual([])
    await tick(1)
    expect(asked()).toEqual(['what is the joxin'])
  })

  it('sends as soon as the words are final, or the recognition ends', async () => {
    await talk()
    await hear('what is the joxin', false)
    await click('Send')
    await hear('what is digoxin')
    expect(asked()).toEqual(['what is digoxin'])
    await tick()
    await finishSpeaking()
    await hear('and a', false)
    await click('Send')
    await browserEnds()
    expect(asked()).toEqual(['what is digoxin', 'and a'])
  })

  it('does not wait once the mic is off', async () => {
    await talk()
    await hear('a guess', false)
    await click('Turn mic off')
    await click('Send')
    expect(asked()).toEqual(['a guess'])
  })
})

describe('while Voice is thinking', () => {
  it('keeps the mic on, on a new recognition', async () => {
    const answer = pending()
    await talk()
    await hear('first')
    await tick(2000)
    expect(mics).toHaveLength(2)
    expect(mics[0].abort).toHaveBeenCalled()
    expect(status()).toBe('Thinking. Keep talking to add more.')
    expect(wave()).toBe('thinking')
    expect(document.querySelector('.voice-bar')).toHaveClass('busy')
    // The browser ending it does not close it, even after a long wait.
    await tick(40_000)
    await browserEnds()
    await tick(250)
    expect(mics).toHaveLength(3)
    await answer()
    expect(mic().abort).toHaveBeenCalled()
  })

  it('joins what follows to the question, and asks once', async () => {
    const answer = pending()
    await talk()
    await hear('what is the difference between left')
    await tick(6000)
    const { signal } = fetchMock.mock.calls[0][1]
    await hear('and right heart failure')
    // Not yet dropped: the words may turn out to be nothing.
    expect(signal.aborted).toBe(false)
    expect(status()).toBe('Thinking. Keep talking to add more.')
    await answer()
    expect(screen.queryByText('Answered.')).not.toBeInTheDocument()
    await tick(2000)
    expect(signal.aborted).toBe(true)
    const joined = 'what is the difference between left and right heart failure'
    expect(asked()[1]).toBe(joined)
    expect(bubbles()).toEqual([joined])
    expect(bodies()[1].conversationHistory).toEqual([])
    await finishSpeaking()
    await hear('why')
    await tick(2000)
    expect(bodies()[2].conversationHistory).toEqual([
      { role: 'user', content: joined }, { role: 'assistant', content: 'Think about the pulse.' },
    ])
  })

  it('joins on Send when unticked', async () => {
    pending()
    await talk()
    fireEvent.click(autoSend())
    await hear('left')
    await click('Send')
    await hear('and right')
    expect(status()).toBe("Listening... press Send when you're done")
    await click('Send')
    expect(asked()).toEqual(['left', 'left and right'])
    expect(bubbles()).toEqual(['left and right'])
  })

  it('runs a command instead of joining it', async () => {
    const answer = pending()
    await talk()
    await hear('tell me about sepsis')
    await tick(2000)
    await hear('wait')
    await tick(2000)
    await answer()
    expect(asked()).toEqual(['tell me about sepsis'])
    expect(bubbles()).toEqual(['tell me about sepsis', 'wait'])
    expect(screen.queryByText('Answered.')).not.toBeInTheDocument()
    expect(status()).toBe('Listening...')
  })

  it('shows the held reply, unspoken, if reading something drops the added words', async () => {
    const answer = pending()
    await talk(<VoiceAssistant question={makeQuestion('q1', 'Stem?')} />)
    await hear('a hint')
    await tick(2000)
    await hear('and')
    await answer()
    await click('Read question')
    expect(screen.getByText('Answered.')).toBeInTheDocument()
    expect(said()).not.toContain('Answered.')
    expect(status()).toBe('Speaking. Tap the mic to interrupt.')
    await finishSpeaking()
    expect(status()).toBe('Listening...')
  })

  it.each([
    ['revised to nothing', async () => { await hear('', false) }],
    ['cleared from the box', async () => { await type('') }],
  ])('delivers the reply as usual when the new words are %s', async (_name, vanish) => {
    const answer = pending()
    await talk()
    await hear('first')
    await tick(2000)
    await hear('uh', false)
    await answer()
    expect(screen.queryByText('Answered.')).not.toBeInTheDocument()
    await vanish()
    expect(screen.getByText('Answered.')).toBeInTheDocument()
    expect(said()).toContain('Answered.')
    expect(status()).toBe('Speaking. Tap the mic to interrupt.')
    expect(asked()).toEqual(['first'])
  })

  it('does not hang on noise that vanishes before the reply', async () => {
    const answer = pending()
    await talk()
    await hear('first')
    await tick(2000)
    await hear('uh', false)
    await hear('', false)
    await answer()
    expect(screen.getByText('Answered.')).toBeInTheDocument()
    await finishSpeaking()
    await tick(30_000)
    expect(status()).toBe('It was quiet, so the mic is off.')
  })

  it('keeps listening, and counts the quiet, when a send ends with no words', async () => {
    await talk()
    await hear('uh', false)
    await click('Send')
    await hear('')
    expect(asked()).toEqual([])
    expect(button('Turn mic off')).toBeInTheDocument()
    await tick(30_000)
    expect(status()).toBe('It was quiet, so the mic is off.')
  })

  it('does not drop a reply for text typed in the box', async () => {
    const answer = pending()
    await talk()
    await hear('first')
    await tick(2000)
    await type('my next one')
    await click('Turn mic on')
    await answer()
    expect(screen.getByText('Answered.')).toBeInTheDocument()
    expect(box()).toHaveValue('my next one')
    await finishSpeaking()
    await tick(10_000)
    expect(asked()).toEqual(['first'])
    expect(box()).toHaveValue('my next one')
  })

  describe.each([['before', true], ['after', false]])('ending with words unsent, the reply arriving %s', (_when, early) => {
    it.each([
      ['the panel is hidden', async (view: ReturnType<typeof render>) => {
        await act(async () => { view.rerender(<VoiceAssistant question={makeQuestion('q1', 'Stem?')} active={false} />) })
        await act(async () => { view.rerender(<VoiceAssistant question={makeQuestion('q1', 'Stem?')} />) })
      }],
      ['hands-free is turned on and off', async () => {
        await click('Hands-free')
        await click('Exit')
      }],
    ])('is not left thinking when %s', async (_name, finish) => {
      const answer = pending()
      const view = await talk(<VoiceAssistant question={makeQuestion('q1', 'Stem?')} />)
      await hear('first')
      await tick(2000)
      await hear('and')
      if (early) await answer()
      await finish(view)
      if (!early) await answer()
      expect(screen.getByText('Answered.')).toBeInTheDocument()
      expect(status()).not.toContain('Thinking')
      await type('again')
      expect(button('Send')).toBeEnabled()
    })

    it('is not left thinking when a suggestion is opened', async () => {
      fetchMock.mockImplementationOnce(() => reply({
        answer: 'Watch this.', suggestions: [{ kind: 'VIDEO', title: 'A video', detail: 'x', url: 'https://www.youtube.com/results?search_query=digoxin' }],
      }))
      await talk()
      await hear('show me')
      await tick(2000)
      await finishSpeaking()
      const answer = pending()
      await hear('first')
      await tick(2000)
      await hear('and')
      if (early) await answer()
      await act(async () => { fireEvent.click(screen.getByRole('link', { name: /A video/ })) })
      if (!early) await answer()
      expect(screen.getByText('Answered.')).toBeInTheDocument()
      expect(status()).not.toContain('Thinking')
      expect(button('Send')).toBeEnabled()
    })
  })

  it('drops the hold once the heard words are typed over', async () => {
    const answer = pending()
    await talk()
    await hear('first')
    await tick(2000)
    await hear('and')
    await answer()
    await type('something else')
    expect(screen.getByText('Answered.')).toBeInTheDocument()
    await click('Send')
    expect(asked()).toEqual(['first', 'something else'])
  })

  it('keeps the hold while a heard word is being fixed', async () => {
    const answer = pending()
    await talk()
    await hear('first')
    await tick(2000)
    await hear('what about the joxin')
    await answer()
    for (const value of ['what about the oxin', 'what about the xin', 'what about the digoxin']) await type(value)
    expect(screen.queryByText('Answered.')).not.toBeInTheDocument()
    await click('Send')
    expect(asked()).toEqual(['first', 'first what about the digoxin'])
  })

  it('does not take what is typed over the heard words, after typed ones, as heard', async () => {
    const answer = pending()
    await talk()
    await hear('first')
    await tick(2000)
    await type('typed')
    await click('Turn mic on')
    await hear('uh')
    await answer()
    await type('typed more')
    expect(screen.getByText('Answered.')).toBeInTheDocument()
  })

  it('does not hold a reply for typed text once noise after it is revised away', async () => {
    const answer = pending()
    await talk()
    await hear('first')
    await tick(2000)
    await type('typed')
    await click('Turn mic on')
    await hear('uh', false)
    await hear('', false)
    await answer()
    expect(screen.getByText('Answered.')).toBeInTheDocument()
  })

  it.each([
    ['the panel is hidden', async (view: ReturnType<typeof render>) => {
      await act(async () => { view.rerender(<VoiceAssistant question={makeQuestion('q1', 'Stem?')} active={false} />) })
      await act(async () => { view.rerender(<VoiceAssistant question={makeQuestion('q1', 'Stem?')} />) })
    }],
    ['hands-free is turned on and off', async () => {
      await click('Hands-free')
      await click('Exit')
    }],
  ])('only shows a reply still on its way when %s', async (_name, finish) => {
    const answer = pending()
    const view = await talk(<VoiceAssistant question={makeQuestion('q1', 'Stem?')} />)
    await hear('first')
    await tick(2000)
    await finish(view)
    spoken = []
    await answer()
    expect(screen.getByText('Answered.')).toBeInTheDocument()
    expect(said()).not.toContain('Answered.')
  })

  it('leaves the mic off after a typed send, once the student turned it off', async () => {
    await talk()
    await click('Turn mic off')
    await type('typed')
    await click('Send')
    await finishSpeaking()
    expect(button('Turn mic on')).toBeInTheDocument()
    expect(mics).toHaveLength(1)
    // Until they turn it on again.
    await click('Turn mic on')
    await type('more')
    await click('Send')
    await finishSpeaking()
    expect(button('Turn mic off')).toBeInTheDocument()
  })
})

describe('while Voice speaks', () => {
  async function speaking() {
    const view = await talk()
    await hear('a question')
    await tick(2000)
    return view
  }

  it('has the mic off until it is tapped, and opens it again afterwards', async () => {
    await speaking()
    expect(status()).toBe('Speaking. Tap the mic to interrupt.')
    expect(wave()).toBe('speaking')
    expect(mic().abort).toHaveBeenCalled()
    await finishSpeaking()
    expect(button('Turn mic off')).toBeInTheDocument()
    expect(wave()).toBe('listening')
    await hear('next one')
    await tick(2000)
    const cancels = vi.mocked(window.speechSynthesis.cancel).mock.calls.length
    await click('Turn mic on')
    expect(vi.mocked(window.speechSynthesis.cancel).mock.calls.length).toBeGreaterThan(cancels)
    expect(status()).toBe('Listening...')
  })

  describe('and talking can interrupt', () => {
    let track: any
    beforeEach(() => {
      track = { getSettings: () => ({ echoCancellation: 'all' }), stop: vi.fn() }
      vi.stubGlobal('navigator', {
        onLine: true,
        userAgent: 'Mozilla/5.0',
        userAgentData: { mobile: false, platform: 'macOS', brands: [{ brand: 'Chromium', version: '140' }] },
        mediaDevices: { getUserMedia: () => Promise.resolve({ getAudioTracks: () => [track], getTracks: () => [track] }) },
        permissions: { query: () => Promise.resolve({ state: 'granted' }) },
      })
    })
    async function interruptible() {
      const view = await speaking()
      await act(async () => natural.set(true))
      await tick()
      await act(async () => { mic().onstart() })
      return view
    }

    it('says so with the mic shown as on, and takes the words as the next question', async () => {
      await interruptible()
      expect(mic().start).toHaveBeenCalledWith(track)
      expect(status()).toBe('Speaking. Talk to interrupt.')
      expect(button('Turn mic off')).toBeInTheDocument()
      expect(box()).toHaveAttribute('placeholder', 'Listening...')
      const cancels = vi.mocked(window.speechSynthesis.cancel).mock.calls.length
      await hear('what about kidneys')
      expect(vi.mocked(window.speechSynthesis.cancel).mock.calls.length).toBeGreaterThan(cancels)
      expect(track.stop).toHaveBeenCalled()
      expect(box()).toHaveValue('what about kidneys')
      expect(status()).toBe('Listening...')
      await tick(2000)
      expect(asked()[1]).toBe('what about kidneys')
    })

    it('stops listening when the speech ends', async () => {
      await interruptible()
      await act(async () => natural.set(false))
      expect(track.stop).toHaveBeenCalled()
    })

    it('goes on speaking when the mic is tapped off', async () => {
      await interruptible()
      const cancels = vi.mocked(window.speechSynthesis.cancel).mock.calls.length
      await click('Turn mic off')
      expect(track.stop).toHaveBeenCalled()
      expect(vi.mocked(window.speechSynthesis.cancel).mock.calls.length).toBe(cancels)
      expect(status()).toBe('Speaking. Tap the mic to interrupt.')
    })

    it('offers tapping for the rest of the visit once it hears itself', async () => {
      await interruptible()
      await hear('think about the pulse')
      expect(status()).toBe('Speaking. Tap the mic to interrupt.')
      await finishSpeaking()
      await hear('again')
      await tick(2000)
      const opened = mics.length
      await tick()
      expect(mics).toHaveLength(opened)
      expect(status()).toBe('Speaking. Tap the mic to interrupt.')
    })

    it('does not listen outside a conversation', async () => {
      render(<VoiceAssistant />)
      await type('typed')
      await click('Send')
      await act(async () => natural.set(true))
      await tick()
      expect(mics).toHaveLength(0)
    })
  })
})

describe('fixing a word', () => {
  it.each(['focus', 'click'] as const)('closes the mic and stops the send on %s, before any typing', async (how) => {
    await talk()
    await hear('what is the joxin')
    await act(async () => { fireEvent[how](box()) })
    expect(mic().abort).toHaveBeenCalled()
    expect(status()).toBe("Mic is off. Your words won't send by themselves.")
    expect(button('Turn mic on')).toBeInTheDocument()
    expect(wave()).toBeUndefined()
    await tick(60_000)
    expect(asked()).toEqual([])
    expect(box()).toHaveValue('what is the joxin')
  })

  it('appends to the edited words on tapping the mic, which send once new words are heard', async () => {
    await talk()
    await hear('what is the joxin')
    await type('what is digoxin')
    await click('Turn mic on')
    await tick(10_000)
    expect(asked()).toEqual([])
    await hear('for')
    expect(box()).toHaveValue('what is digoxin for')
    await tick(2000)
    expect(asked()).toEqual(['what is digoxin for'])
  })

  it('leaves the mic off when emptied', async () => {
    await talk()
    await hear('oops')
    await type('')
    const opened = mics.length
    await tick(60_000)
    expect(mics).toHaveLength(opened)
    expect(button('Turn mic on')).toBeInTheDocument()
  })

  it('listens again after the reply to the edited words', async () => {
    await talk()
    await type('typed in a conversation')
    await click('Send')
    expect(mics).toHaveLength(1)
    await finishSpeaking()
    expect(mics).toHaveLength(2)
  })
})

describe('when the browser closes the mic', () => {
  it('reopens it before any words until the quiet time ends', async () => {
    await talk()
    await tick(5000)
    await browserEnds()
    await tick(250)
    expect(mics).toHaveLength(2)
  })

  it('reopens it after words and joins the new ones, waiting from the last word', async () => {
    await talk()
    await hear('what is the')
    await tick(3000)
    await browserEnds()
    await tick(250)
    expect(mics).toHaveLength(2)
    expect(box()).toHaveValue('what is the')
    await tick(2749)
    expect(asked()).toEqual([])
    await tick(1)
    expect(asked()).toEqual(['what is the'])
  })

  it('appends what is heard after reopening', async () => {
    await talk()
    await hear('left side')
    await tick(1500)
    await browserEnds()
    await tick(250)
    await hear('and right side')
    await tick(2000)
    expect(asked()).toEqual(['left side and right side'])
  })

  it.each([
    ['after an error', async () => {
      await act(async () => { mic().onerror({ error: 'network' }) })
      await browserEnds()
    }],
    ['when it ends at once 3 times running', async () => {
      for (let i = 0; i < 3; i++) {
        await tick(100)
        await browserEnds()
        await tick(250)
      }
    }],
  ])('turns the mic off %s, and sends nothing by itself', async (_name, fail) => {
    // Long enough that the words are still unsent when it happens.
    localStorage.setItem('voice-pause', 'longer')
    await talk()
    await hear('some words')
    // Past "at once", so that the words' own restart does not count.
    await tick(1100)
    await browserEnds()
    await tick(250)
    await fail()
    await tick(60_000)
    expect(status()).toBe("Mic is off. Your words won't send by themselves.")
    expect(box()).toHaveValue('some words')
    expect(asked()).toEqual([])
  })

  it('turns the mic off when it will not start', async () => {
    vi.stubGlobal('SpeechRecognition', vi.fn(() => ({ start: () => { throw new Error('busy') } })))
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    await talk()
    expect(button('Turn mic on')).toBeInTheDocument()
    expect(status()).toBe("Mic is off. Your words won't send by themselves.")
  })
})

describe('quiet', () => {
  it('ends the conversation after 30 seconds with no words, with nothing spoken', async () => {
    await talk()
    await tick(29_999)
    expect(button('End conversation')).toBeInTheDocument()
    await tick(1)
    expect(status()).toBe('It was quiet, so the mic is off.')
    expect(button('Start talking')).toBeInTheDocument()
    expect(mic().abort).toHaveBeenCalled()
    expect(beeps).toBe(0)
    expect(spoken).toEqual([])
  })

  it('turns the mic off after 30 seconds without new words when unticked, keeping them', async () => {
    await talk()
    fireEvent.click(autoSend())
    await tick(20_000)
    await hear('some words')
    await tick(29_999)
    expect(button('Turn mic off')).toBeInTheDocument()
    await tick(1)
    expect(button('Turn mic on')).toBeInTheDocument()
    expect(box()).toHaveValue('some words')
    expect(beeps).toBe(0)
  })
})

describe('a hidden tab', () => {
  const hide = (hidden: boolean) => act(async () => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  afterEach(() => hide(false))

  it('closes the mic and keeps the words', async () => {
    await talk()
    await hear('some words')
    await hide(true)
    expect(mic().abort).toHaveBeenCalled()
    await tick(60_000)
    expect(asked()).toEqual([])
    expect(box()).toHaveValue('some words')
    await hide(false)
    expect(button('Turn mic on')).toBeInTheDocument()
  })

  it('does not open the mic for the end of a reply', async () => {
    await talk()
    await hear('a question')
    await tick(2000)
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true })
    const opened = mics.length
    await finishSpeaking()
    expect(mics).toHaveLength(opened)
  })

  it('leaves hands-free listening', async () => {
    render(<VoiceAssistant question={makeQuestion('q1', 'Stem?')} />)
    await click('Hands-free')
    await finishSpeaking()
    await hide(true)
    expect(mic().abort).not.toHaveBeenCalled()
  })
})

describe('beside a question', () => {
  const first = makeQuestion('q1', 'First stem?')
  const second = makeQuestion('q2', 'Second stem?')
  function Panel() {
    const [index, setIndex] = useState(0)
    const [result, setResult] = useState<AnswerResult | null>(null)
    const card = useRef<QuestionCardHandle>(null)
    const question = index ? second : first
    return (
      <>
        <QuestionCard key={index} question={question} onAnswer={setResult} voiceRef={card} allowFlag={false} />
        <VoiceAssistant
          question={question} result={result} card={card}
          onNext={() => { setResult(null); setIndex(1) }}
        />
      </>
    )
  }
  const heard = async (words: string) => {
    await hear(words)
    await tick(2000)
  }

  it('reads the result after a spoken yes, then listens', async () => {
    await talk(<Panel />)
    await heard('b')
    await finishSpeaking()
    spoken = []
    await heard('yes')
    expect(said()).toContain('Correct.')
    await finishSpeaking()
    expect(button('Turn mic off')).toBeInTheDocument()
  })

  it('does not read a tapped submit, and keeps the conversation for the next question unread', async () => {
    await talk(<Panel />)
    await act(async () => { fireEvent.click(screen.getByText('Digoxin')) })
    await act(async () => { fireEvent.click(screen.getByText('Submit Answer')) })
    expect(spoken).toEqual([])
    const opened = mics.length
    await heard('next')
    expect(screen.getByText('Second stem?')).toBeInTheDocument()
    expect(spoken).toEqual([])
    expect(mics.length).toBeGreaterThan(opened)
    expect(button('Turn mic off')).toBeInTheDocument()
    expect(asked()).toEqual([])
  })

  it('shows no intro, book card or answer once talking', async () => {
    fetchMock.mockImplementation(() => reply({
      answer: 'A hint.', suggestions: [{ kind: 'PRACTICE', title: 'Practice it', detail: 'x', url: '/?topic=x' }],
    }))
    await talk(<Panel />)
    expect(screen.queryByText(/or type a question about this one/)).not.toBeInTheDocument()
    await heard('a hint please')
    expect(screen.getByText('A hint.')).toBeInTheDocument()
    expect(screen.queryByText('Practice it')).not.toBeInTheDocument()
    expect(JSON.stringify(bodies()[0])).not.toMatch(/isCorrect|rationale|correctAnswer|apical/)
  })

  describe('hands-free', () => {
    const view = () => screen.getByRole('dialog')
    const handsFree = async () => {
      render(<Panel />)
      await click('Hands-free')
      await finishSpeaking()
    }

    it('sends by itself whatever the checkbox says, showing the words first', async () => {
      localStorage.setItem('voice-auto-send', 'off')
      await handsFree()
      await hear('give me a hint')
      expect(view()).toHaveTextContent('Sends when you pause.')
      await tick(2000)
      expect(asked()).toEqual(['give me a hint'])
    })

    it('keeps the words on Wait, for 10 seconds after the tap or the last new word', async () => {
      await handsFree()
      await hear('what is the difference')
      await tick(1000)
      await click('Wait')
      expect(view()).toHaveTextContent('“what is the difference”')
      expect(view()).toHaveTextContent('OK. Take your time.')
      await tick(5000)
      await click('Wait')
      await tick(9999)
      expect(asked()).toEqual([])
      await hear('what is the difference here')
      await tick(9999)
      expect(asked()).toEqual([])
      await tick(1)
      expect(asked()).toEqual(['what is the difference here'])
    })

    it('is the student’s turn if the mic fails on words added to a question', async () => {
      pending()
      await handsFree()
      await hear('tell me more')
      await tick(2000)
      await hear('about it')
      await act(async () => { mic().onerror({ error: 'network' }) })
      expect(screen.getByRole('button', { name: 'Mic is off' })).toBeInTheDocument()
      await click('Repeat')
      // The added words are gone, so the reply to the question is wanted again.
      expect(view()).toHaveTextContent('Thinking')
    })

    it('says the held reply when Repeat drops the added words', async () => {
      const answer = pending()
      await handsFree()
      await hear('tell me more')
      await tick(2000)
      await hear('about it')
      await answer()
      spoken = []
      await click('Repeat')
      expect(said()).toContain('Answered.')
      expect(view()).not.toHaveTextContent('Thinking')
    })

    it('clears leftovers before speaking, with the mic off, so that yes is yes', async () => {
      await handsFree()
      await hear('option')
      await act(async () => { mic().onerror({ error: 'network' }) })
      await act(async () => { fireEvent.click(view().querySelector('.hf-option')!) })
      await finishSpeaking()
      await hear('yes')
      await tick(2000)
      expect(asked()).toEqual([])
      expect(view()).toHaveTextContent('Right answer')
    })

    it('asks about an option tapped while thinking, after a joined question', async () => {
      pending()
      const answer = pending()
      await handsFree()
      await hear('give me a hint')
      await tick(2000)
      await act(async () => { fireEvent.click(view().querySelector('.hf-option')!) })
      await hear('and why')
      await tick(2000)
      spoken = []
      await answer()
      expect(said()).toContain('Submit?')
    })

    it.each([['held', true], ['still on its way', false]])(
      'never shows a hint under the result when it was %s at submit', async (_name, early) => {
        await handsFree()
        const answer = pending()
        await hear('give me a hint')
        await tick(2000)
        await hear('and')
        if (early) await answer()
        await act(async () => { fireEvent.click(view().querySelector('.hf-option')!) })
        await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Submit answer' })) })
        if (!early) await answer()
        expect(view()).toHaveTextContent('The apical pulse is low.')
        expect(view()).not.toHaveTextContent('Answered.')
      })

    it('does not count silence when noise is sent while a question is on its way', async () => {
      await handsFree()
      pending()
      await hear('tell me more')
      await tick(2000)
      expect(asked()).toEqual(['tell me more'])
      await hear('hmm', false)
      await tick(2000)
      expect(mic().stop).toHaveBeenCalled()
      await hear('')
      expect(mic().start).toHaveBeenCalled()
      expect(mic().abort).not.toHaveBeenCalled()
      await tick(60_000)
      expect(beeps).toBe(0)
      expect(said()).not.toContain("I've stopped listening.")
    })

    it('still gives up on silence after noise that vanished', async () => {
      await handsFree()
      await tick(14_500)
      await hear('uh', false)
      await tick(1000)
      await hear('', false)
      await tick(60_000)
      expect(said()).toContain("I've stopped listening.")
      expect(mic().abort).toHaveBeenCalled()
    })

    it('drops unsent words on Repeat', async () => {
      await handsFree()
      await hear('never mind this')
      await click('Repeat')
      await finishSpeaking()
      await tick(5000)
      expect(asked()).toEqual([])
    })

    it('carries kept words on after an error, and sends them', async () => {
      await handsFree()
      await hear('what is a pulse')
      await act(async () => { mic().onerror({ error: 'network' }) })
      await tick(10_000)
      expect(asked()).toEqual([])
      await click('Mic is off')
      await tick(2000)
      expect(asked()).toEqual(['what is a pulse'])
    })

    it('gives back what was typed before it, on Exit, with the mic off', async () => {
      render(<Panel />)
      await type('typed first')
      await click('Hands-free')
      await finishSpeaking()
      await hear('spoken')
      await click('Exit')
      expect(box()).toHaveValue('typed first')
      expect(button('Start talking')).toBeInTheDocument()
    })
  })
})

describe('what is shown and announced', () => {
  it('keeps the heard words out of the status', async () => {
    await talk()
    const line = document.querySelector('.voice-state')!
    expect(line).toHaveAttribute('role', 'status')
    // In the box while empty, so only announced; above the bar once words are there.
    expect(line).toHaveClass('sr-only')
    await hear('secret words')
    expect(line).not.toHaveClass('sr-only')
    expect(line).toHaveTextContent(/^Listening\.\.\.$/)
  })

  it('moves the wave, unless less motion is asked for', async () => {
    const heights = () => [...document.querySelectorAll<HTMLElement>('.voice-wave i')].map((e) => e.style.height).join()
    const first = await talk()
    await tick(80)
    const before = heights()
    await tick(400)
    expect(heights()).not.toBe(before)
    first.unmount()

    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    await talk()
    const still = heights()
    await tick(400)
    expect(heights()).toBe(still)
  })

  it('has no mic controls or checkbox where the browser cannot listen', () => {
    vi.stubGlobal('SpeechRecognition', undefined)
    render(<VoiceAssistant />)
    gone('Start talking')
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    expect(box()).toBeEnabled()
  })
})

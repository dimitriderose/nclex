import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { ChapterReader } from '../../components/ChapterReader'
import { useSpeechRecognition, speak, stopSpeaking } from '../../hooks/useSpeechRecognition'
import { piecesOf, sectionSentences, TABLE_NOTE } from '../../reader/sectionPlayer'
import { examApi } from '../../services/exam-api'
import { wakeNaturalVoice } from '../../services/natural-voice'
import { onReadingStarted } from '../../services/one-voice'
import { saveVoiceURI } from '../../services/speech-voices'

const section = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><head><title>x</title></head><body>
<h1>Digoxin</h1>
<p>Check the pulse.<sup class="footnote">[1]</sup> Hold it under 60.</p>
<figure><img src="a.png" alt="Pill"/><figcaption>Figure 1. A pill.</figcaption></figure>
<table><tbody><tr><td>0.8 to 2</td></tr></tbody></table>
<div class="textbox interactive-content"><p>View it online.</p></div>
<p>Then tell the provider.</p>
<div class="footnotes"><ol><li>A reference.</li></ol></div>
</body></html>`

class FakeAudio {
  static last: FakeAudio
  src = ''
  paused = true
  ended = false
  playbackRate = 1
  defaultPlaybackRate = 1
  preservesPitch = false
  onended: (() => void) | null = null
  onerror: (() => void) | null = null
  onpause: (() => void) | null = null
  play = vi.fn(() => { this.paused = false; return Promise.resolve() })
  pause = vi.fn(() => { this.paused = true })
  constructor() { FakeAudio.last = this }
}

const device = { name: 'Zira', lang: 'en-US', localService: true, voiceURI: 'zira' } as SpeechSynthesisVoice
let spoken: any[]
let requests: { text: string; voice: string; reading: boolean }[]
let speakStatus: number
let voices: SpeechSynthesisVoice[]
const synth = {
  speaking: false,
  pending: false,
  paused: false,
  speak: vi.fn((u: any) => { if (u.text) spoken.push(u) }),
  cancel: vi.fn(),
  getVoices: () => voices,
}

const said = () => requests.map((r) => r.text)
const scrollTo = vi.fn()

async function open() {
  const view = render(<MemoryRouter><ChapterReader bookKey="pharmacology" href="a.xhtml" onOpen={vi.fn()} /></MemoryRouter>)
  await screen.findByRole('button', { name: 'Listen' })
  return view
}

const tap = async (name: string | RegExp) => {
  await act(async () => { fireEvent.click(screen.getByRole('button', { name })) })
}
const finishPiece = async () => { await act(async () => { FakeAudio.last.onended!() }) }
const marked = () => document.querySelector('.listening-block')?.textContent

beforeEach(() => {
  localStorage.clear()
  spoken = []
  requests = []
  speakStatus = 200
  voices = [device]
  synth.cancel.mockClear()
  wakeNaturalVoice()
  vi.stubGlobal('Audio', FakeAudio)
  vi.stubGlobal('speechSynthesis', synth)
  vi.stubGlobal('SpeechSynthesisUtterance', class { constructor(public text: string) {} })
  URL.createObjectURL = vi.fn(() => 'blob:piece')
  URL.revokeObjectURL = vi.fn()
  Element.prototype.scrollTo = scrollTo
  Range.prototype.getBoundingClientRect = () => ({ top: 500, bottom: 520 }) as DOMRect
  scrollTo.mockClear()
  vi.spyOn(examApi, 'getCurrentExam').mockResolvedValue(null)
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    if (url === '/api/voice/voices') return new Response(JSON.stringify({ voices: [{ id: 'heart', name: 'Heart' }] }))
    if (url === '/api/voice/speak') {
      requests.push(JSON.parse(init!.body as string))
      return new Response(new ArrayBuffer(8), { status: speakStatus })
    }
    return new Response(section, { headers: { 'content-type': 'application/xhtml+xml' } })
  })
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  delete (Range.prototype as Partial<Range>).getBoundingClientRect
})

describe('sectionSentences', () => {
  it('says there is a table, and leaves out footnotes, captions and web-only boxes', () => {
    const article = document.createElement('article')
    article.innerHTML = '<p>One.<sup class="footnote">[1]</sup></p><figure><figcaption>Caption.</figcaption></figure>' +
      '<div class="chapter-table"><table><tbody><tr><td>cell</td></tr></tbody></table></div>' +
      '<div class="interactive-content">Online.</div><div class="footnotes">Ref.</div><p>Two.</p>'
    const found = sectionSentences(article)

    expect(found.map((s) => s.text)).toEqual(['One.', TABLE_NOTE, 'Two.'])
    expect(found[2].range().toString()).toBe('Two.')
  })

  it('sends no part that is only punctuation', () => {
    const article = document.createElement('article')
    article.innerHTML = `<p>${'a'.repeat(130)}.</p>`

    expect(piecesOf(sectionSentences(article)).map((p) => p.text)).toEqual(['a'.repeat(130)])
  })

  it('cuts a long sentence into parts the speech service can make in time', () => {
    const article = document.createElement('article')
    article.innerHTML = `<p>${'Monitor the level, '.repeat(20)}and report it.</p>`
    const pieces = piecesOf(sectionSentences(article))

    expect(pieces.length).toBeGreaterThan(2)
    expect(pieces.every((p) => p.text.length <= 130 && p.sentence === 0)).toBe(true)
  })
})

describe('Listen to a section', () => {
  it('reads in the natural voice, a little ahead, highlighting each sentence', async () => {
    const article = await open()
    expect(screen.getByText('About 1 minute')).toBeInTheDocument()

    await tap('Listen')
    await waitFor(() => expect(said()).toHaveLength(3))
    expect(said()).toEqual(['Digoxin', 'Check the pulse.', 'Hold it under 60.'])
    expect(requests[0]).toMatchObject({ voice: 'heart', reading: true })
    expect(marked()).toBe('Digoxin')
    expect(screen.getByRole('button', { name: 'Pause' })).toHaveFocus()

    await finishPiece()
    expect(marked()).toContain('Check the pulse.')
    await finishPiece()
    await finishPiece()
    await waitFor(() => expect(said()).toContain('Then tell the provider.'))
    expect(said()).toContain(TABLE_NOTE)
    expect(said().join(' ')).not.toMatch(/Figure|reference|online|\[1\]/)
    // Each is asked for once.
    expect(new Set(said()).size).toBe(said().length)

    await finishPiece()
    await finishPiece()
    expect(screen.getByRole('button', { name: 'Listen' })).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Reading aloud' })).toBeNull()
    expect(article.container.querySelector('.listening-block')).toBeNull()
  })

  it('pauses, plays, skips and changes speed, and follows only until the student scrolls', async () => {
    const { container } = await open()
    await tap('Listen')
    await waitFor(() => expect(FakeAudio.last.onended).toBeTruthy())
    const audio = FakeAudio.last

    await tap('Pause')
    expect(audio.paused).toBe(true)
    await tap('Play')
    expect(audio.paused).toBe(false)

    await tap('Speed 1. Change speed')
    expect(audio.playbackRate).toBe(1.25)
    await tap(/Change speed/)
    await tap(/Change speed/)
    expect(screen.getByRole('button', { name: /Change speed/ })).toHaveTextContent('0.75×')

    await tap('Forward one sentence')
    expect(marked()).toContain('Check the pulse.')
    expect(audio.playbackRate).toBe(0.75)
    expect(scrollTo).toHaveBeenCalled()
    await tap('Back one sentence')
    expect(marked()).toBe('Digoxin')

    scrollTo.mockClear()
    const scroller = container.querySelector('.chapter-scroll')!
    fireEvent.wheel(scroller)
    await finishPiece()
    expect(scrollTo).not.toHaveBeenCalled()
    await tap('Forward one sentence')
    expect(scrollTo).toHaveBeenCalled()

    for (const gesture of [() => fireEvent.touchMove(scroller), () => fireEvent.keyDown(scroller, { key: 'PageDown' }),
      () => fireEvent.pointerDown(scroller)]) {
      scrollTo.mockClear()
      gesture()
      await finishPiece()
      expect(scrollTo).not.toHaveBeenCalled()
      await tap('Back one sentence')
    }
  })

  it('highlights the sentence itself where the browser can', async () => {
    const highlights = new Map()
    const css = globalThis.CSS
    vi.stubGlobal('CSS', { escape: css.escape, highlights })
    vi.stubGlobal('Highlight', class { range: Range; constructor(range: Range) { this.range = range } })
    const { unmount } = await open()

    await tap('Listen')
    await waitFor(() => expect(highlights.get('section-listen')?.range.toString()).toBe('Digoxin'))
    expect(document.querySelector('.listening-block')).toBeNull()
    unmount()
    expect(highlights.size).toBe(0)
    expect(FakeAudio.last.paused).toBe(true)
  })

  it('goes over to a device voice when the natural one fails, at the speed chosen', async () => {
    speakStatus = 503
    await open()
    await tap('Listen')
    await waitFor(() => expect(spoken).toHaveLength(1))
    expect(spoken[0]).toMatchObject({ text: 'Digoxin', rate: 1, voice: device })

    await act(async () => spoken[0].onend())
    expect(spoken[1].text).toBe('Check the pulse.')
    synth.speaking = true
    await tap(/Change speed/)
    expect(synth.cancel).toHaveBeenCalled()
    expect(spoken[2]).toMatchObject({ text: 'Check the pulse.', rate: 1.25 })
    synth.speaking = false
    await tap('Pause')
    await tap('Play')
    expect(spoken[3].text).toBe('Check the pulse.')
    // Cancelled by something else on the page.
    await act(async () => spoken[3].onerror({ error: 'interrupted' }))
    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument()
    await tap('Play')
    await act(async () => spoken[4].onerror({ error: 'synthesis-failed' }))
    expect(screen.getByRole('alert')).toHaveTextContent("This can't be read aloud right now.")
  })

  /** Answers the speech requests in turn: after so many ms with a status, or never. The last stays. */
  function speech(...answers: ([number, number] | 'never')[]) {
    const answered = vi.mocked(fetch).getMockImplementation()!
    vi.mocked(fetch).mockImplementation((url, init) => {
      if (url !== '/api/voice/speak') return answered(url, init)
      const answer = answers[Math.min(requests.length, answers.length - 1)]
      requests.push(JSON.parse(init!.body as string))
      if (answer === 'never') return new Promise<Response>(() => {})
      const [ms, status] = answer
      return new Promise<Response>((resolve) =>
        setTimeout(() => resolve(new Response(new ArrayBuffer(8), { status })), ms))
    })
  }
  const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
  const listen = async () => {
    const view = await open()
    vi.useFakeTimers()
    await tap('Listen')
    return view
  }
  const natural = () => {
    expect(FakeAudio.last.onended).toBeTruthy()
    expect(spoken).toHaveLength(0)
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
  }

  it('waits for a slow first sentence while getting ready', async () => {
    speech([5600, 200])
    await listen()
    await wait(5500)
    expect(screen.getByRole('status')).toHaveTextContent('Getting ready')
    expect(spoken).toHaveLength(0)
    await wait(100)
    natural()
  })

  it('asks once more when the first sentence is refused', async () => {
    speech([6000, 503], [1000, 200])
    await listen()
    await wait(7000)
    natural()
    expect(said().slice(0, 2)).toEqual(['Digoxin', 'Digoxin'])
  })

  it('goes to the device voice at once after two failures', async () => {
    speech([0, 503])
    await listen()
    await wait(10)
    expect(spoken[0].text).toBe('Digoxin')
    expect(said()).toEqual(['Digoxin', 'Digoxin'])
  })

  it.each([['never answered', 'never' as const], ['refused too late', [11_000, 503] as [number, number]]])(
    'goes to the device voice after 10 seconds when %s', async (_, answer) => {
      speech(answer)
      await listen()
      await wait(9999)
      expect(spoken).toHaveLength(0)
      await wait(1)
      expect(spoken[0].text).toBe('Digoxin')
      expect(screen.getByRole('status')).toBeEmptyDOMElement()
      await wait(2000)
      expect(said()).toEqual(['Digoxin'])
      expect(spoken).toHaveLength(1)
    })

  it('counts the 10 seconds across both requests', async () => {
    speech([6000, 503], 'never')
    await listen()
    await wait(9999)
    expect(spoken).toHaveLength(0)
    await wait(1)
    expect(spoken[0].text).toBe('Digoxin')
  })

  it('shows it is getting ready after a skip from a pause before the first sound', async () => {
    speech('never')
    await listen()
    await wait(1000)
    await tap('Pause')
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
    await tap('Forward one sentence')
    expect(screen.getByRole('status')).toHaveTextContent('Getting ready')
    await wait(10_000)
    expect(spoken[0].text).toBe('Check the pulse.')
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
  })

  it('does not wait long for a later sentence', async () => {
    speech([0, 200], 'never')
    await listen()
    await wait(10)
    await finishPiece()
    await wait(3999)
    expect(spoken).toHaveLength(0)
    await wait(1)
    expect(spoken[0].text).toBe('Check the pulse.')
  })

  it.each([['closed'], ['paused']])('neither asks again nor speaks when %s while getting ready', async (what) => {
    speech([6000, 503])
    const { unmount } = await listen()
    await wait(1000)
    if (what === 'closed') await act(async () => unmount())
    else await tap('Pause')
    await wait(20_000)

    expect(said()).toEqual(['Digoxin'])
    expect(spoken).toHaveLength(0)
  })

  it("uses the student's device voice when that is what they picked", async () => {
    saveVoiceURI('zira')
    await open()
    await tap('Listen')
    await waitFor(() => expect(spoken).toHaveLength(1))
    expect(requests).toHaveLength(0)
  })

  it('stays unpaused only if not paused while getting ready', async () => {
    let answer!: (exam: null) => void
    await open()
    vi.mocked(examApi.getCurrentExam).mockReturnValue(new Promise((resolve) => { answer = resolve }))
    await tap('Listen')
    await tap('Pause')
    await act(async () => answer(null))
    expect(requests).toHaveLength(0)
    await tap('Play')
    await waitFor(() => expect(said()[0]).toBe('Digoxin'))
  })

  it('is off during an exam', async () => {
    vi.mocked(examApi.getCurrentExam).mockResolvedValue({ expired: false } as never)
    await open()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Listen' })).toBeDisabled())
    expect(screen.getByRole('button', { name: 'Listen' })).toHaveAccessibleDescription('Off during your exam.')
  })

  it('says nothing if an exam has started since the section was opened', async () => {
    await open()
    vi.mocked(examApi.getCurrentExam).mockResolvedValue({ expired: false } as never)
    await tap('Listen')
    expect(screen.getByRole('button', { name: 'Listen' })).toBeDisabled()
    expect(requests).toHaveLength(0)
    expect(spoken).toHaveLength(0)
  })

  it('stops, with no device voice instead, when the server refuses for an exam', async () => {
    speakStatus = 409
    await open()
    await tap('Listen')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Listen' })).toBeDisabled())
    expect(spoken).toHaveLength(0)
    expect(requests).toHaveLength(1)
  })

  it('stops when Voice speaks or opens the mic, and ends Voice when it starts', async () => {
    const ended = vi.fn()
    const off = onReadingStarted(ended)
    await open()
    await tap('Listen')
    expect(ended).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(FakeAudio.last.onended).toBeTruthy())
    const audio = FakeAudio.last
    await act(async () => speak('Hello.'))
    expect(audio.paused).toBe(true)
    expect(screen.queryByRole('group', { name: 'Reading aloud' })).toBeNull()

    vi.stubGlobal('SpeechRecognition', class { start = vi.fn(); abort = vi.fn() })
    let listen!: () => boolean
    function Mic() { listen = useSpeechRecognition().startListening; return null }
    render(<Mic />)
    await tap('Listen')
    await act(async () => { listen() })
    expect(screen.queryByRole('group', { name: 'Reading aloud' })).toBeNull()
    off()
  })

  /** play() that stays pending, and is rejected by a pause as a browser rejects it. */
  function slowPlay(audio: FakeAudio) {
    let reject: ((error: Error) => void) | null = null
    audio.play.mockImplementation(() => {
      audio.paused = false
      return new Promise<void>((_, fail) => { reject = fail })
    })
    audio.pause.mockImplementation(() => {
      audio.paused = true
      reject?.(new DOMException('interrupted', 'AbortError'))
    })
    return (error: Error) => reject!(error)
  }

  const playing = async () => {
    await tap('Listen')
    await waitFor(() => expect(FakeAudio.last.onpause).toBeTruthy())
    return FakeAudio.last
  }

  it.each([['closed'], ['skipped'], ['paused']])('starts no device voice when %s while play() is pending', async (what) => {
    const { unmount } = await open()
    const audio = await playing()
    await tap('Pause')
    slowPlay(audio)
    await tap('Play')
    if (what === 'closed') await act(async () => unmount())
    else await tap(what === 'paused' ? 'Pause' : 'Forward one sentence')

    expect(spoken).toHaveLength(0)
  })

  it('stays paused when paused just as a sentence starts', async () => {
    await open()
    const audio = await playing()
    slowPlay(audio)
    await finishPiece()
    await tap('Pause')

    expect(spoken).toHaveLength(0)
    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument()
  })

  it('starts no device voice if the audio fails while paused', async () => {
    await open()
    const audio = await playing()
    await tap('Pause')
    await act(async () => audio.onerror!())

    expect(spoken).toHaveLength(0)
    await tap('Play')
    await waitFor(() => expect(spoken).toHaveLength(1))
  })

  it('goes to the device voice when play() is refused, and shows a pause the system made', async () => {
    await open()
    const audio = await playing()
    await tap('Pause')
    await tap('Play')
    await waitFor(() => expect(audio.onpause).toBeTruthy())
    await act(async () => { audio.paused = true; audio.onpause!() })
    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument()

    const refuse = slowPlay(audio)
    await tap('Play')
    await act(async () => refuse(new DOMException('no', 'NotAllowedError')))
    expect(spoken).toHaveLength(1)
  })

  it('cannot skip before a voice is chosen, even when paused', async () => {
    let answer!: (exam: null) => void
    await open()
    vi.mocked(examApi.getCurrentExam).mockReturnValueOnce(new Promise((resolve) => { answer = resolve }))
    await tap('Listen')
    await tap('Pause')

    expect(screen.getByRole('button', { name: 'Forward one sentence' })).toBeDisabled()
    await act(async () => answer(null))
    expect(requests).toHaveLength(0)
    expect(spoken).toHaveLength(0)
  })

  it('reads on when the exam check does not answer', async () => {
    await open()
    vi.mocked(examApi.getCurrentExam).mockReturnValue(new Promise(() => {}))
    vi.useFakeTimers()
    await tap('Listen')
    expect(requests).toHaveLength(0)
    await act(() => vi.advanceTimersByTimeAsync(3000))

    expect(said()[0]).toBe('Digoxin')
  })

  it.each([['Play'], ['Forward one sentence']])('checks for an exam again on %s after a pause', async (button) => {
    await open()
    const audio = await playing()
    await tap('Pause')
    audio.play.mockClear()
    vi.mocked(examApi.getCurrentExam).mockResolvedValue({ expired: false } as never)
    await tap(button)

    expect(audio.play).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Listen' })).toBeDisabled()
  })

  it('turns Listen on again once the exam is over', async () => {
    vi.mocked(examApi.getCurrentExam).mockResolvedValue({ expired: false } as never)
    await open()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Listen' })).toBeDisabled())
    vi.mocked(examApi.getCurrentExam).mockResolvedValue(null)
    await act(async () => { window.dispatchEvent(new Event('focus')) })

    expect(screen.getByRole('button', { name: 'Listen' })).toBeEnabled()
  })

  it('stops following when the student follows a link within the text', async () => {
    const { container } = await open()
    await playing()
    const link = document.createElement('a')
    link.setAttribute('href', '#footnote-1')
    container.querySelector('.chapter-content')!.append(link)
    scrollTo.mockClear()
    fireEvent.click(link)
    await finishPiece()

    expect(scrollTo).not.toHaveBeenCalled()
  })

  it("is not cut off when Voice stops without having spoken", async () => {
    saveVoiceURI('zira')
    await open()
    await tap('Listen')
    await waitFor(() => expect(spoken).toHaveLength(1))
    synth.cancel.mockClear()
    stopSpeaking()

    expect(synth.cancel).not.toHaveBeenCalled()
  })

  it('asks for the screen to stay on only while playing', async () => {
    const release = vi.fn(() => Promise.resolve())
    const request = vi.fn(() => Promise.resolve({ released: false, release, addEventListener: vi.fn() }))
    Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request } })
    const { unmount } = await open()
    expect(request).not.toHaveBeenCalled()

    await playing()
    expect(request).toHaveBeenCalledTimes(1)
    expect(release).not.toHaveBeenCalled()
    await tap('Pause')
    expect(release).toHaveBeenCalledTimes(1)
    await tap('Play')
    expect(request).toHaveBeenCalledTimes(2)
    await act(async () => unmount())
    expect(release).toHaveBeenCalledTimes(2)
    delete (navigator as { wakeLock?: unknown }).wakeLock
  })

  it('lets the screen go off when the reading ends', async () => {
    const release = vi.fn(() => Promise.resolve())
    const request = vi.fn(() => Promise.resolve({ released: false, release, addEventListener: vi.fn() }))
    Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request } })
    await open()
    await playing()
    for (let i = 0; i < 12 && FakeAudio.last.onended && screen.queryByRole('group'); i++) await finishPiece()

    expect(screen.queryByRole('group', { name: 'Reading aloud' })).toBeNull()
    expect(release).toHaveBeenCalledTimes(request.mock.calls.length)
    delete (navigator as { wakeLock?: unknown }).wakeLock
  })
})

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const voice = (name: string, localService: boolean) =>
  ({ name, lang: 'en-US', localService, voiceURI: name }) as SpeechSynthesisVoice
const zira = voice('Zira', true)
const google = voice('Google US English', false)
const LIST = [{ id: 'heart', name: 'Heart' }, { id: 'michael', name: 'Michael' }]

const FIRST = 'The first sentence is long enough to stay alone.'
const SECOND = 'The second sentence is also long enough to stay.'
const BOTH = `${FIRST} ${SECOND}`

let devices: SpeechSynthesisVoice[]
let spoken: any[]
let sources: any[]
let requests: { text: string; voice: string; signal: AbortSignal }[]
let listed: unknown
let answer: (text: string) => Promise<unknown>
let audioState: string
let speech: typeof import('../../hooks/useSpeechRecognition')
let natural: typeof import('../../services/natural-voice')

const audio = () => Promise.resolve({ ok: true, status: 200, arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)) })
const failure = (status: number) => () => Promise.resolve({ ok: false, status })
const fetchMock = vi.fn((url: string, init?: RequestInit) => {
  if (url === '/api/voice/voices') {
    return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ voices: listed }) })
  }
  const body = JSON.parse(init!.body as string)
  requests.push({ ...body, signal: init!.signal! })
  return answer(body.text)
})

class FakeAudioContext {
  get state() { return audioState }
  destination = {}
  resume = () => new Promise<void>(() => {})
  decodeAudioData = (_: ArrayBuffer, done: (buffer: unknown) => void) => done({ duration: 2 })
  createBufferSource = () => {
    const source = { connect: vi.fn(), start: vi.fn(), stop: vi.fn(), onended: null as null | (() => void) }
    sources.push(source)
    return source
  }
}

const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms)
const finishSound = async () => {
  sources[sources.length - 1].onended()
  await tick()
}
/** What the device voice was given, without the silent utterance that unlocks it. */
const said = () => spoken.filter((u) => u.text).map((u) => u.text)
const lastUtterance = () => spoken[spoken.length - 1]

const synth = () => ({
  speak: (u: unknown) => spoken.push(u),
  cancel: vi.fn(),
  getVoices: () => devices,
})

async function load() {
  vi.resetModules()
  speech = await import('../../hooks/useSpeechRecognition')
  natural = await import('../../services/natural-voice')
}

async function ready() {
  await load()
  await natural.loadNaturalVoices()
}

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
  devices = [zira, google]
  spoken = []
  sources = []
  requests = []
  listed = LIST
  answer = audio
  audioState = 'running'
  fetchMock.mockClear()
  vi.stubGlobal('fetch', fetchMock)
  vi.stubGlobal('AudioContext', FakeAudioContext)
  vi.stubGlobal('speechSynthesis', synth())
  vi.stubGlobal('SpeechSynthesisUtterance', vi.fn((text: string) => ({ text })))
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('the natural voice', () => {
  it('speaks by default, getting the next sentence while one plays', async () => {
    await ready()
    const onEnd = vi.fn()
    speech.speak(BOTH, onEnd)
    await tick()
    expect(requests.map((r) => [r.text, r.voice])).toEqual([[FIRST, 'heart'], [SECOND, 'heart']])
    expect(sources).toHaveLength(1)
    await finishSound()
    expect(onEnd).not.toHaveBeenCalled()
    await finishSound()
    expect(onEnd).toHaveBeenCalledTimes(1)
    expect(said()).toEqual([])
  })

  it('sends a short first sentence alone, later ones with what follows, and long ones in parts', async () => {
    await ready()
    speech.speak(`Question. A stem of a fair length that goes on and on. Option A. Hold it. ${'long words, '.repeat(20)}`)
    await tick()
    await finishSound()
    await finishSound()
    expect(requests[0].text).toBe('Question.')
    expect(requests[1].text).toBe('A stem of a fair length that goes on and on.')
    expect(requests[2].text).toBe('Option A. Hold it.')
    expect(requests[3].text.length).toBeLessThanOrEqual(130)
  })

  it('speaks in the voice picked, and leaves a picked browser voice alone', async () => {
    await ready()
    localStorage.setItem('voice-name', 'natural:michael')
    speech.speak(FIRST)
    await tick()
    expect(requests[0].voice).toBe('michael')

    localStorage.setItem('voice-name', google.voiceURI)
    speech.speak(FIRST)
    expect(lastUtterance().voice).toBe(google)
    expect(requests).toHaveLength(1)
  })

  it('takes over from a saved voice that the browser no longer has', async () => {
    await ready()
    localStorage.setItem('voice-name', 'gone')
    expect(natural.selectedNaturalVoice()).toBe('heart')
    devices = []
    expect(natural.selectedNaturalVoice()).toBeUndefined()
  })

  it('stops at once, gets nothing more and never reports the end', async () => {
    await ready()
    const onEnd = vi.fn()
    speech.speak(BOTH, onEnd)
    await tick()
    speech.stopSpeaking()
    await tick(60_000)
    expect(sources[0].stop).toHaveBeenCalled()
    expect(requests[1].signal.aborted).toBe(true)
    expect(sources).toHaveLength(1)
    expect(onEnd).not.toHaveBeenCalled()
    expect(said()).toEqual([])
  })

  it('lets the device voice say it when the first sentence is slow', async () => {
    await ready()
    answer = () => new Promise(() => {})
    const onEnd = vi.fn()
    speech.speak(BOTH, onEnd)
    await tick(3900)
    expect(said()).toEqual([])
    await tick(200)
    expect(said()).toEqual([FIRST, SECOND])
    expect(lastUtterance().voice).toBe(zira)
    expect(requests[0].signal.aborted).toBe(true)
    lastUtterance().onend()
    expect(onEnd).toHaveBeenCalledTimes(1)
  })

  it('lets the device voice say the rest after a failure', async () => {
    await ready()
    for (const status of [429, 503]) {
      spoken = []
      natural.wakeNaturalVoice()
      answer = (text) => (text === SECOND ? failure(status)() : audio())
      speech.speak(BOTH)
      await tick()
      await finishSound()
      expect(said()).toEqual([SECOND])
    }
  })

  it('never falls back to an online voice the student did not pick', async () => {
    await ready()
    devices = [google]
    answer = failure(503)
    const onEnd = vi.fn()
    speech.speak(BOTH, onEnd)
    await tick()
    expect(said()).toEqual([])
    expect(onEnd.mock.calls).toEqual([[true]])

    // Nothing else can speak, so it is tried again at once.
    speech.speak(BOTH, onEnd)
    await tick()
    expect(requests.map((r) => r.text)).toEqual([FIRST, FIRST])
  })

  it('reports nothing to say it with where the browser has no voice of its own', async () => {
    vi.stubGlobal('speechSynthesis', undefined)
    await ready()
    answer = failure(503)
    const onEnd = vi.fn()
    speech.speak(FIRST, onEnd)
    await tick()
    expect(onEnd.mock.calls).toEqual([[true]])
  })

  it('uses the device voice for a minute after a failure', async () => {
    await ready()
    answer = failure(503)
    speech.speak(FIRST)
    await tick()
    answer = audio
    spoken = []
    speech.speak(BOTH)
    await tick(59_000)
    expect(said()).toEqual([FIRST, SECOND])
    expect(requests).toHaveLength(1)

    await tick(2000)
    speech.speak(FIRST)
    await tick()
    expect(requests).toHaveLength(2)
  })

  it('tries the natural voice again when the choice changes', async () => {
    await ready()
    answer = failure(503)
    speech.speak(FIRST)
    await tick()
    answer = audio
    localStorage.setItem('voice-name', 'natural:michael')
    speech.applyVoiceChange()
    await tick()
    expect(requests[1].voice).toBe('michael')
  })

  it('waits only so long for a later sentence once the one before it has played', async () => {
    await ready()
    answer = (text) => (text === SECOND ? new Promise(() => {}) : audio())
    speech.speak(BOTH)
    // However long the first one plays, the second is not timed out meanwhile.
    await tick(4500)
    await finishSound()
    await tick(3900)
    expect(said()).toEqual([])
    await tick(200)
    expect(said()).toEqual([SECOND])
  })

  it('tells iOS it is playing while it speaks', async () => {
    const audioSession = { type: 'auto' }
    vi.stubGlobal('navigator', { onLine: true, audioSession })
    await ready()
    speech.speak(FIRST)
    expect(audioSession.type).toBe('playback')
    await tick()
    await finishSound()
    expect(audioSession.type).toBe('auto')

    speech.speak(FIRST)
    speech.stopSpeaking()
    expect(audioSession.type).toBe('auto')
  })

  it('does without an audio session that cannot be set', async () => {
    vi.stubGlobal('navigator', {
      onLine: true,
      audioSession: { set type(_: string) { throw new Error('refused') } },
    })
    await ready()
    speech.speak(FIRST)
    await tick()
    expect(sources).toHaveLength(1)
  })

  it('unlocks the device voice once, from a tap only', async () => {
    await ready()
    speech.speak(FIRST)
    await tick()
    expect(spoken).toHaveLength(0)
    speech.unlockDeviceVoice()
    speech.unlockDeviceVoice()
    expect(spoken.map((u) => u.text)).toEqual([''])
  })

  it('falls back when audio was never unlocked', async () => {
    await ready()
    audioState = 'suspended'
    speech.speak(FIRST)
    await tick(600)
    expect(said()).toEqual([FIRST])
  })

  it('falls back when a sound never reports that it ended', async () => {
    await ready()
    speech.speak(FIRST)
    await tick(6000)
    expect(said()).toEqual([FIRST])
  })

  it('is not used offline', async () => {
    await ready()
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    speech.speak(FIRST)
    expect(said()).toEqual([FIRST])
    expect(requests).toHaveLength(0)
  })

  it('carries on from the current sentence in a newly picked voice', async () => {
    await ready()
    const onEnd = vi.fn()
    speech.speak(BOTH, onEnd)
    await tick()
    await finishSound()

    speech.applyVoiceChange()
    expect(requests).toHaveLength(2)
    localStorage.setItem('voice-name', 'natural:michael')
    speech.applyVoiceChange()
    await tick()
    expect(requests[2]).toMatchObject({ text: SECOND, voice: 'michael' })

    localStorage.setItem('voice-name', zira.voiceURI)
    speech.applyVoiceChange()
    expect(said()).toEqual([SECOND])
    expect(sources[sources.length - 1].stop).toHaveBeenCalled()

    localStorage.setItem('voice-name', 'natural:heart')
    speech.applyVoiceChange()
    await tick()
    expect(requests[3]).toMatchObject({ text: SECOND, voice: 'heart' })
    await finishSound()
    expect(onEnd).toHaveBeenCalledTimes(1)
  })

  it('works where the browser has no voice of its own', async () => {
    vi.stubGlobal('speechSynthesis', undefined)
    await load()
    void natural.loadNaturalVoices()
    const onEnd = vi.fn()
    // The list is still on its way.
    speech.speak(FIRST, onEnd)
    await tick()
    await finishSound()
    expect(onEnd).toHaveBeenCalledTimes(1)

    answer = failure(503)
    speech.speak(FIRST, onEnd)
    await tick()
    expect(onEnd).toHaveBeenCalledTimes(2)
  })

  it('says nothing that was stopped while the list was on its way', async () => {
    vi.stubGlobal('speechSynthesis', undefined)
    await load()
    void natural.loadNaturalVoices()
    speech.speak(FIRST)
    speech.stopSpeaking()
    await tick()
    expect(requests).toHaveLength(0)
  })

  it('is asked about again, a minute after there were none', async () => {
    listed = []
    await ready()
    speech.speak(FIRST)
    expect(said()).toEqual([FIRST])
    expect(fetchMock).toHaveBeenCalledTimes(1)

    listed = LIST
    await tick(61_000)
    const changed = vi.fn()
    const unsubscribe = natural.onNaturalVoices(changed)
    speech.speak(FIRST)
    await tick()
    expect(changed).toHaveBeenCalled()
    expect(natural.naturalVoices()).toEqual(LIST)
    unsubscribe()
    await tick(61_000)
    await natural.loadNaturalVoices()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('stays with the device voice when the list cannot be had', async () => {
    fetchMock.mockImplementationOnce(() => Promise.reject(new Error('offline')))
    await ready()
    expect(natural.naturalVoices()).toEqual([])
  })
})

describe('the book reader', () => {
  it('reads in a device voice when a natural one is saved', async () => {
    localStorage.setItem('voice-name', 'natural:heart')
    vi.stubGlobal('speechSynthesis', { ...synth(), addEventListener: vi.fn(), removeEventListener: vi.fn() })
    vi.resetModules()
    const { renderHook } = await import('@testing-library/react')
    const { useAudioReader } = await import('../../hooks/useAudioReader')
    const { result, unmount } = renderHook(() => useAudioReader())
    expect(result.current.selectedVoiceURI).toBe(zira.voiceURI)
    unmount()
  })
})

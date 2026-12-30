import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'

describe('useSpeechRecognition', () => {
  let mockRecognitionInstance: any
  let MockSpeechRecognition: ReturnType<typeof vi.fn>

  beforeEach(() => {
    vi.resetModules()
    mockRecognitionInstance = {
      start: vi.fn(),
      stop: vi.fn(),
      continuous: false,
      interimResults: false,
      lang: '',
      onstart: null as any,
      onresult: null as any,
      onerror: null as any,
      onend: null as any,
    }
    MockSpeechRecognition = vi.fn(() => mockRecognitionInstance)
    vi.stubGlobal('SpeechRecognition', MockSpeechRecognition)
    vi.stubGlobal('speechSynthesis', {
      speak: vi.fn(),
      cancel: vi.fn(),
    })
    vi.stubGlobal('SpeechSynthesisUtterance', vi.fn().mockImplementation((text: string) => ({
      text,
      rate: 1,
      pitch: 1,
      lang: '',
      onend: null,
    })))
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('returns isSupported true when SpeechRecognition is available', async () => {
    const { useSpeechRecognition } = await import('../../hooks/useSpeechRecognition')
    const { result } = renderHook(() => useSpeechRecognition())
    expect(result.current.isSupported).toBe(true)
  })

  it('returns isSupported false when SpeechRecognition is not available', async () => {
    vi.unstubAllGlobals()
    vi.stubGlobal('speechSynthesis', { speak: vi.fn(), cancel: vi.fn() })
    // No SpeechRecognition in window
    const origSR = (window as any).SpeechRecognition
    const origWebkit = (window as any).webkitSpeechRecognition
    delete (window as any).SpeechRecognition
    delete (window as any).webkitSpeechRecognition

    const { useSpeechRecognition } = await import('../../hooks/useSpeechRecognition')
    const { result } = renderHook(() => useSpeechRecognition())
    expect(result.current.isSupported).toBe(false)

    if (origSR) (window as any).SpeechRecognition = origSR
    if (origWebkit) (window as any).webkitSpeechRecognition = origWebkit
  })

  it('starts listening and updates state', async () => {
    const { useSpeechRecognition } = await import('../../hooks/useSpeechRecognition')
    const { result } = renderHook(() => useSpeechRecognition())

    act(() => {
      result.current.startListening()
    })

    expect(MockSpeechRecognition).toHaveBeenCalled()
    expect(mockRecognitionInstance.start).toHaveBeenCalled()
    expect(mockRecognitionInstance.continuous).toBe(true)
    expect(mockRecognitionInstance.interimResults).toBe(true)
    expect(mockRecognitionInstance.lang).toBe('en-US')

    // Simulate onstart
    act(() => {
      mockRecognitionInstance.onstart()
    })
    expect(result.current.isListening).toBe(true)
  })

  it('processes speech results into transcript', async () => {
    const { useSpeechRecognition } = await import('../../hooks/useSpeechRecognition')
    const { result } = renderHook(() => useSpeechRecognition())

    act(() => {
      result.current.startListening()
    })

    const mockEvent = {
      results: [
        [{ transcript: 'hello ' }],
        [{ transcript: 'world' }],
      ],
      length: 2,
    }

    act(() => {
      mockRecognitionInstance.onresult(mockEvent)
    })

    expect(result.current.transcript).toBe('hello world')
  })

  it('handles speech recognition error', async () => {
    const { useSpeechRecognition } = await import('../../hooks/useSpeechRecognition')
    const { result } = renderHook(() => useSpeechRecognition())

    act(() => {
      result.current.startListening()
    })

    act(() => {
      mockRecognitionInstance.onerror({ error: 'network' })
    })

    expect(result.current.error).toBe('Speech recognition error: network')
    expect(result.current.isListening).toBe(false)
  })

  it('handles recognition end', async () => {
    const { useSpeechRecognition } = await import('../../hooks/useSpeechRecognition')
    const { result } = renderHook(() => useSpeechRecognition())

    act(() => {
      result.current.startListening()
      mockRecognitionInstance.onstart()
    })
    expect(result.current.isListening).toBe(true)

    act(() => {
      mockRecognitionInstance.onend()
    })
    expect(result.current.isListening).toBe(false)
  })

  it('stops listening', async () => {
    const { useSpeechRecognition } = await import('../../hooks/useSpeechRecognition')
    const { result } = renderHook(() => useSpeechRecognition())

    act(() => {
      result.current.startListening()
      mockRecognitionInstance.onstart()
    })

    act(() => {
      result.current.stopListening()
    })

    expect(mockRecognitionInstance.stop).toHaveBeenCalled()
    expect(result.current.isListening).toBe(false)
  })

  it('ignores events from a replaced or cancelled recognition', async () => {
    const instances: any[] = []
    vi.stubGlobal('SpeechRecognition', vi.fn(() => {
      const instance = { start: vi.fn(), stop: vi.fn(), abort: vi.fn() } as any
      instances.push(instance)
      return instance
    }))
    const { useSpeechRecognition } = await import('../../hooks/useSpeechRecognition')
    const { result } = renderHook(() => useSpeechRecognition())

    act(() => result.current.startListening())
    act(() => result.current.startListening())
    const [old, current] = instances
    expect(old.abort).toHaveBeenCalled()

    act(() => {
      current.onstart()
      old.onresult({ results: [[{ transcript: 'stale' }]] })
      old.onerror({ error: 'network' })
      old.onend()
    })
    expect(result.current).toMatchObject({ isListening: true, transcript: '', error: null, endCount: 0 })

    act(() => result.current.cancelListening())
    act(() => {
      current.onstart()
      current.onresult({ results: [[{ transcript: 'late' }]] })
    })
    expect(result.current).toMatchObject({ isListening: false, transcript: '' })
  })

  it('does not report silence or its own abort, and survives a failing start', async () => {
    const { useSpeechRecognition } = await import('../../hooks/useSpeechRecognition')
    const { result } = renderHook(() => useSpeechRecognition())
    act(() => result.current.startListening())
    act(() => mockRecognitionInstance.onerror({ error: 'no-speech' }))
    act(() => mockRecognitionInstance.onerror({ error: 'aborted' }))
    expect(result.current.error).toBeNull()

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    mockRecognitionInstance.start.mockImplementation(() => { throw new Error('already started') })
    mockRecognitionInstance.stop.mockImplementation(() => { throw new Error('stopped') })
    expect(() => act(() => result.current.startListening())).not.toThrow()
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  it('resets transcript', async () => {
    const { useSpeechRecognition } = await import('../../hooks/useSpeechRecognition')
    const { result } = renderHook(() => useSpeechRecognition())

    act(() => {
      result.current.startListening()
      mockRecognitionInstance.onresult({
        results: [[{ transcript: 'hello' }]],
        length: 1,
      })
    })

    act(() => {
      result.current.resetTranscript()
    })

    expect(result.current.transcript).toBe('')
  })

  it('sets error when startListening called without SpeechRecognition support', async () => {
    vi.unstubAllGlobals()
    vi.stubGlobal('speechSynthesis', { speak: vi.fn(), cancel: vi.fn() })
    delete (window as any).SpeechRecognition
    delete (window as any).webkitSpeechRecognition

    const { useSpeechRecognition } = await import('../../hooks/useSpeechRecognition')
    const { result } = renderHook(() => useSpeechRecognition())

    act(() => {
      result.current.startListening()
    })

    expect(result.current.error).toBe('Speech recognition not supported in this browser')
  })

  it('cleans up on unmount', async () => {
    const { useSpeechRecognition } = await import('../../hooks/useSpeechRecognition')
    const { result, unmount } = renderHook(() => useSpeechRecognition())

    act(() => {
      result.current.startListening()
    })

    unmount()

    expect(mockRecognitionInstance.stop).toHaveBeenCalled()
  })
})

describe('speak', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.stubGlobal('speechSynthesis', {
      speak: vi.fn(),
      cancel: vi.fn(),
    })
    vi.stubGlobal('SpeechSynthesisUtterance', vi.fn().mockImplementation((text: string) => ({
      text,
      rate: 1,
      pitch: 1,
      lang: '',
      onend: null,
    })))
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('calls speechSynthesis.speak with utterance', async () => {
    const { speak } = await import('../../hooks/useSpeechRecognition')
    speak('Hello world')
    expect(window.speechSynthesis.cancel).toHaveBeenCalled()
    expect(window.speechSynthesis.speak).toHaveBeenCalled()
  })

  const spoken = () => vi.mocked(window.speechSynthesis.speak).mock.calls.map(([u]) => u as any)

  it('queues one utterance per sentence, keeping decimals whole', async () => {
    const { speak } = await import('../../hooks/useSpeechRecognition')
    speak('Give 2.5 mg now. Is it safe? Yes!')
    expect(spoken().map((u) => u.text)).toEqual(['Give 2.5 mg now.', 'Is it safe?', 'Yes!'])
  })

  it('cuts a very long sentence into short pieces', async () => {
    const { speak } = await import('../../hooks/useSpeechRecognition')
    speak(`${'word, '.repeat(80)}end. ${'x'.repeat(450)}`)
    expect(spoken().length).toBeGreaterThan(3)
    expect(spoken().every((u) => u.text.length <= 200)).toBe(true)
  })

  const voice = (name: string, lang: string, localService: boolean) =>
    ({ name, lang, localService, voiceURI: name }) as SpeechSynthesisVoice
  const local = voice('Samantha', 'en-GB', true)
  const online = voice('Google US English', 'en-US', false)

  function withVoices(...voices: SpeechSynthesisVoice[]) {
    Object.assign(window.speechSynthesis, { getVoices: () => voices })
  }

  it('speaks with the best voice on the device and its language', async () => {
    withVoices(online, local)
    const { speak } = await import('../../hooks/useSpeechRecognition')
    speak('One.')
    expect(spoken()[0]).toMatchObject({ voice: local, lang: 'en-GB' })
  })

  it('says the rest on the device, once, when a chosen online voice fails', async () => {
    withVoices(online, local)
    localStorage.setItem('voice-name', online.voiceURI)
    const { speak } = await import('../../hooks/useSpeechRecognition')
    const onEnd = vi.fn()
    speak('One. Two. Three.', onEnd)
    const [, second, last] = spoken()
    expect(second.voice).toBe(online)
    second.onerror({ error: 'canceled' })
    expect(spoken()).toHaveLength(3)

    second.onerror({ error: 'network' })
    const retried = spoken().slice(3)
    expect(retried.map((u) => u.text)).toEqual(['Two.', 'Three.'])
    expect(retried.every((u) => u.voice === local)).toBe(true)
    // Late events from the failed attempt change nothing.
    last.onend()
    last.onerror({ error: 'network' })
    expect(onEnd).not.toHaveBeenCalled()
    expect(spoken()).toHaveLength(5)

    retried[0].onerror({ error: 'synthesis-failed' })
    retried[1].onend()
    expect(spoken()).toHaveLength(5)
    expect(onEnd).toHaveBeenCalledTimes(1)
    localStorage.clear()
  })

  it("uses the browser's default when listed voices are all online and none was chosen", async () => {
    withVoices(online)
    const { speak } = await import('../../hooks/useSpeechRecognition')
    speak('One.')
    expect(spoken()[0].voice).toBeUndefined()
  })

  it('says the rest in a newly chosen voice, from the current sentence', async () => {
    withVoices(online, local)
    localStorage.setItem('voice-name', online.voiceURI)
    const { speak, applyVoiceChange, stopSpeaking } = await import('../../hooks/useSpeechRecognition')
    const onEnd = vi.fn()
    speak('One. Two. Three.', onEnd)
    spoken()[0].onend()
    applyVoiceChange()
    expect(spoken()).toHaveLength(3)

    localStorage.setItem('voice-name', local.voiceURI)
    applyVoiceChange()
    const rest = spoken().slice(3)
    expect(rest.map((u) => u.text)).toEqual(['Two.', 'Three.'])
    expect(rest.every((u) => u.voice === local)).toBe(true)
    spoken()[2].onend()
    expect(onEnd).not.toHaveBeenCalled()
    rest[0].onend()
    rest[1].onend()
    expect(onEnd).toHaveBeenCalledTimes(1)

    // Nothing is said again once finished or stopped.
    localStorage.setItem('voice-name', online.voiceURI)
    applyVoiceChange()
    speak('Four.')
    stopSpeaking()
    localStorage.setItem('voice-name', local.voiceURI)
    applyVoiceChange()
    expect(spoken()).toHaveLength(6)
    localStorage.clear()
  })

  it('calls onEnd once, after the last sentence', async () => {
    const { speak } = await import('../../hooks/useSpeechRecognition')
    const onEnd = vi.fn()
    speak('One. Two.', onEnd)
    const [first, last] = spoken()
    first.onend()
    expect(onEnd).not.toHaveBeenCalled()
    last.onend()
    last.onend()
    expect(onEnd).toHaveBeenCalledTimes(1)
  })

  it('calls onEnd once on a real error, not on a cancellation', async () => {
    const { speak } = await import('../../hooks/useSpeechRecognition')
    const onEnd = vi.fn()
    speak('One. Two.', onEnd)
    const [first, last] = spoken()
    first.onerror({ error: 'interrupted' })
    expect(onEnd).not.toHaveBeenCalled()
    first.onerror({ error: 'synthesis-failed' })
    last.onend()
    expect(onEnd).toHaveBeenCalledTimes(1)
  })

  it('never calls onEnd of speech that was replaced or stopped', async () => {
    const { speak, stopSpeaking } = await import('../../hooks/useSpeechRecognition')
    const replaced = vi.fn()
    const stopped = vi.fn()
    speak('One.', replaced)
    speak('Two.', stopped)
    stopSpeaking()
    spoken().forEach((u) => u.onend())
    expect(replaced).not.toHaveBeenCalled()
    expect(stopped).not.toHaveBeenCalled()
  })

  it('calls onEnd later when there is nothing to say', async () => {
    vi.useFakeTimers()
    const { speak } = await import('../../hooks/useSpeechRecognition')
    const onEnd = vi.fn()
    speak('  ', onEnd)
    expect(onEnd).not.toHaveBeenCalled()
    vi.runAllTimers()
    expect(onEnd).toHaveBeenCalledTimes(1)
    vi.useRealTimers()
  })

  it('does nothing when speechSynthesis is not available', async () => {
    vi.unstubAllGlobals()
    const origSS = window.speechSynthesis
    Object.defineProperty(window, 'speechSynthesis', { value: undefined, configurable: true, writable: true })

    const { speak } = await import('../../hooks/useSpeechRecognition')
    // Should not throw
    vi.useFakeTimers()
    const onEnd = vi.fn()
    expect(() => speak('test', onEnd)).not.toThrow()
    expect(onEnd).not.toHaveBeenCalled()
    vi.runAllTimers()
    expect(onEnd).toHaveBeenCalledTimes(1)
    vi.useRealTimers()

    Object.defineProperty(window, 'speechSynthesis', { value: origSS, configurable: true, writable: true })
  })
})

describe('stopSpeaking', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.stubGlobal('speechSynthesis', {
      speak: vi.fn(),
      cancel: vi.fn(),
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('calls speechSynthesis.cancel', async () => {
    const { stopSpeaking } = await import('../../hooks/useSpeechRecognition')
    stopSpeaking()
    expect(window.speechSynthesis.cancel).toHaveBeenCalled()
  })
})

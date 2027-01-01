import { describe, it, expect, vi, afterEach } from 'vitest'
import { naturalSpeaking, onNaturalSpeaking, sayNaturally } from '../../services/natural-voice'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('whether a natural voice is speaking', () => {
  const sources: any[] = []
  const stub = () => {
    vi.stubGlobal('AudioContext', vi.fn(() => ({
      state: 'running',
      decodeAudioData: (_: ArrayBuffer, done: (buffer: unknown) => void) => done({ duration: 1 }),
      createBufferSource: () => {
        const source = { connect: vi.fn(), stop: vi.fn(), start: vi.fn(), onended: () => {} }
        sources.push(source)
        return source
      },
    })))
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({
      ok: true, status: 200, arrayBuffer: () => Promise.resolve(new ArrayBuffer(1)),
    })))
  }
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

  it('says so while it plays, and at once when it is stopped', async () => {
    stub()
    const heard = vi.fn()
    const off = onNaturalSpeaking(() => heard(naturalSpeaking()))
    const first = sayNaturally(['One.'], 'heart', new AbortController().signal, () => {})
    await settle()
    expect(naturalSpeaking()).toBe(true)
    sources[0].onended()
    await first
    expect(naturalSpeaking()).toBe(false)

    const controller = new AbortController()
    const second = sayNaturally(['Two.', 'Three.'], 'heart', controller.signal, () => {})
    await settle()
    controller.abort()
    expect(naturalSpeaking()).toBe(false)
    sources[1].onended()
    await second
    expect(heard.mock.calls).toEqual([[true], [false], [true], [false]])
    off()
  })
})

describe('the phrase being read', () => {
  it('is the piece wanted now and the one before it, since words are recognized a little late', async () => {
    const voice = await import('../../services/natural-voice')
    const speech = await import('../../hooks/useSpeechRecognition')
    let at: (index: number) => void = () => {}
    vi.spyOn(voice, 'naturalVoiceForSpeech').mockReturnValue('heart')
    vi.spyOn(voice, 'sayNaturally').mockImplementation((_pieces, _voice, _signal, onPiece) => {
      at = onPiece
      return new Promise(() => {})
    })
    const long = (word: string) => `${word} `.repeat(20).trim() + '.'
    speech.speak(`${long('one')} ${long('two')} ${long('three')}`)
    expect(speech.phraseBeingSaid()).toBe('')
    at(0)
    expect(speech.phraseBeingSaid()).toBe(long('one'))
    at(2)
    expect(speech.phraseBeingSaid()).toBe(`${long('two')} ${long('three')}`)
    speech.stopSpeaking()
    expect(speech.phraseBeingSaid()).toBe('')
  })
})

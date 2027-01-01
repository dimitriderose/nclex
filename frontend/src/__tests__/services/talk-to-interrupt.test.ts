import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { canInterrupt, judgeHeard, listenForInterrupt, resetInterrupt } from '../../services/talk-to-interrupt'

const chrome = (version = '140', extra: object = {}) =>
  ({ mobile: false, platform: 'Windows', brands: [{ brand: 'Chromium', version }], ...extra })

let recognitions: any[]
let track: any
const getUserMedia = vi.fn()
const query = vi.fn()
const refused = (name: string) => Object.assign(new Error(name), { name })

function browser(userAgentData: unknown) {
  vi.stubGlobal('navigator', {
    userAgent: 'Mozilla/5.0', userAgentData, mediaDevices: { getUserMedia }, permissions: { query },
  })
}

beforeEach(() => {
  resetInterrupt()
  recognitions = []
  track = { getSettings: () => ({ echoCancellation: true }), stop: vi.fn() }
  query.mockReset().mockResolvedValue({ state: 'granted' })
  getUserMedia.mockReset().mockResolvedValue({ getAudioTracks: () => [track], getTracks: () => [track] })
  vi.stubGlobal('SpeechRecognition', vi.fn(() => {
    const r = { start: vi.fn(), abort: vi.fn() }
    recognitions.push(r)
    return r
  }))
  browser(chrome())
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('where talking can interrupt', () => {
  it('is desktop Chromium 135 or later', () => {
    expect(canInterrupt()).toBe(true)
    browser(chrome('135'))
    expect(canInterrupt()).toBe(true)
  })

  it.each([
    ['no userAgentData (Safari, Firefox)', undefined],
    ['an older Chromium', chrome('134')],
    ['a phone', chrome('140', { mobile: true })],
    ['Android', chrome('140', { platform: 'Android' })],
    ['another engine', chrome('140', { brands: [{ brand: 'Other', version: '200' }] })],
  ])('is not with %s', (_name, data) => {
    browser(data)
    expect(canInterrupt()).toBe(false)
  })

  it('is not on an Android tablet that asks for the desktop site', () => {
    vi.stubGlobal('navigator', { userAgent: 'Linux; Android 15', userAgentData: chrome(), mediaDevices: { getUserMedia } })
    expect(canInterrupt()).toBe(false)
  })
})

describe('what counts as the student talking', () => {
  const spoken = "Option A. Furosemide. Left heart failure backs blood up into the lungs. That's 2.5 mg."
  const command = (words: string) => /^(b|stop|option a)$/.test(words)
  const choice = (words: string) => /^(b|option a|option b)$/.test(words)
  const judge = (heard: string) => judgeHeard(heard, spoken, command)

  it('ignores one word, its own or not', () => {
    expect(judge('lungs')).toEqual({ echo: false })
    expect(judge('kidneys')).toEqual({ echo: false })
    expect(judge('the kidneys')).toEqual({ echo: false })
    expect(judge('  ')).toEqual({ echo: false })
  })

  it('takes two words that are not Voice’s, from the first of them on', () => {
    expect(judge('what about kidneys')).toEqual({ echo: false, words: 'what about kidneys' })
    expect(judge('the lungs how so')).toEqual({ echo: false, words: 'how so' })
  })

  it('takes a command that Voice did not just say', () => {
    expect(judge('b')).toEqual({ echo: false, words: 'b' })
  })

  it('takes an answer Voice says elsewhere, but not while it is saying it, and never calls it an echo', () => {
    const question = 'Option A. Furosemide. Option B. Digoxin. Say yes to submit.'
    const now = (heard: string, reading: string) =>
      judgeHeard(heard, question, (w) => command(w) || choice(w) || w === 'yes', choice, reading)
    expect(now('option b', 'Option A. Furosemide.')).toEqual({ echo: false, words: 'option b' })
    const ignored = { echo: false, ignored: true }
    expect(now('option b', 'Option B. Digoxin.')).toEqual(ignored)
    expect(now('b', 'Option B. Digoxin.')).toEqual(ignored)
    // Not knowing what is being said, any of it may be.
    expect(judgeHeard('option b', question, choice, choice)).toEqual(ignored)
    // "yes" submits: never taken while it is among Voice's words at all.
    expect(now('yes', 'Option A. Furosemide.')).toEqual(ignored)
  })

  it('knows its own voice, whatever the punctuation and case', () => {
    expect(judge('backs blood up into')).toEqual({ echo: true })
    expect(judge('Heart failure')).toEqual({ echo: true })
    expect(judge('thats 2.5 mg')).toEqual({ echo: true })
    // Garbled here and there, but a run of its words all the same.
    expect(judge('blurp left heart failure fax')).toEqual({ echo: true })
  })
})

describe('listening while Voice speaks', () => {
  const onListening = vi.fn()
  const onInterrupt = vi.fn()
  const listen = () => listenForInterrupt({
    spoken: 'The heart pumps blood.', isCommand: () => false, onListening, onInterrupt,
  })
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
  const hear = (...words: string[]) => recognitions[recognitions.length - 1].onresult({
    results: words.map((transcript) => [{ transcript }]),
  })

  beforeEach(() => vi.clearAllMocks())

  it('asks for all echo cancelled, and runs recognition on that track', async () => {
    listen()
    await settle()
    expect(getUserMedia).toHaveBeenCalledWith({ audio: { echoCancellation: { exact: 'all' } } })
    expect(recognitions[0].start).toHaveBeenCalledWith(track)
    recognitions[0].onstart()
    expect(onListening).toHaveBeenCalledWith(true)
  })

  it.each(['TypeError', 'OverconstrainedError'])('falls back to plain echo cancellation on %s', async (name) => {
    getUserMedia.mockRejectedValueOnce(refused(name))
    listen()
    await settle()
    expect(getUserMedia).toHaveBeenLastCalledWith({ audio: { echoCancellation: true } })
    expect(recognitions[0].start).toHaveBeenCalledWith(track)
  })

  it('does not ask a second time after a refusal', async () => {
    getUserMedia.mockRejectedValue(refused('NotAllowedError'))
    listen()
    await settle()
    expect(getUserMedia).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['not yet granted', () => query.mockResolvedValue({ state: 'prompt' })],
    ['refused', () => query.mockResolvedValue({ state: 'denied' })],
    ['unknown', () => query.mockRejectedValue(new TypeError('no such name'))],
  ])('never prompts: nothing is asked for where the permission is %s', async (_name, stub) => {
    stub()
    listen()
    await settle()
    expect(query).toHaveBeenCalledWith({ name: 'microphone' })
    expect(getUserMedia).not.toHaveBeenCalled()
    expect(onListening).toHaveBeenLastCalledWith(false)
  })

  it.each([false, 'remote-only', undefined])('gives up where the track reports echo cancellation %s', async (value) => {
    track.getSettings = () => ({ echoCancellation: value })
    listen()
    await settle()
    expect(recognitions).toHaveLength(0)
    expect(track.stop).toHaveBeenCalled()
  })

  it('stops the tracks and hands over the words once the student talks', async () => {
    listen()
    await settle()
    hear('what about')
    expect(onInterrupt).toHaveBeenCalledWith('what about')
    expect(recognitions[0].abort).toHaveBeenCalled()
    expect(track.stop).toHaveBeenCalled()
    hear('more words')
    expect(onInterrupt).toHaveBeenCalledTimes(1)
  })

  it('turns itself off for the visit once it hears Voice', async () => {
    listen()
    await settle()
    hear('the heart pumps')
    expect(onInterrupt).not.toHaveBeenCalled()
    expect(track.stop).toHaveBeenCalled()
    expect(canInterrupt()).toBe(false)
  })

  it.each([
    ['in a later result', ['option b', ' option d']],
    ['in the same result', ['option b option d']],
  ])('forgets a command it ignored, before the next one %s', async (_name, next) => {
    listenForInterrupt({
      spoken: 'Option A. Furosemide. Option B. Digoxin. Option D. Aspirin.',
      isCommand: (words) => /^option [abd]$/.test(words), isChoice: () => true,
      saying: () => 'Option B. Digoxin.', onListening, onInterrupt,
    })
    await settle()
    hear('option b')
    expect(onInterrupt).not.toHaveBeenCalled()
    hear(...next)
    // "option d" is not being read, so it is theirs, and "option b" is not part of it.
    expect(onInterrupt).toHaveBeenCalledWith('option d')
  })

  it('still knows an echo that starts with an ignored command', async () => {
    listenForInterrupt({
      spoken: 'Option A. Furosemide.', isCommand: (words) => words === 'option a', onListening, onInterrupt,
    })
    await settle()
    hear('option a')
    hear('option a furosemide')
    expect(onInterrupt).not.toHaveBeenCalled()
    expect(canInterrupt()).toBe(false)
  })

  it('lets the mic go when stopped before it arrives', async () => {
    const stop = listen()
    stop()
    await settle()
    expect(track.stop).toHaveBeenCalled()
    expect(recognitions).toHaveLength(0)
  })

  it.each([
    ['permission is refused', () => getUserMedia.mockRejectedValue(new Error('denied'))],
    ['recognition will not start', () => vi.stubGlobal('SpeechRecognition', vi.fn(() => ({
      start: () => { throw new Error('busy') },
      abort: () => { throw new Error('over') },
    })))],
  ])('stops quietly when %s', async (_name, fail) => {
    fail()
    listen()
    await settle()
    expect(onListening).toHaveBeenLastCalledWith(false)
    expect(onListening).not.toHaveBeenCalledWith(true)
  })

  it('stops at a recognition error, but not for silence', async () => {
    listen()
    await settle()
    recognitions[0].onerror({ error: 'no-speech' })
    expect(track.stop).not.toHaveBeenCalled()
    recognitions[0].onerror({ error: 'network' })
    expect(track.stop).toHaveBeenCalled()
  })

  it('reopens a recognition the browser ends, but not one that ends at once three times running', async () => {
    listen()
    await settle()
    recognitions[0].onend()
    recognitions[1].onend()
    expect(recognitions).toHaveLength(3)
    recognitions[2].onend()
    expect(recognitions).toHaveLength(3)
    expect(track.stop).toHaveBeenCalled()
  })
})

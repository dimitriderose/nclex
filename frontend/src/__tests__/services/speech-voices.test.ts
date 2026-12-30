import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const voice = (name: string, lang = 'en-US', localService = true) =>
  ({ name, lang, localService, voiceURI: name, default: false }) as SpeechSynthesisVoice

const david = voice('Microsoft David - English (United States)')
const zira = voice('Microsoft Zira - English (United States)')
const aria = voice('Microsoft Aria Online (Natural) - English (United States)', 'en-US', false)

function withVoices(...voices: SpeechSynthesisVoice[]) {
  vi.stubGlobal('speechSynthesis', { speak: vi.fn(), cancel: vi.fn(), getVoices: () => voices })
}

const load = () => import('../../services/speech-voices')

beforeEach(() => {
  vi.resetModules()
  localStorage.clear()
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('englishVoices', () => {
  it('keeps English voices once each, best first', async () => {
    const british = voice('Daniel', 'en_GB')
    const plain = voice('Alex', 'EN-us')
    const fred = voice('Fred')
    const samantha = voice('Samantha')
    const premium = voice('Ava (Premium)', 'en-GB')
    withVoices(david, fred, british, voice('Thomas', 'fr-FR'), plain, samantha, premium, samantha)
    const { englishVoices } = await load()
    expect(englishVoices()).toEqual([premium, samantha, plain, british, david, fred])
  })

  it('is empty without speech synthesis or getVoices', async () => {
    vi.stubGlobal('speechSynthesis', { speak: vi.fn(), cancel: vi.fn() })
    const { englishVoices, voiceForSpeech } = await load()
    expect(englishVoices()).toEqual([])
    expect(voiceForSpeech()).toBeUndefined()
    vi.stubGlobal('speechSynthesis', undefined)
    expect(englishVoices()).toEqual([])
  })
})

describe('voiceForSpeech', () => {
  it('never picks an online voice by itself', async () => {
    withVoices(aria, david, zira)
    const { voiceForSpeech } = await load()
    expect(voiceForSpeech()).toBe(zira)
    withVoices(aria)
    expect(voiceForSpeech()).toBeUndefined()
  })

  it('uses the saved voice while the browser still has it', async () => {
    withVoices(aria, david, zira)
    const { voiceForSpeech, saveVoiceURI, savedVoiceURI } = await load()
    saveVoiceURI(aria.voiceURI)
    expect(savedVoiceURI()).toBe(aria.voiceURI)
    expect(localStorage.getItem('voice-name')).toBe(aria.voiceURI)
    expect(voiceForSpeech()).toBe(aria)
    withVoices(david, zira)
    expect(voiceForSpeech()).toBe(zira)
  })

  it('keeps the choice for the visit when storage is blocked', async () => {
    const blocked = () => { throw new Error('blocked') }
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(blocked)
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(blocked)
    withVoices(david, zira)
    const { voiceForSpeech, saveVoiceURI } = await load()
    expect(voiceForSpeech()).toBe(zira)
    saveVoiceURI(david.voiceURI)
    expect(voiceForSpeech()).toBe(david)
  })
})

describe('saved choice', () => {
  it('belongs to the signed-in student, also when it could not be stored', async () => {
    withVoices(david, zira)
    const { saveVoiceURI, savedVoiceURI } = await load()
    const { setStudyDataUser } = await import('../../services/user-study-data')
    setStudyDataUser('u1')
    saveVoiceURI(david.voiceURI)
    expect(localStorage.getItem('voice-name:user:u1')).toBe(david.voiceURI)
    setStudyDataUser('u2')
    expect(savedVoiceURI()).toBeNull()

    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full') })
    saveVoiceURI(zira.voiceURI)
    expect(savedVoiceURI()).toBe(zira.voiceURI)
    setStudyDataUser('u3')
    expect(savedVoiceURI()).toBeNull()
  })

  it('puts Apple novelty voices last', async () => {
    const novelty = ['Eddy', 'Flo', 'Grandma', 'Grandpa', 'Reed', 'Rocko', 'Sandy', 'Shelley']
      .map((name) => voice(`${name} (English (United States))`))
    const plain = voice('Alex')
    withVoices(...novelty, plain)
    const { englishVoices } = await load()
    expect(englishVoices()[0]).toBe(plain)
  })
})

describe('voiceLabels', () => {
  it('drops the clutter and keeps labels apart', async () => {
    const { voiceLabels } = await load()
    expect(voiceLabels([
      aria, zira, voice('Google US English'), voice('Eddy (English (United Kingdom))', 'en-GB'),
      voice('Zira', 'en-US'), voice('Plain', 'en'),
    ])).toEqual(['Aria (US)', 'Zira (US)', 'Google US English', 'Eddy (UK)', 'Zira (US) 2', 'Plain'])
  })
})

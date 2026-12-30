import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act, within } from '@testing-library/react'
import { VoiceAssistant } from '../../components/VoiceAssistant'

vi.mock('../../components/VoiceAssistant.css', () => ({}))

const voice = (name: string, localService: boolean) =>
  ({ name, lang: 'en-US', localService, voiceURI: name }) as SpeechSynthesisVoice
const zira = voice('Microsoft Zira - English (United States)', true)
const google = voice('Google US English', false)
const aria = voice('Microsoft Aria Online (Natural) - English (United States)', false)
const other = voice('Cloud Voice', false)

let voices: SpeechSynthesisVoice[]
let spoken: any[]
let mics: any[]
let listeners: Set<() => void>

beforeEach(() => {
  localStorage.clear()
  voices = [zira, google, aria, other]
  spoken = []
  mics = []
  listeners = new Set()
  vi.stubGlobal('speechSynthesis', {
    speak: (u: unknown) => spoken.push(u),
    cancel: vi.fn(),
    getVoices: () => voices,
    addEventListener: (_: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
  })
  vi.stubGlobal('SpeechSynthesisUtterance', vi.fn((text: string) => ({ text })))
  vi.stubGlobal('SpeechRecognition', vi.fn(() => {
    const mic = { start: vi.fn(), stop: vi.fn(), abort: vi.fn() }
    mics.push(mic)
    return mic
  }))
})

afterEach(() => vi.unstubAllGlobals())

const openSettings = () => fireEvent.click(screen.getByRole('button', { name: 'Voice settings' }))
const show = () => {
  const view = render(<VoiceAssistant />)
  openSettings()
  return view
}
const voiceList = () => screen.queryByRole('radiogroup', { name: 'Voice' })
const radio = (name: string) => within(voiceList()!).getByRole('radio', { name: new RegExp(`^${name.replace(/[()]/g, '\\$&')}$`) })
const chosen = () => within(voiceList()!).queryAllByRole('radio', { checked: true })
const choose = (name: string) => fireEvent.click(radio(name))
const tryIt = (name: string) => fireEvent.click(screen.getByRole('button', { name: `Try it: ${name}` }))
const finishSpeech = () => act(() => spoken[spoken.length - 1].onend())
const stop = () => screen.queryByRole('button', { name: 'Stop speaking' })
const talk = () => fireEvent.click(screen.getByRole('button', { name: 'Tap to talk' }))
const handsFree = () => fireEvent.click(screen.getByRole('checkbox'))
const BROWSER_NOTICE = "This browser's voice may send what Voice says to its maker."

describe('Voice picker', () => {
  it('appears once there are two voices, as they load', () => {
    voices = [zira]
    const { unmount } = show()
    expect(voiceList()).not.toBeInTheDocument()
    voices = [zira, google]
    act(() => listeners.forEach((listener) => listener()))
    expect(radio('Zira (US)')).toBeChecked()
    unmount()
    expect(listeners.size).toBe(0)
  })

  it('groups the voices and says where an online one sends the text', () => {
    show()
    expect(screen.getByRole('group', { name: 'On this device' })).toHaveTextContent('Zira (US)')
    expect(screen.getByRole('group', { name: 'Online (more natural)' })).toHaveTextContent('Aria (US)')
    expect(screen.queryByText(/This voice sends/)).not.toBeInTheDocument()
    for (const [name, maker] of [['Google US English', 'Google'], ['Aria (US)', 'Microsoft'], ['Cloud Voice (US)', "your browser's maker"]]) {
      choose(name)
      expect(screen.getByText(`This voice sends what Voice says to ${maker}.`)).toBeInTheDocument()
    }
    expect(localStorage.getItem('voice-name')).toBe(other.voiceURI)
  })

  it('keeps the list open without natural voices, until it is closed', () => {
    show()
    const more = screen.getByRole('button', { name: 'Voices on this device' })
    expect(more).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(more)
    expect(more).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('group', { name: 'On this device' })).not.toBeInTheDocument()
  })

  it('shows the browser default when no voice is on the device', () => {
    voices = [google, aria]
    show()
    expect(radio('Browser default')).toBeChecked()
    expect(screen.queryByText(/This voice sends/)).not.toBeInTheDocument()
    tryIt('Browser default')
    expect(spoken[spoken.length - 1].voice).toBeUndefined()
    choose('Aria (US)')
    choose('Google US English')
    expect(chosen()).toEqual([radio('Google US English')])
  })

  it('shows one online voice with a notice about the browser default', () => {
    voices = [google]
    show()
    expect(radio('Browser default')).toBeChecked()
    expect(screen.getByText(BROWSER_NOTICE)).toBeInTheDocument()
    choose('Google US English')
    expect(screen.queryByText(BROWSER_NOTICE)).not.toBeInTheDocument()
    expect(screen.getByText('This voice sends what Voice says to Google.')).toBeInTheDocument()
  })

  it('tries a voice without choosing it', () => {
    show()
    tryIt('Google US English')
    expect(spoken[spoken.length - 1]).toMatchObject({ text: "Hi, this is how I'll sound.", voice: google })
    expect(radio('Zira (US)')).toBeChecked()
    expect(localStorage.getItem('voice-name')).toBeNull()
  })

  it('switches what is being said to the newly picked voice', () => {
    show()
    tryIt('Google US English')
    choose('Aria (US)')
    expect(spoken[spoken.length - 1].voice).toBe(aria)
    finishSpeech()
    expect(stop()).not.toBeInTheDocument()
  })

  it('follows a choice made in another tab, with the settings open or not', () => {
    show()
    const elsewhere = (key: string, value: string) => {
      localStorage.setItem('voice-name', value)
      act(() => { window.dispatchEvent(new StorageEvent('storage', { key })) })
    }
    elsewhere('other', google.voiceURI)
    expect(radio('Zira (US)')).toBeChecked()
    elsewhere('voice-name', google.voiceURI)
    expect(radio('Google US English')).toBeChecked()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    elsewhere('voice-name', aria.voiceURI)
    openSettings()
    expect(radio('Aria (US)')).toBeChecked()
  })

  it('cannot be tried while there are unsent words', () => {
    show()
    talk()
    act(() => mics[0].onresult({ resultIndex: 0, results: [Object.assign([{ transcript: 'my words' }], { isFinal: true })] }))
    expect(screen.getByRole('button', { name: 'Try it: Zira (US)' })).toBeDisabled()
  })

  it('tries the voice without opening the mic', () => {
    show()
    tryIt('Zira (US)')
    expect(spoken[spoken.length - 1]).toMatchObject({ text: "Hi, this is how I'll sound.", voice: zira })
    expect(stop()).toBeInTheDocument()
    finishSpeech()
    expect(stop()).not.toBeInTheDocument()
    expect(mics).toHaveLength(0)
  })

  it('closes an open mic first, and reopens it in hands-free only', () => {
    show()
    talk()
    tryIt('Zira (US)')
    expect(mics[0].abort).toHaveBeenCalled()
    finishSpeech()
    expect(mics).toHaveLength(1)

    handsFree()
    tryIt('Zira (US)')
    finishSpeech()
    expect(mics).toHaveLength(1)

    talk()
    tryIt('Zira (US)')
    // A second try while the first is speaking still comes back to listening.
    tryIt('Zira (US)')
    expect(mics[1].abort).toHaveBeenCalled()
    expect(mics).toHaveLength(2)
    finishSpeech()
    expect(mics).toHaveLength(3)
  })
})

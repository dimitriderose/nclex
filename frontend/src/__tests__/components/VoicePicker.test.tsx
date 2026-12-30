import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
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

const picker = () => screen.getByRole('combobox', { name: 'Voice' }) as HTMLSelectElement
const tryIt = () => fireEvent.click(screen.getByRole('button', { name: 'Try it' }))
const finishSpeech = () => act(() => spoken[spoken.length - 1].onend())

describe('Voice picker', () => {
  it('appears once there are two voices, as they load', () => {
    voices = [zira]
    const { unmount } = render(<VoiceAssistant />)
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
    voices = [zira, google]
    act(() => listeners.forEach((listener) => listener()))
    expect(picker().value).toBe(zira.voiceURI)
    unmount()
    expect(listeners.size).toBe(0)
  })

  it('groups the voices and says where an online one sends the text', () => {
    render(<VoiceAssistant />)
    expect(screen.getByRole('group', { name: 'On this device' })).toHaveTextContent('Zira (US)')
    expect(screen.getByRole('group', { name: 'Online (more natural)' })).toHaveTextContent('Aria (US)')
    expect(screen.queryByText(/This voice sends/)).not.toBeInTheDocument()
    for (const [chosen, maker] of [[google, 'Google'], [aria, 'Microsoft'], [other, "your browser's maker"]] as const) {
      fireEvent.change(picker(), { target: { value: chosen.voiceURI } })
      expect(screen.getByText(`This voice sends what Voice says to ${maker}.`)).toBeInTheDocument()
    }
    expect(localStorage.getItem('voice-name')).toBe(other.voiceURI)
  })

  it('shows the browser default when no voice is on the device', () => {
    voices = [google, aria]
    render(<VoiceAssistant />)
    expect(picker().value).toBe('')
    expect(screen.queryByText(/This voice sends/)).not.toBeInTheDocument()
  })

  it('shows one online voice with a notice about the browser default', () => {
    voices = [google]
    render(<VoiceAssistant />)
    const notice = "This browser's voice may send what Voice says to its maker."
    expect(picker().value).toBe('')
    expect(screen.getByText(notice)).toBeInTheDocument()
    fireEvent.change(picker(), { target: { value: google.voiceURI } })
    expect(screen.queryByText(notice)).not.toBeInTheDocument()
    expect(screen.getByText('This voice sends what Voice says to Google.')).toBeInTheDocument()
  })

  it('switches what is being said to the newly picked voice', () => {
    render(<VoiceAssistant />)
    fireEvent.change(picker(), { target: { value: google.voiceURI } })
    tryIt()
    fireEvent.change(picker(), { target: { value: zira.voiceURI } })
    expect(spoken[spoken.length - 1].voice).toBe(zira)
    finishSpeech()
    expect(screen.queryByRole('button', { name: 'Stop Speaking' })).not.toBeInTheDocument()
  })

  it('follows a choice made in another tab', () => {
    render(<VoiceAssistant />)
    const elsewhere = (key: string) => {
      localStorage.setItem('voice-name', google.voiceURI)
      act(() => { window.dispatchEvent(new StorageEvent('storage', { key })) })
    }
    elsewhere('other')
    expect(picker().value).toBe(zira.voiceURI)
    elsewhere('voice-name')
    expect(picker().value).toBe(google.voiceURI)
  })

  it('cannot be tried while there are unsent words', () => {
    render(<VoiceAssistant />)
    fireEvent.click(screen.getByRole('button', { name: /listen/i }))
    act(() => mics[0].onresult({ resultIndex: 0, results: [Object.assign([{ transcript: 'my words' }], { isFinal: true })] }))
    expect(screen.getByRole('button', { name: 'Try it' })).toBeDisabled()
  })

  it('tries the voice without opening the mic', () => {
    render(<VoiceAssistant />)
    tryIt()
    expect(spoken[0]).toMatchObject({ text: "Hi, this is how I'll sound.", voice: zira })
    expect(screen.getByRole('button', { name: 'Stop Speaking' })).toBeInTheDocument()
    finishSpeech()
    expect(screen.queryByRole('button', { name: 'Stop Speaking' })).not.toBeInTheDocument()
    expect(mics).toHaveLength(0)
  })

  it('closes an open mic first, and reopens it in hands-free only', () => {
    render(<VoiceAssistant />)
    fireEvent.click(screen.getByRole('button', { name: /listen/i }))
    tryIt()
    expect(mics[0].abort).toHaveBeenCalled()
    finishSpeech()
    expect(mics).toHaveLength(1)

    fireEvent.click(screen.getByRole('checkbox'))
    tryIt()
    finishSpeech()
    expect(mics).toHaveLength(1)

    fireEvent.click(screen.getByRole('button', { name: /listen/i }))
    tryIt()
    // A second try while the first is speaking still comes back to listening.
    tryIt()
    expect(mics[1].abort).toHaveBeenCalled()
    expect(mics).toHaveLength(2)
    finishSpeech()
    expect(mics).toHaveLength(3)
  })
})

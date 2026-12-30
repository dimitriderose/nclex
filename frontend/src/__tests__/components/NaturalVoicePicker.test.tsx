import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import { VoiceAssistant } from '../../components/VoiceAssistant'

vi.mock('../../components/VoiceAssistant.css', () => ({}))

const voice = (name: string, localService: boolean) =>
  ({ name, lang: 'en-US', localService, voiceURI: name }) as SpeechSynthesisVoice
const zira = voice('Zira', true)
const google = voice('Google US English', false)

let devices: SpeechSynthesisVoice[]
const resume = vi.fn(() => Promise.resolve())

beforeEach(() => {
  localStorage.clear()
  devices = [google]
  vi.stubGlobal('speechSynthesis', { speak: vi.fn(), cancel: vi.fn(), getVoices: () => devices })
  // Made once and kept, so every test gets all of it.
  vi.stubGlobal('AudioContext', vi.fn(() => ({
    state: 'running',
    resume,
    decodeAudioData: (_: ArrayBuffer, done: (buffer: unknown) => void) => done({ duration: 1 }),
    createBufferSource: () => {
      const source = { connect: vi.fn(), stop: vi.fn(), onended: () => {}, start: () => source.onended() }
      return source
    },
  })))
  vi.stubGlobal('SpeechRecognition', vi.fn())
  vi.stubGlobal('SpeechSynthesisUtterance', vi.fn())
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({
    ok: true,
    status: 200,
    json: () => Promise.resolve({ voices: [{ id: 'heart', name: 'Heart' }, { id: 'bella', name: 'Bella' }, { id: 'emma', name: 'Emma' }] }),
  })))
})

afterEach(() => vi.unstubAllGlobals())

const picker = () => screen.getByRole('combobox', { name: 'Voice' }) as HTMLSelectElement
const show = async () => {
  const view = render(<VoiceAssistant />)
  await act(async () => {})
  return view
}

describe('Voice picker with natural voices', () => {
  it('lists them first and starts with the default, with no notice about others', async () => {
    await show()
    const groups = screen.getAllByRole('group').map((group) => group.getAttribute('label'))
    expect(groups).toEqual(['Natural', 'Online'])
    expect(picker().value).toBe('natural:heart')
    expect(screen.queryByRole('option', { name: 'Browser default' })).not.toBeInTheDocument()
    expect(screen.queryByText(/may send|sends what/)).not.toBeInTheDocument()
  })

  it('keeps a picked voice, and says where an online one sends the text', async () => {
    devices = [zira, google]
    await show()
    fireEvent.change(picker(), { target: { value: google.voiceURI } })
    expect(picker().value).toBe(google.voiceURI)
    expect(screen.getByText('This voice sends what Voice says to Google.')).toBeInTheDocument()
    fireEvent.change(picker(), { target: { value: 'natural:bella' } })
    expect(picker().value).toBe('natural:bella')
    expect(screen.queryByText(/sends what/)).not.toBeInTheDocument()
    expect(localStorage.getItem('voice-name')).toBe('natural:bella')
  })

  it('turns audio and the device voice on at a tap', async () => {
    await show()
    fireEvent.click(screen.getByRole('button', { name: 'Try it' }))
    expect(resume).toHaveBeenCalled()
    expect(SpeechSynthesisUtterance).toHaveBeenCalledWith('')
  })

  it('says once that it cannot speak, until something is said again', async () => {
    // Only an online voice that was not picked.
    let working = false
    vi.stubGlobal('fetch', vi.fn((url: string) => Promise.resolve(url === '/api/voice/voices'
      ? { ok: true, status: 200, json: () => Promise.resolve({ voices: [{ id: 'heart', name: 'Heart' }] }) }
      : { ok: working, status: working ? 200 : 503, arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)) })))
    await show()
    const tryIt = async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Try it' }))
      await act(async () => {})
      await act(() => new Promise((resolve) => setTimeout(resolve, 10)))
    }
    const notice = () => screen.queryAllByText("Voice can't speak right now. The text is on screen.")

    await tryIt()
    await tryIt()
    expect(notice()).toHaveLength(1)
    working = true
    await tryIt()
    expect(notice()).toHaveLength(0)
  })
})

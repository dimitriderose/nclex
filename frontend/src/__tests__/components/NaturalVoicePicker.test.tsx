import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, within, fireEvent, act } from '@testing-library/react'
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

const openSettings = () => fireEvent.click(screen.getByRole('button', { name: 'Voice settings' }))
const show = async () => {
  const view = render(<VoiceAssistant />)
  await act(async () => {})
  openSettings()
  return view
}
const radio = (name: string) => screen.getByRole('radio', { name })
const tryVoice = (name: string) => fireEvent.click(screen.getByRole('button', { name: `Try it: ${name}` }))
const more = () => screen.getByRole('button', { name: 'Voices on this device' })

describe('Voice picker with natural voices', () => {
  // First: the device voice is unlocked once, by whichever tap comes first.
  it('turns audio and the device voice on at a tap', async () => {
    await show()
    tryVoice('Heart')
    expect(resume).toHaveBeenCalled()
    expect(SpeechSynthesisUtterance).toHaveBeenCalledWith('')
  })

  it('lists them first and starts with the default, with no notice about others', async () => {
    await show()
    const groups = screen.getAllByRole('group', { hidden: true }).map((group) => group.getAttribute('aria-label'))
    expect(groups).toEqual(['Natural', 'Online'])
    expect(radio('Heart')).toBeChecked()
    expect(more()).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('radio', { name: 'Google US English' })).not.toBeInTheDocument()
    expect(screen.queryByRole('radio', { name: 'Browser default' })).not.toBeInTheDocument()
    // In the settings only: the screen behind has its own privacy note.
    expect(within(screen.getByRole('dialog')).queryByText(/may send|sends what/)).not.toBeInTheDocument()
  })

  it('keeps a picked voice, and says where an online one sends the text', async () => {
    devices = [zira, google]
    const view = await show()
    fireEvent.click(more())
    fireEvent.click(radio('Google US English'))
    expect(radio('Google US English')).toBeChecked()
    expect(screen.getByText('This voice sends what Voice says to Google.')).toBeInTheDocument()
    // Opened again, the list shows the browser voice that is selected.
    view.unmount()
    await show()
    expect(more()).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(radio('Bella'))
    expect(radio('Bella')).toBeChecked()
    expect(screen.queryByText(/sends what/)).not.toBeInTheDocument()
    expect(localStorage.getItem('voice-name')).toBe('natural:bella')
  })

  it('tries a natural voice without choosing it', async () => {
    await show()
    tryVoice('Emma')
    await act(async () => {})
    const asked = vi.mocked(fetch).mock.calls.find(([url]) => url === '/api/voice/speak')!
    expect(JSON.parse(asked[1]!.body as string)).toMatchObject({ voice: 'emma' })
    expect(radio('Heart')).toBeChecked()
    expect(localStorage.getItem('voice-name')).toBeNull()
  })

  it('says once that it cannot speak, until something is said again', async () => {
    // Only an online voice that was not picked.
    let working = false
    vi.stubGlobal('fetch', vi.fn((url: string) => Promise.resolve(url === '/api/voice/voices'
      ? { ok: true, status: 200, json: () => Promise.resolve({ voices: [{ id: 'heart', name: 'Heart' }] }) }
      : { ok: working, status: working ? 200 : 503, arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)) })))
    await show()
    const tryIt = async () => {
      tryVoice('Heart')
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

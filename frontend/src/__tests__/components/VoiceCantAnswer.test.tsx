import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { VoiceAssistant } from '../../components/VoiceAssistant'
import { offlineBank } from '../../services/offline-bank'
import type { GeneratedQuestion } from '../../types/content'

const question: GeneratedQuestion = {
  id: 'q1',
  type: 'mc',
  stem: 'First stem?',
  options: [
    { id: 'A', text: 'Furosemide', isCorrect: false },
    { id: 'B', text: 'Digoxin', isCorrect: true },
  ],
  rationale: 'The apical pulse is low.',
  ncjmmStep: 'take_action',
  ncjmmValidated: true,
  topic: 'Pharmacological Therapies',
  difficulty: 'medium',
  source: 'OpenStax',
  sourceKey: 'k',
  createdAt: '2026-01-01T00:00:00Z',
}

const SERVER_DOWN = "I can't reach the server right now."
const AI_DOWN = "I can't answer right now. The AI service isn't responding."
const SAVED = ' You can still practice saved questions.'
const READ = ' I can still read this question aloud.'

let mics: { start: () => void }[] = []
let spoken: { text: string; onend?: () => void }[] = []
const fetchMock = vi.fn()

const reply = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }))
const unreachable = () => Promise.reject(new TypeError('Failed to fetch'))
const asks = () => fetchMock.mock.calls.filter(([url]) => url === '/api/voice/ask')
const tick = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
const button = (name: string) => screen.queryByRole('button', { name })
const click = async (element: HTMLElement) => {
  fireEvent.click(element)
  await tick()
}
// Long text is said a sentence at a time.
const said = () => spoken.map((u) => u.text).join(' ').trim()
const finishSpeaking = async () => {
  await act(async () => { spoken[spoken.length - 1].onend?.() })
  await tick(1000)
}
const send = async (words: string) => {
  fireEvent.change(screen.getByRole('textbox', { name: 'Type a question' }), { target: { value: words } })
  await click(screen.getByRole('button', { name: 'Send' }))
}
const show = (ui = <VoiceAssistant />) => render(ui, { wrapper: MemoryRouter })

/** The server's answer to Voice; anything else, such as the health check, gets none. */
const server = (ask: () => Promise<Response>) =>
  fetchMock.mockImplementation((url: string) => (url === '/api/voice/ask' ? ask() : unreachable()))

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
  mics = []
  spoken = []
  vi.stubGlobal('fetch', fetchMock)
  vi.stubGlobal('AudioContext', vi.fn(() => ({ resume: () => Promise.resolve() })))
  vi.stubGlobal('SpeechRecognition', vi.fn(() => {
    const mic = { start: vi.fn(), stop: vi.fn(), abort: vi.fn() }
    mics.push(mic)
    return mic
  }))
  vi.stubGlobal('speechSynthesis', { speak: vi.fn((u) => spoken.push(u)), cancel: vi.fn() })
  vi.stubGlobal('SpeechSynthesisUtterance', vi.fn((text: string) => ({ text })))
  offlineBank.setBank([question])
})

afterEach(() => {
  fetchMock.mockReset()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('when Voice cannot answer', () => {
  it.each([
    ['the server does not answer', unreachable, SERVER_DOWN],
    ['a gateway answers in its place', () => reply({}, 502), SERVER_DOWN],
    ['only the AI is down', () => reply({ answer: 'anything', error: true }), AI_DOWN],
  ])('says so where %s, and offers saved questions', async (_, ask, words) => {
    server(ask)
    show()
    await send('what am I weak on')
    expect(screen.getByText(words + SAVED)).toBeInTheDocument()
    expect(screen.getByText('what am I weak on')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Start practicing' })).toHaveAttribute('href', '/practice')
    expect(button('Try again')).toBeInTheDocument()
    expect(said()).toBe(words + SAVED)
  })

  it('offers only to try again where nothing is saved', async () => {
    offlineBank.clearBank()
    server(unreachable)
    show()
    await send('what is digoxin')
    expect(screen.getByText(SERVER_DOWN)).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Start practicing' })).not.toBeInTheDocument()
    expect(button('Try again')).toBeInTheDocument()
  })

  it('words it for a student with no internet, without asking', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    show()
    await send('what is digoxin')
    expect(screen.getByText("You're offline, so I can't answer that." + SAVED)).toBeInTheDocument()
    expect(asks()).toHaveLength(0)
  })

  it('leaves the mic closed after saying it', async () => {
    server(unreachable)
    show()
    await click(screen.getByRole('button', { name: 'Start talking' }))
    await send('what is digoxin')
    const opened = mics.length
    await finishSpeaking()
    await tick(60_000)
    expect(mics).toHaveLength(opened)
    expect(button('Start talking')).toBeInTheDocument()
    expect(said()).toBe(SERVER_DOWN + SAVED)
  })

  it('sends the same words again, replacing the failed reply and leaving it out of the history', async () => {
    server(unreachable)
    show()
    await send('what is digoxin')
    server(() => reply({ answer: 'A cardiac glycoside.' }))
    await click(screen.getByRole('button', { name: 'Try again' }))
    expect(screen.queryByText(SERVER_DOWN + SAVED)).not.toBeInTheDocument()
    expect(screen.getByText('A cardiac glycoside.')).toBeInTheDocument()
    expect(screen.getAllByText('what is digoxin')).toHaveLength(1)
    const body = JSON.parse(asks()[1][1].body)
    expect(body.question).toBe('what is digoxin')
    expect(body.conversationHistory).toEqual([])
    expect(button('Try again')).not.toBeInTheDocument()
  })

  it('shows buttons under the last message only', async () => {
    server(unreachable)
    show()
    await send('what is digoxin')
    await send('what is heparin')
    expect(screen.getAllByRole('button', { name: 'Try again' })).toHaveLength(1)
  })

  it('offers to read an open question, giving nothing away', async () => {
    server(unreachable)
    const { container } = show(<VoiceAssistant question={question} />)
    await send('a hint')
    expect(screen.getByText(SERVER_DOWN + READ)).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Start practicing' })).not.toBeInTheDocument()
    const next = within(container.querySelector<HTMLElement>('.voice-next')!)
    await click(next.getByRole('button', { name: 'Read question' }))
    expect(said()).toContain('First stem?')
    expect(said() + container.textContent).not.toMatch(/apical/)
  })

  it('has both buttons in hands-free, where the mic stays closed too', async () => {
    server(unreachable)
    show(<VoiceAssistant question={question} startHandsFree />)
    await tick()
    await finishSpeaking()
    const view = () => within(screen.getByRole('dialog'))
    await click(view().getByRole('button', { name: 'Wait' }))
    await act(async () => { fireEvent.change(screen.getByRole('textbox', { hidden: true }), { target: { value: 'a hint' } }) })
    await click(screen.getByRole('button', { name: 'Send', hidden: true }))
    const opened = mics.length
    await finishSpeaking()
    await tick(60_000)
    expect(mics).toHaveLength(opened)
    expect(view().getByRole('status')).toHaveTextContent('Your turn')
    expect(view().getByRole('button', { name: 'Read question' })).toBeInTheDocument()
    server(() => reply({ answer: 'Think about the pulse.' }))
    await click(view().getByRole('button', { name: 'Try again' }))
    expect(view().getByText('Think about the pulse.')).toBeInTheDocument()
  })
})

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'
import { VoiceAssistant } from '../../components/VoiceAssistant'

vi.mock('../../components/VoiceAssistant.css', () => ({}))

const mockUseSpeechRecognition = vi.fn().mockReturnValue({
  isListening: false,
  transcript: '',
  error: null,
  isSupported: true,
  startListening: vi.fn(),
  stopListening: vi.fn(),
  cancelListening: vi.fn(),
  resetTranscript: vi.fn(),
})

vi.mock('../../hooks/useSpeechRecognition', () => ({
  useSpeechRecognition: (...args: any[]) => mockUseSpeechRecognition(...args),
  speak: vi.fn(),
  stopSpeaking: vi.fn(),
  unlockDeviceVoice: vi.fn(),
  applyVoiceChange: vi.fn(),
}))

describe('VoiceAssistant', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('renders voice assistant header', () => {
    render(<VoiceAssistant isQuestionActive={false} />)
    expect(screen.getByRole('heading', { name: 'Voice' })).toBeInTheDocument()
  })

  it('shows empty state message', () => {
    render(<VoiceAssistant isQuestionActive={false} />)
    expect(screen.getByText(/start with one of these/i)).toBeInTheDocument()
  })

  it('renders mic button', () => {
    render(<VoiceAssistant isQuestionActive={false} />)
    expect(screen.getByRole('button', { name: 'Start talking' })).toBeInTheDocument()
  })

  it('has Hands-free beside a question only, as a button', () => {
    const view = render(<VoiceAssistant isQuestionActive={false} />)
    expect(screen.queryByRole('button', { name: 'Hands-free' })).not.toBeInTheDocument()
    view.unmount()
    render(<VoiceAssistant question={null} />)
    expect(screen.getByRole('button', { name: 'Hands-free' })).toHaveAttribute('aria-pressed', 'false')
  })

  it('offers to send by itself, ticked to begin with', () => {
    render(<VoiceAssistant isQuestionActive={false} />)
    expect(screen.getByRole('checkbox', { name: 'Send when I stop talking' })).toBeChecked()
  })
})

// Additional coverage tests with dynamic mock overrides
describe('VoiceAssistant - unsupported browser', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('shows unsupported message when isSupported is false', async () => {
    // Override the mock for this test
    mockUseSpeechRecognition.mockReturnValue({
      isListening: false,
      transcript: '',
      error: null,
      isSupported: false,
      startListening: vi.fn(),
      stopListening: vi.fn(),
      cancelListening: vi.fn(),
      resetTranscript: vi.fn(),
    })

    render(<VoiceAssistant isQuestionActive={false} />)
    expect(screen.getByText(/Web Speech API support/)).toBeInTheDocument()
  })
})

describe('VoiceAssistant - with transcript', () => {
  it('shows transcript and send button', async () => {
    mockUseSpeechRecognition.mockReturnValue({
      isListening: false,
      transcript: 'What is metformin?',
      error: null,
      isSupported: true,
      startListening: vi.fn(),
      stopListening: vi.fn(),
      cancelListening: vi.fn(),
      resetTranscript: vi.fn(),
    })

    render(<VoiceAssistant isQuestionActive={true} />)
    expect(screen.getByRole('textbox', { name: 'Type a question' })).toHaveValue('What is metformin?')
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled()
  })
})

describe('VoiceAssistant - listening state', () => {
  it('shows the mic as on once a conversation starts', () => {
    mockUseSpeechRecognition.mockReturnValue({
      isListening: true,
      transcript: '',
      error: null,
      isSupported: true,
      startListening: vi.fn(),
      stopListening: vi.fn(),
      cancelListening: vi.fn(),
      resetTranscript: vi.fn(),
    })

    render(<VoiceAssistant isQuestionActive={false} />)
    fireEvent.click(screen.getByRole('button', { name: 'Start talking' }))
    expect(screen.getByRole('button', { name: 'Turn mic off' })).toBeInTheDocument()
  })
})

describe('VoiceAssistant - error display', () => {
  it('displays error message', async () => {
    mockUseSpeechRecognition.mockReturnValue({
      isListening: false,
      transcript: '',
      error: 'Microphone access denied',
      isSupported: true,
      startListening: vi.fn(),
      stopListening: vi.fn(),
      cancelListening: vi.fn(),
      resetTranscript: vi.fn(),
    })

    render(<VoiceAssistant isQuestionActive={false} />)
    expect(screen.getByText('Microphone access denied')).toBeInTheDocument()
  })
})

describe('VoiceAssistant - handleSend flow', () => {
  it('sends question and displays response', async () => {
    const mockStopListening = vi.fn()
    const mockResetTranscript = vi.fn()
    mockUseSpeechRecognition.mockReturnValue({
      isListening: false,
      transcript: 'What is metformin used for?',
      error: null,
      isSupported: true,
      startListening: vi.fn(),
      stopListening: vi.fn(),
      cancelListening: mockStopListening,
      resetTranscript: mockResetTranscript,
    })

    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ answer: 'Metformin is used for Type 2 DM.', source: 'drugs' }),
    })

    const onResponse = vi.fn()
    render(<VoiceAssistant isQuestionActive={true} onResponse={onResponse} />)

    const sendBtn = screen.getByRole('button', { name: 'Send' })
    await act(async () => {
      fireEvent.click(sendBtn)
    })

    await waitFor(() => {
      expect(screen.getByText('Metformin is used for Type 2 DM.')).toBeInTheDocument()
    })
    expect(onResponse).toHaveBeenCalledWith('Metformin is used for Type 2 DM.')
  })

  it('keeps its own words for a failure the server explains', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 500,
      json: () => Promise.resolve({ error: 'InternalServerError', message: 'An unexpected error occurred' }),
    })
    mockUseSpeechRecognition.mockReturnValue({
      isListening: false,
      transcript: 'What is sepsis?',
      error: null,
      isSupported: true,
      startListening: vi.fn(),
      stopListening: vi.fn(),
      cancelListening: vi.fn(),
      resetTranscript: vi.fn(),
    })
    render(<VoiceAssistant isQuestionActive={false} />)
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(await screen.findByText(/encountered an error/)).toBeInTheDocument()
  })

  it('shows error message on fetch failure', async () => {
    mockUseSpeechRecognition.mockReturnValue({
      isListening: false,
      transcript: 'Test question',
      error: null,
      isSupported: true,
      startListening: vi.fn(),
      stopListening: vi.fn(),
      cancelListening: vi.fn(),
      resetTranscript: vi.fn(),
    })

    globalThis.fetch = vi.fn().mockRejectedValue(new Error('Network failure'))

    render(<VoiceAssistant isQuestionActive={false} />)

    const sendBtn = screen.getByRole('button', { name: 'Send' })
    await act(async () => {
      fireEvent.click(sendBtn)
    })

    await waitFor(() => {
      expect(screen.getByText(/encountered an error/)).toBeInTheDocument()
    })
  })

  it('does not send when transcript is empty', async () => {
    mockUseSpeechRecognition.mockReturnValue({
      isListening: false,
      transcript: '   ',
      error: null,
      isSupported: true,
      startListening: vi.fn(),
      stopListening: vi.fn(),
      cancelListening: vi.fn(),
      resetTranscript: vi.fn(),
    })

    globalThis.fetch = vi.fn()

    render(<VoiceAssistant isQuestionActive={false} />)

    // The Send button appears because transcript is truthy (whitespace)
    const sendBtn = screen.getByRole('button', { name: 'Send' })
    await act(async () => {
      fireEvent.click(sendBtn)
    })

    expect(globalThis.fetch).not.toHaveBeenCalled()
  })

  it('unticks sending by itself', () => {
    render(<VoiceAssistant isQuestionActive={false} />)
    const checkbox = screen.getByRole('checkbox')
    fireEvent.click(checkbox)
    expect(checkbox).not.toBeChecked()
    localStorage.clear()
  })
})

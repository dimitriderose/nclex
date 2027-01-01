import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { http, HttpResponse } from 'msw'
import { server } from '../../test/mocks/server'
import App from '../../App'
import { ExamSimulation } from '../../components/ExamSimulation'
import { NGNCasePage } from '../../pages/NGNCasePage'
import { VoiceAssistant } from '../../components/VoiceAssistant'
import { apiFetch } from '../../services/session'

vi.mock('../../pages/PracticePage', () => ({ PracticePage: () => <div>PracticePage</div> }))
vi.mock('../../pages/TodayPage', () => ({ TodayPage: () => <div>TodayPage</div> }))
vi.mock('../../components/OfflineBanner', () => ({
  OfflineBanner: () => null,
  SyncStatusIndicator: () => null,
}))
vi.mock('../../services/content-setup', () => ({
  contentSetup: { needsSetup: () => false, runFullSetup: vi.fn() },
}))

const me = { authenticated: true, email: 'user@test.com', role: 'USER', userId: '1' }
const ENDED = 'Your session has ended. Please sign in again.'
const unauthorized = () => new HttpResponse(null, { status: 401 })

let expired: boolean
let over: boolean

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
afterAll(() => server.close())
beforeEach(() => {
  localStorage.clear()
  expired = false
  over = false
  server.use(
    http.post('/api/auth/refresh', () => {
      if (over) return unauthorized()
      expired = false
      return new HttpResponse(null)
    }),
    http.get('/api/auth/me', () =>
      HttpResponse.json(expired ? { authenticated: false, renewable: true } : me)
    ),
    http.get('/api/thing', () => (expired ? unauthorized() : HttpResponse.json({})))
  )
})
afterEach(() => server.resetHandlers())

const expire = () => {
  expired = true
  over = true
}
const request = () => act(async () => { await apiFetch('/api/thing') })

function renderApp(url = '/') {
  render(<MemoryRouter initialEntries={[url]}><App /></MemoryRouter>)
}

describe('an expired login in the app', () => {
  it('keeps the student signed in when the app is reopened', async () => {
    expired = true
    renderApp()

    expect(await screen.findByText('TodayPage')).toBeInTheDocument()
  })

  it('shows login without the notice when the app starts with a finished login', async () => {
    expire()
    renderApp()

    expect(await screen.findByLabelText('Email')).toBeInTheDocument()
    expect(screen.queryByText(ENDED)).not.toBeInTheDocument()
  })

  it('says the session ended until the next sign-in, and not after a logout', async () => {
    renderApp()
    await screen.findByText('TodayPage')

    expire()
    await request()
    expect(await screen.findByRole('status')).toHaveTextContent(ENDED)

    expired = false
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'user@test.com' } })
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'password123' } })
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    await screen.findByText('TodayPage')

    fireEvent.click(screen.getByRole('button', { name: /^Account:/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Log out' }))
    expire()
    await request()
    expect(screen.getByLabelText('Email')).toBeInTheDocument()
    expect(screen.queryByText(ENDED)).not.toBeInTheDocument()
  })

  it('sends a pending logout when the browser comes back online', async () => {
    const logout = vi.fn()
    server.use(http.post('/api/auth/logout', () => {
      logout()
      return HttpResponse.json({})
    }))
    renderApp()
    await screen.findByText('TodayPage')

    localStorage.setItem('nclex:logout_pending', '1')
    act(() => { window.dispatchEvent(new Event('online')) })

    await waitFor(() => expect(localStorage.getItem('nclex:logout_pending')).toBeNull())
    expect(logout).toHaveBeenCalledTimes(1)
  })

  it('goes to login when another tab has logged out but could not tell the server', async () => {
    renderApp()
    await screen.findByText('TodayPage')

    localStorage.setItem('nclex:logout_pending', '1')
    expired = true
    await request()

    expect(screen.getByLabelText('Email')).toBeInTheDocument()
  })

  it('ends the session, without a logout, when another tab signs in as someone else', async () => {
    const logout = vi.fn()
    server.use(http.post('/api/auth/logout', () => {
      logout()
      return HttpResponse.json({})
    }))
    renderApp()
    await screen.findByText('TodayPage')

    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: 'nclex:signed_in_user', newValue: '2' }))
    })

    expect(await screen.findByRole('status')).toHaveTextContent(ENDED)
    expect(logout).not.toHaveBeenCalled()
  })

  it('does not interrupt a public page', async () => {
    renderApp('/reset-password')
    await screen.findByRole('alert')

    expire()
    await request()

    expect(screen.getByRole('alert')).toHaveTextContent(/reset link is incomplete/)
    expect(screen.queryByLabelText('Email')).not.toBeInTheDocument()
  })
})

describe('an exam across an expired login', () => {
  async function clickBegin() {
    const button = screen.getByRole('button', { name: 'Begin Exam' })
    await waitFor(() => expect(button).toBeEnabled())
    fireEvent.click(button)
  }

  async function answerFirstQuestion() {
    render(<ExamSimulation />)
    await clickBegin()
    fireEvent.click(await screen.findByText('Option A'))
    expired = true
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
  }

  const guardAnswer = () =>
    server.use(http.post('/api/exam/:id/answer', () => {
      if (expired) return unauthorized()
      return HttpResponse.json({
        questionsAnswered: 1,
        elapsedSeconds: 5,
        examContinues: true,
        nextQuestion: { questionId: 'q2', stem: 'Second question?', options: [] },
      })
    }))

  it('takes the answer with no visible interruption', async () => {
    guardAnswer()

    await answerFirstQuestion()

    expect(await screen.findByText('Second question?')).toBeInTheDocument()
    expect(screen.queryByText(/failed|required/i)).not.toBeInTheDocument()
  })

  it('keeps the question and the choice when the server cannot be reached', async () => {
    guardAnswer()
    server.use(
      http.post('/api/auth/refresh', () => HttpResponse.error()),
      http.get('/api/health', () => HttpResponse.json({ status: 'UP' })),
    )

    await answerFirstQuestion()

    expect(await screen.findByText(
      "Can't reach the server. Your answer is still here, and the clock is still running.",
    )).toBeInTheDocument()
    expect(screen.getByText('Test question stem?')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Option A/ })).toHaveClass('selected')
    expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled()
  })

  it('finishes at the time limit', async () => {
    server.use(
      http.post('/api/exam/start', () => HttpResponse.json({
        sessionId: 'e1',
        timeLimitMinutes: 1 / 60,
        elapsedSeconds: 0,
        currentQuestion: { questionId: 'q1', stem: 'Only question?', options: [] },
      })),
      http.post('/api/exam/:id/finish', () =>
        expired ? unauthorized() : HttpResponse.json({ correctCount: 1, totalQuestions: 1 })
      )
    )
    render(<ExamSimulation />)
    await clickBegin()
    await screen.findByText('Only question?')
    expired = true

    await waitFor(() => expect(screen.getByText('1 of 1 right')).toBeInTheDocument(), { timeout: 3000 })
  })
})

describe('the other pages that call the server directly', () => {
  it('renews for an NGN case', async () => {
    server.use(http.post('/api/ngn/generate', () =>
      expired ? unauthorized() : new HttpResponse(null, { status: 500 })
    ))
    const refreshed = vi.fn()
    server.use(http.post('/api/auth/refresh', () => {
      refreshed()
      expired = false
      return new HttpResponse(null)
    }))
    expired = true
    render(<NGNCasePage />, { wrapper: MemoryRouter })

    fireEvent.click(screen.getByRole('button', { name: 'Start Case Study' }))

    expect(await screen.findByText(/Could not generate case study/)).toBeInTheDocument()
    expect(refreshed).toHaveBeenCalledTimes(1)
  })

  it('renews for a voice question', async () => {
    // Heard once: the mic that opens while the reply is on its way hears nothing.
    let heard = false
    vi.stubGlobal('SpeechRecognition', class {
      onresult: ((e: unknown) => void) | null = null
      start() {
        if (!heard) this.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: 'Sepsis?' }], { isFinal: true })] })
        heard = true
      }
      stop() {}
    })
    vi.stubGlobal('speechSynthesis', { speak: vi.fn(), cancel: vi.fn() })
    vi.stubGlobal('SpeechSynthesisUtterance', class {})
    server.use(http.post('/api/voice/ask', () =>
      expired ? unauthorized() : HttpResponse.json({ answer: 'An infection response.' })
    ))
    expired = true
    render(<VoiceAssistant isQuestionActive={false} />)

    fireEvent.click(screen.getByRole('button', { name: 'Start talking' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Send' }))

    expect(await screen.findByText('An infection response.')).toBeInTheDocument()
    vi.unstubAllGlobals()
  })
})

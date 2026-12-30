import { describe, it, expect, beforeAll, afterAll, afterEach, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { StrictMode } from 'react'
import { http, HttpResponse } from 'msw'
import { server } from '../../test/mocks/server'
import { AdminViewPage } from '../../pages/AdminViewPage'
import { setStudyDataUser } from '../../services/user-study-data'
import { syncQueue } from '../../services/sync-queue'
import { refreshReviewCopy } from '../../services/review-store'
import { api } from '../../services/api'

vi.mock('../../styles/AdminDashboard.css', () => ({}))

interface Seen { method: string; path: string; view: string | null }
let seen: Seen[] = []
const record = ({ request }: { request: Request }) => {
  seen.push({ method: request.method, path: new URL(request.url).pathname, view: request.headers.get('X-View-As') })
}

const PLAN = {
  examDate: null, examStatus: 'NOT_SET', daysToExam: null, dailyStudyMinutes: 30, dailyQuestionGoal: 20,
  answeredToday: 0, estimatedMinutes: 10, enoughHistory: true, weakestStep: null,
  items: [{ topic: 'Safety and Infection Control', level: 'PRIORITY', questionCount: 10, estimatedMinutes: 10, answered: 0, accuracyPercent: null, focusAreas: [] }],
}

let expiresIn = 15 * 60_000
function viewAs() {
  return http.post('/api/admin/users/:id/view-as', () => HttpResponse.json({
    token: 'view-token',
    expiresAt: new Date(Date.now() + expiresIn).toISOString(),
    user: { authenticated: true, userId: 'stu', email: 'stu@test.com', role: 'USER', displayName: null, questionMode: 'MIXED' },
  }))
}

beforeAll(() => {
  server.listen()
  server.events.on('request:start', record)
})
afterAll(() => {
  server.events.removeListener('request:start', record)
  server.close()
})
afterEach(() => {
  server.resetHandlers()
  localStorage.clear()
  setStudyDataUser(null)
})
beforeEach(() => {
  seen = []
  expiresIn = 15 * 60_000
  server.use(
    viewAs(),
    http.get('/api/questions/subtopics', () => HttpResponse.json([])),
    http.get('/api/study-plan', () => HttpResponse.json(PLAN)),
    http.get('/api/progress', () => HttpResponse.json({
      questionsAnswered: 0, streak: 0, topics: [], ncjmmSteps: [], activity: [], today: '2026-12-30', examDate: null,
    })),
  )
})

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>
}

const open = () => render(
  <StrictMode>
    <MemoryRouter initialEntries={['/admin/view/stu']}>
      <Routes>
        <Route path="/admin/view/:userId" element={<AdminViewPage />} />
        <Route path="*" element={<p>Elsewhere</p>} />
      </Routes>
      <Where />
    </MemoryRouter>
  </StrictMode>
)

const calls = (path: string) => seen.filter((s) => s.path === path)

describe('view as student', () => {
  it('asks once, reads as the student, writes nothing and does not navigate', async () => {
    setStudyDataUser('123') // as /auth/me answers
    syncQueue.enqueue('stats_update', { streak: 3 })
    const keys = Object.keys(localStorage).sort()
    const session = Object.keys(sessionStorage).sort()
    open()

    expect(await screen.findByRole('button', { name: 'New Question' })).toBeInTheDocument()
    // The admin's own places are in the app's bar; the student's pages have no pills of their own.
    expect(screen.queryByRole('navigation', { name: 'Practice pages' })).not.toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Student view' })).toHaveTextContent(
      /Viewing as stu@test\.com\. Read-only\. Ends at .+\./)
    expect(calls('/api/admin/users/stu/view-as')).toHaveLength(1)
    expect(screen.getByLabelText('Question type')).toHaveValue('mixed')

    // Changes and clicks inside the preview do nothing.
    fireEvent.change(screen.getByLabelText('Topic'), { target: { value: 'Safety and Infection Control' } })
    expect(screen.getByLabelText('Topic')).toHaveValue('Pharmacological Therapies')
    fireEvent.click(screen.getByRole('button', { name: 'New Question' }))

    fireEvent.click(screen.getByRole('button', { name: 'Study Plan' }))
    const link = await screen.findByRole('link', { name: 'Start: Safety and Infection Control' })
    expect(fireEvent.click(link)).toBe(false)
    fireEvent.doubleClick(link)
    fireEvent(link, new MouseEvent('auxclick', { bubbles: true, cancelable: true }))
    expect(screen.getByTestId('where')).toHaveTextContent('/admin/view/stu')
    // The form for the exam date stays shut, so there is nothing to send.
    expect(fireEvent.click(screen.getByRole('button', { name: 'Set date' }))).toBe(false)
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Progress' }))
    expect(await screen.findByText(/No study data yet/)).toBeInTheDocument()

    // What the app tries to write meanwhile is refused here, and kept for later.
    await expect(api.updateStreak(9)).rejects.toMatchObject({ status: 403 })
    await act(async () => { await syncQueue.flush() })
    expect(syncQueue.getQueue()).toMatchObject([{ type: 'stats_update', retries: 0 }])

    expect(seen.filter((s) => s.method !== 'GET' && !s.path.startsWith('/api/admin'))).toEqual([])
    for (const path of ['/api/study-plan', '/api/progress']) {
      expect(calls(path).length).toBeGreaterThan(0)
      expect(calls(path).every((s) => s.view === 'view-token')).toBe(true)
    }
    expect(calls('/api/auth/me').every((s) => s.view === null)).toBe(true)
    expect(Object.keys(localStorage).sort()).toEqual(keys)
    expect(Object.keys(sessionStorage).sort()).toEqual(session)

    // Leaving sends what was held, as the admin.
    server.use(http.put('/api/stats', () => HttpResponse.json({})))
    fireEvent.click(screen.getByRole('button', { name: 'Exit' }))
    expect(screen.getByText('Elsewhere')).toBeInTheDocument()
    await waitFor(() => expect(syncQueue.getQueue()).toEqual([]))
    expect(calls('/api/stats').pop()?.view).toBeNull()
  })

  it("does not save the student's flags as the admin's own offline copy", async () => {
    setStudyDataUser('123')
    server.use(http.get('/api/flags', () => HttpResponse.json({ content: [], last: true })))
    open()
    await screen.findByRole('button', { name: 'New Question' })

    await act(() => refreshReviewCopy()) // as when the admin comes back to the tab
    expect(Object.keys(localStorage).filter((key) => key.startsWith('nclex:review_flags'))).toEqual([])
  })

  it('ends when the time is up', async () => {
    expiresIn = 30
    open()
    expect(await screen.findByRole('alert')).toHaveTextContent('This view has ended')
    expect(screen.queryByRole('button', { name: 'New Question' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Exit' }))
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/admin$/)
  })

  it('ends when the server says so', async () => {
    server.use(http.get('/api/questions/subtopics', () => HttpResponse.json({ error: 'ViewAsExpired' }, { status: 403 })))
    open()
    expect(await screen.findByText(/This view has ended/)).toBeInTheDocument()
  })

  it('says why it could not be opened', async () => {
    server.use(http.post('/api/admin/users/:id/view-as', () =>
      HttpResponse.json({ message: 'You have viewed this student 3 times today' }, { status: 429 })))
    open()
    expect(await screen.findByRole('alert')).toHaveTextContent('3 times today')
    expect(screen.getByRole('button', { name: 'Exit' })).toBeInTheDocument()
  })
})

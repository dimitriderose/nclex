import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'
import { NGNCasePage } from '../../pages/NGNCasePage'
import type { CaseQuestionResult } from '../../components/NGNCaseStudy'
import { api } from '../../services/api'
import { syncQueue } from '../../services/sync-queue'
import { clearUserStudyData, setStudyDataUser } from '../../services/user-study-data'

vi.mock('../../components/NGNCaseStudy', () => ({
  NGNCaseStudyComponent: ({ caseStudy, onAnswer }: {
    caseStudy: { title: string }
    onAnswer: (result: CaseQuestionResult) => void
  }) => {
    const result = { questionId: 'q1', scored: true, score: 1, maxScore: 2, ncjmmStep: 'take_action' }
    return (
      <div>
        CaseStudy: {caseStudy.title}
        <button onClick={() => onAnswer(result)}>Answer</button>
        <button onClick={() => onAnswer({ ...result, scored: false, score: 0, maxScore: 0 })}>Skip</button>
      </div>
    )
  },
}))

vi.mock('../../services/api', () => ({
  api: { saveCaseResult: vi.fn() },
}))
vi.mock('../../services/sync-queue', () => ({
  syncQueue: { enqueue: vi.fn() },
}))

const mockFetch = vi.fn()
vi.stubGlobal('fetch', mockFetch)

describe('NGNCasePage', () => {
  beforeEach(() => {
    mockFetch.mockReset()
  })

  it('renders topic select and generate button', () => {
    render(<NGNCasePage />)
    expect(screen.getByText('NGN Case Studies')).toBeInTheDocument()
    expect(screen.getByText('Start Case Study')).toBeInTheDocument()
  })

  it('renders topic options', () => {
    render(<NGNCasePage />)
    expect(screen.getByText('Heart Failure')).toBeInTheDocument()
    expect(screen.getByText('Diabetic Ketoacidosis')).toBeInTheDocument()
  })

  it('generates case study on button click', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ title: 'HF Case', scenario: 'test', tabs: [], questions: [] }),
    })

    render(<NGNCasePage />)
    fireEvent.click(screen.getByText('Start Case Study'))

    await waitFor(() => {
      expect(screen.getByText('CaseStudy: HF Case')).toBeInTheDocument()
    })
  })

  it('shows error on generation failure', async () => {
    mockFetch.mockResolvedValue({ ok: false })

    render(<NGNCasePage />)
    fireEvent.click(screen.getByText('Start Case Study'))

    await waitFor(() => {
      expect(screen.getByText(/could not generate case study/i)).toBeInTheDocument()
    })
  })

  describe('saving answers', () => {
    const submission = {
      caseId: 'case-1', questionId: 'q1', topic: 'Sepsis', ncjmmStep: 'take_action',
      score: 1, maxScore: 2, answeredAt: '2026-12-22T15:00:00.000Z',
    }

    beforeEach(() => {
      vi.mocked(api.saveCaseResult).mockReset().mockResolvedValue()
      vi.mocked(syncQueue.enqueue).mockReset()
      setStudyDataUser('u1')
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ id: 'case-1', topic: 'Sepsis', title: 'Sepsis Case' }),
      })
    })

    afterEach(() => {
      vi.useRealTimers()
      setStudyDataUser(null)
    })

    async function startCase() {
      render(<NGNCasePage />)
      fireEvent.click(screen.getByText('Start Case Study'))
      await screen.findByText('Answer')
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date(submission.answeredAt))
    }

    it('saves a scored answer with its case and the time it was submitted', async () => {
      await startCase()
      await act(async () => { fireEvent.click(screen.getByText('Answer')) })

      expect(api.saveCaseResult).toHaveBeenCalledTimes(1)
      expect(api.saveCaseResult).toHaveBeenCalledWith(submission)
      expect(syncQueue.enqueue).not.toHaveBeenCalled()
    })

    it('does not send an unscored question', async () => {
      await startCase()
      fireEvent.click(screen.getByText('Skip'))
      expect(api.saveCaseResult).not.toHaveBeenCalled()
    })

    it('queues an answer that could not be saved, for the student who gave it', async () => {
      vi.mocked(api.saveCaseResult).mockRejectedValue(new TypeError('offline'))
      await startCase()
      await act(async () => { fireEvent.click(screen.getByText('Answer')) })

      expect(syncQueue.enqueue).toHaveBeenCalledTimes(1)
      expect(syncQueue.enqueue).toHaveBeenCalledWith('case_result', submission, 'u1')
    })

    it('does not queue an answer that fails after the study data was cleared', async () => {
      let fail!: (err: Error) => void
      vi.mocked(api.saveCaseResult).mockReturnValue(new Promise((_, reject) => { fail = reject }))
      await startCase()
      fireEvent.click(screen.getByText('Answer'))
      clearUserStudyData('u1')
      await act(async () => { fail(new Error('gone')) })

      expect(syncQueue.enqueue).not.toHaveBeenCalled()
    })
  })
})

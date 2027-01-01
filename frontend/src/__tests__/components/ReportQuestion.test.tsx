import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { ReportQuestion } from '../../components/ReportQuestion'
import { api } from '../../services/api'
import { syncQueue } from '../../services/sync-queue'

vi.mock('../../services/api', () => ({ api: { submitReport: vi.fn() } }))

const submitReport = vi.mocked(api.submitReport)
const data = { stem: 'What is normal?' }
const QUEUED = "You're offline. Your report is saved and will be sent when you're back online."

function setOnline(value: boolean) {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(value)
}

function openDialog() {
  fireEvent.click(screen.getByRole('button', { name: 'Report question' }))
}

function choose(reason: string) {
  fireEvent.click(screen.getByRole('radio', { name: reason }))
}

const submitButton = () => screen.getByRole('button', { name: 'Submit Report' })

describe('ReportQuestion', () => {
  beforeEach(() => {
    submitReport.mockReset()
    submitReport.mockResolvedValue({})
    localStorage.clear()
  })

  afterEach(() => vi.restoreAllMocks())

  it('opens a labelled dialog with the five reasons and submit disabled', () => {
    render(<ReportQuestion topic="Cardio" questionData={data} />)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    openDialog()

    expect(screen.getByRole('dialog', { name: 'Report this question' })).toBeInTheDocument()
    expect(screen.getAllByRole('radio')).toHaveLength(5)
    expect(submitButton()).toBeDisabled()
    expect(screen.getByRole('textbox')).toHaveAttribute('maxlength', '500')
  })

  it('sends the report and replaces the button with a focused confirmation', async () => {
    render(<ReportQuestion topic="Cardio" questionData={data} />)
    openDialog()
    choose('Wrong rationale')
    fireEvent.click(submitButton())

    const status = await screen.findByRole('status')
    expect(status).toHaveTextContent('Thanks. Your report was sent for review.')
    expect(status).toHaveFocus()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(submitReport).toHaveBeenCalledWith({
      questionTopic: 'Cardio',
      questionData: data,
      reportReason: 'Wrong rationale',
      userNotes: undefined,
    })
  })

  it('requires details for Other', async () => {
    render(<ReportQuestion topic="Cardio" questionData={data} />)
    openDialog()
    choose('Other')
    expect(submitButton()).toBeDisabled()
    fireEvent.change(screen.getByRole('textbox', { name: /required/i }), { target: { value: '   ' } })
    expect(submitButton()).toBeDisabled()
    fireEvent.submit(submitButton().closest('form') as HTMLFormElement)
    expect(submitReport).not.toHaveBeenCalled()

    fireEvent.change(screen.getByRole('textbox'), { target: { value: ' typo ' } })
    fireEvent.click(submitButton())
    await screen.findByRole('status')
    expect(submitReport).toHaveBeenCalledWith(expect.objectContaining({ reportReason: 'Other', userNotes: 'typo' }))
  })

  it('sends only once when submitted twice', async () => {
    let resolve!: (value: Record<string, unknown>) => void
    submitReport.mockReturnValue(new Promise((r) => { resolve = r }))
    render(<ReportQuestion topic="Cardio" questionData={data} />)
    openDialog()
    choose('Outdated information')
    const form = submitButton().closest('form') as HTMLFormElement
    fireEvent.submit(form)
    fireEvent.submit(form)

    expect(screen.getByRole('button', { name: 'Sending...' })).toBeDisabled()
    expect(submitReport).toHaveBeenCalledTimes(1)
    resolve({})
    await screen.findByRole('status')
  })

  it('keeps the input on failure and clears the error when reopened', async () => {
    submitReport.mockRejectedValue(new Error('Unexpected token <'))
    render(<ReportQuestion topic="Cardio" questionData={data} />)
    openDialog()
    choose('Wrong rationale')
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'see line 2' } })
    fireEvent.click(submitButton())

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent("Your report couldn't be sent. Please try again.")
    expect(alert).not.toHaveTextContent('Unexpected token')
    expect(screen.getByRole('textbox')).toHaveValue('see line 2')
    expect(screen.getByRole('radio', { name: 'Wrong rationale' })).toBeChecked()
    expect(syncQueue.getQueue()).toEqual([])

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    openDialog()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('shows the server message for an API error', async () => {
    submitReport.mockRejectedValue(Object.assign(new Error('Notes too long'), { name: 'ApiError' }))
    render(<ReportQuestion topic="Cardio" questionData={data} />)
    openDialog()
    choose('Wrong rationale')
    fireEvent.click(submitButton())
    expect(await screen.findByRole('alert')).toHaveTextContent('Notes too long')
  })

  it('queues the report without sending when offline', async () => {
    setOnline(false)
    render(<ReportQuestion topic="Cardio" questionData={data} />)
    openDialog()
    choose('Clinically incorrect answer')
    fireEvent.click(submitButton())

    expect(await screen.findByRole('status')).toHaveTextContent(QUEUED)
    expect(submitReport).not.toHaveBeenCalled()
    expect(syncQueue.getQueue()).toMatchObject([
      { type: 'report_create', payload: { questionTopic: 'Cardio', reportReason: 'Clinically incorrect answer' } },
    ])
  })

  it('queues the report when the connection drops during the send', async () => {
    submitReport.mockImplementation(() => {
      setOnline(false)
      return Promise.reject(new TypeError('Failed to fetch'))
    })
    render(<ReportQuestion topic="Cardio" questionData={data} />)
    openDialog()
    choose('Wrong rationale')
    fireEvent.click(submitButton())

    expect(await screen.findByRole('status')).toHaveTextContent(QUEUED)
    expect(syncQueue.getQueueLength()).toBe(1)
  })

  it.each([
    ['a network error', new TypeError('Failed to fetch')],
    ['a 503', Object.assign(new Error('You are offline'), { name: 'ApiError', status: 503 })],
  ])('queues the report on %s even if the browser says it is online', async (_name, error) => {
    setOnline(true)
    submitReport.mockRejectedValue(error)
    render(<ReportQuestion topic="Cardio" questionData={data} />)
    openDialog()
    choose('Wrong rationale')
    fireEvent.click(submitButton())

    expect(await screen.findByRole('status')).toHaveTextContent("Can't reach the server. Your report is saved and will be sent when it's back.")
    expect(syncQueue.getQueueLength()).toBe(1)
  })

  it('cannot be dismissed while sending, so a failure is seen', async () => {
    let reject!: (error: Error) => void
    submitReport.mockReturnValue(new Promise((_, r) => { reject = r }))
    render(<ReportQuestion topic="Cardio" questionData={data} />)
    openDialog()
    choose('Wrong rationale')
    fireEvent.click(submitButton())

    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
    const cancel = new Event('cancel', { cancelable: true })
    fireEvent(screen.getByRole('dialog'), cancel)
    expect(cancel.defaultPrevented).toBe(true)

    reject(new Error('boom'))
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled()
    const later = new Event('cancel', { cancelable: true })
    fireEvent(screen.getByRole('dialog'), later)
    expect(later.defaultPrevented).toBe(false)
  })

  it('shows an error if the offline report cannot be saved', async () => {
    setOnline(false)
    vi.spyOn(syncQueue, 'enqueue').mockImplementation(() => { throw new Error('quota') })
    render(<ReportQuestion topic="Cardio" questionData={data} />)
    openDialog()
    choose('Wrong rationale')
    fireEvent.click(submitButton())
    expect(await screen.findByRole('alert')).toBeInTheDocument()
  })
})

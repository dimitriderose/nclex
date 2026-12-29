import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { ReadinessTrend } from '../../components/ReadinessTrend'
import { logger } from '../../services/logger'

vi.mock('../../services/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))

vi.mock('../../components/ReadinessTrendChart', () => {
  throw new Error('Failed to fetch dynamically imported module')
})

describe('ReadinessTrend when the chart cannot be fetched', () => {
  it('says so in place of the chart, and keeps the ranges and table', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const trend = [{ date: '2026-10-15', score: 55 }, { date: '2026-12-29', score: 90 }]
    render(<ReadinessTrend trend={trend} today="2026-12-29" examDate={null} />)

    expect(await screen.findByRole('alert'))
      .toHaveTextContent("The chart couldn't be loaded. Reload the page to try again.")
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
    expect(logger.error).toHaveBeenCalledWith('Failed to load readiness chart', expect.anything())

    expect(document.querySelectorAll('tbody tr')).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: '90 days' }))
    expect(document.querySelectorAll('tbody tr')).toHaveLength(2)
    expect(screen.getByRole('alert')).toBeInTheDocument()
  })
})

import { describe, it, expect, vi } from 'vitest'
import { cloneElement, type ReactElement } from 'react'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { ReadinessTrend } from '../../components/ReadinessTrend'
import { TrendTooltip } from '../../components/ReadinessTrendChart'
import { dayTime } from '../../services/dates'

// jsdom has no layout, so the container is given a phone-sized one.
vi.mock('recharts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('recharts')>()),
  ResponsiveContainer: ({ children }: { children: ReactElement }) => cloneElement(children, { width: 360, height: 260 }),
}))

const TODAY = '2026-12-29'
const TREND = [
  { date: '2026-06-01', score: 41 },
  { date: '2026-10-15', score: 55.2 },
  { date: '2026-11-30', score: 59.9 },
  { date: '2026-12-23', score: 74.9 },
  { date: '2026-12-29', score: 90 },
]

type Props = Parameters<typeof ReadinessTrend>[0]

const renderTrend = (props: Partial<Props> = {}) =>
  render(<ReadinessTrend trend={TREND} today={TODAY} examDate={null} {...props} />)

const dots = () => [...document.querySelectorAll('.recharts-line-dots circle')]
const rows = () => [...document.querySelectorAll('tbody tr')].map((r) => [...r.children].map((c) => c.textContent))
const chart = () => screen.getByRole('img', { name: /line chart of your readiness score/i })
const chartShows = (count: number) => waitFor(() => expect(dots()).toHaveLength(count))
const pick = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const marker = () => document.querySelector('.recharts-reference-line')

describe('ReadinessTrend', () => {
  it('shows the last 30 days by default, ending today', async () => {
    renderTrend()
    await chartShows(3)
    expect(screen.getByRole('button', { name: '30 days' })).toHaveAttribute('aria-pressed', 'true')
    expect(chart()).toHaveAccessibleName('Line chart of your readiness score, Nov 30, 2026 to Dec 29, 2026')
    expect(rows()).toEqual([
      ['Nov 30, 2026', '59%'],
      ['Dec 23, 2026', '74%'],
      ['Dec 29, 2026', '90%'],
    ])
    expect(screen.getByText('Show as table')).toBeInTheDocument()
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Date', 'Score'])
    expect(chart()).not.toHaveTextContent(/low|borderline|high/i)
    expect(document.querySelector('.recharts-reference-area')).toBeNull()
    expect(marker()).toBeNull()
  })

  it.each([
    ['7 days', 2, 'Dec 23, 2026'],
    ['90 days', 4, 'Oct 15, 2026'],
    ['Full history', 5, 'Jun 1, 2026'],
  ])('filters to %s', async (name, count, firstDate) => {
    renderTrend()
    pick(name)
    await chartShows(count)
    expect(rows()[0][0]).toBe(firstDate)
    expect(screen.getByRole('button', { name })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: '30 days' })).toHaveAttribute('aria-pressed', 'false')
  })

  it('spaces points by the days between them', async () => {
    renderTrend({ trend: [{ date: '2026-11-30', score: 1 }, { date: '2026-12-01', score: 2 }, { date: TODAY, score: 3 }] })
    await chartShows(3)
    const [a, b, c] = dots().map((d) => Number(d.getAttribute('cx')))
    expect((c - b) / (b - a)).toBeCloseTo(28)
  })

  it.each([
    [14, 14],
    [15, 1],
  ])('with %s points, draws %s dots', async (points, count) => {
    const trend = Array.from({ length: points }, (_, i) => ({ date: `2026-12-${String(i + 10).padStart(2, '0')}`, score: 50 }))
    renderTrend({ trend })
    await chartShows(count)
  })

  it.each([
    ['2027-01-31', 'Your exam is on Jan 31, 2027 (in 33 days)'],
    ['2026-12-30', 'Your exam is on Dec 30, 2026 (in 1 day)'],
    ['2026-12-29', 'Your exam is today'],
    ['2026-12-01', 'Your exam was on Dec 1, 2026'],
  ])('captions an exam on %s', (examDate, caption) => {
    renderTrend({ examDate })
    expect(screen.getByText(caption)).toBeInTheDocument()
  })

  it.each([
    ['2026-12-01', true, 'Dec 29, 2026'],
    ['2026-11-29', false, 'Dec 29, 2026'],
    ['2026-12-29', true, 'Dec 29, 2026'],
    ['2027-01-28', true, 'Jan 28, 2027'],
    ['2027-01-29', false, 'Dec 29, 2026'],
  ])('with the exam on %s, marks it: %s', async (examDate, marked, axisEnd) => {
    renderTrend({ examDate })
    await waitFor(() => expect(dots().length).toBeGreaterThan(0))
    expect(marker() !== null).toBe(marked)
    if (marked) expect(marker()).toHaveTextContent('Exam')
    expect(chart()).toHaveAccessibleName(new RegExp(`to ${axisEnd}$`))
  })

  it('says a single score is only a start', async () => {
    renderTrend({ trend: [{ date: TODAY, score: 62 }] })
    await chartShows(1)
    expect(screen.getByText('Your trend builds up as you study on more days.')).toBeInTheDocument()
  })

  it('can show the full history of a single day', async () => {
    renderTrend({ trend: [{ date: TODAY, score: 62 }] })
    pick('Full history')
    await chartShows(1)
    expect([...document.querySelectorAll('.recharts-xAxis text')].map((t) => t.textContent))
      .toEqual(['Dec 28', 'Dec 29', 'Dec 30'])
  })

  it('labels a history longer than a year by month', async () => {
    renderTrend({ trend: [{ date: '2025-01-10', score: 40 }, { date: TODAY, score: 62 }] })
    pick('Full history')
    await chartShows(2)
    expect(document.querySelector('.recharts-xAxis')).toHaveTextContent('Jan 2025')
  })

  it('says when the range holds no scores', () => {
    renderTrend({ trend: [{ date: '2026-10-15', score: 55 }] })
    expect(screen.getByText('No readiness scores in the last 30 days. Try a longer range.')).toBeInTheDocument()
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
  })

  it('has only a prompt before there is a score', () => {
    renderTrend({ trend: [], examDate: '2027-01-31' })
    expect(screen.getByText('Answer 50 questions across 3 topics to unlock your readiness trend.')).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
    expect(screen.queryByText(/your exam/i)).not.toBeInTheDocument()
  })

  it('shows date and score in the tooltip', () => {
    const { rerender, container } = render(<TrendTooltip />)
    expect(container).toBeEmptyDOMElement()
    rerender(<TrendTooltip active payload={[{ payload: { time: dayTime('2026-12-23'), score: 74.9 } }]} />)
    expect(container).toHaveTextContent(/^Dec 23, 202674%$/)
  })
})

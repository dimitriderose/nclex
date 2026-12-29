import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { PracticeByWeek } from '../../components/PracticeByWeek'

// A Tuesday, so this week started on Sunday, December 27.
const TODAY = '2026-12-29'

const day = (date: string, count: number, correct = count) => ({ date, count, correct })

const renderWeeks = (activity: ReturnType<typeof day>[], today = TODAY) =>
  render(<PracticeByWeek activity={activity} today={today} />)

const rows = () => screen.getAllByRole('listitem')
const cells = (row: number) => [...rows()[row].children].map((c) => c.textContent)
const fill = (row: number) => rows()[row].querySelector<HTMLElement>('.week-fill')

describe('PracticeByWeek', () => {
  it('lists the last 8 weeks, Sunday to Saturday, oldest first', () => {
    renderWeeks([day(TODAY, 1)])
    expect(screen.getByRole('heading', { name: 'Your practice by week' })).toBeInTheDocument()
    expect(rows().map((r) => r.firstChild!.textContent)).toEqual([
      'Nov 8 – Nov 14',
      'Nov 15 – Nov 21',
      'Nov 22 – Nov 28',
      'Nov 29 – Dec 5',
      'Dec 6 – Dec 12',
      'Dec 13 – Dec 19',
      'Dec 20 – Dec 26',
      'This week',
    ])
  })

  it('puts Saturday and Sunday in different weeks', () => {
    renderWeeks([day('2026-12-20', 1), day('2026-12-26', 2), day('2026-12-27', 4)])
    expect(cells(6)).toEqual(['Dec 20 – Dec 26', '', '3 answered'])
    expect(cells(7)).toEqual(['This week', '', '4 answered'])
  })

  it('starts a new week on a Sunday today', () => {
    renderWeeks([day('2026-12-26', 2), day('2026-12-27', 4)], '2026-12-27')
    expect(cells(6)).toEqual(['Dec 20 – Dec 26', '', '2 answered'])
    expect(cells(7)).toEqual(['This week', '', '4 answered'])
  })

  it('draws a bar from 10 answers, not 9', () => {
    renderWeeks([day('2026-12-20', 9, 9), day('2026-12-27', 6, 4), day('2026-12-28', 4, 1)])
    expect(cells(6)).toEqual(['Dec 20 – Dec 26', '', '9 answered'])
    expect(fill(6)).toBeNull()
    expect(cells(7)).toEqual(['This week', '', '5 of 10 right'])
    expect(fill(7)!.style.width).toBe('50%')
  })

  it('leaves a week without answers blank, but says so to a screen reader', () => {
    renderWeeks([day(TODAY, 12)])
    expect(cells(0)).toEqual(['Nov 8 – Nov 14', '', 'no questions'])
    expect(rows()[0].lastChild).toHaveClass('sr-only')
    expect(fill(0)).toBeNull()
  })

  it('shows fractional credit with at most one decimal', () => {
    renderWeeks([day('2026-12-27', 25, 15.333333333333334), day('2026-12-28', 25, 16)])
    expect(cells(7)[2]).toBe('31.3 of 50 right')
    expect(parseFloat(fill(7)!.style.width)).toBeCloseTo(62.67, 1)
  })

  it('leaves out answers older than 8 weeks', () => {
    renderWeeks([day('2026-11-07', 40), day('2026-11-08', 10, 0)])
    expect(cells(0)).toEqual(['Nov 8 – Nov 14', '', '0 of 10 right'])
    expect(fill(0)!.style.width).toBe('0%')
    expect(screen.queryByText(/40/)).not.toBeInTheDocument()
  })

  it.each([[[]], [[day('2026-11-07', 40)]]])('has one line when the 8 weeks are empty (%j)', (activity) => {
    renderWeeks(activity)
    expect(screen.getByText('No questions answered in the last 8 weeks.')).toBeInTheDocument()
    expect(screen.queryByRole('list')).not.toBeInTheDocument()
  })
})

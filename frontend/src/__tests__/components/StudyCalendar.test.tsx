import { describe, it, expect } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { StudyCalendar } from '../../components/StudyCalendar'

const TODAY = '2026-12-03'
const ACTIVITY = [
  { date: '2026-10-05', count: 1 },
  { date: '2026-11-29', count: 9 },
  { date: '2026-11-30', count: 10 },
  { date: '2026-12-01', count: 25 },
  { date: '2026-12-02', count: 50 },
  { date: '2026-12-03', count: 12 },
].map((a) => ({ ...a, correct: 0 }))

type Props = Parameters<typeof StudyCalendar>[0]

const renderCalendar = (props: Partial<Props> = {}) =>
  render(<StudyCalendar activity={ACTIVITY} today={TODAY} streak={5} {...props} />)

const cell = (label: string) => screen.getByText(label).closest('td')!
const tile = (label: string) => cell(label).querySelector('.day-tile')!
const month = () => document.querySelector('caption')!.textContent
const previous = () => screen.getByRole('button', { name: 'Previous month' })
const next = () => screen.getByRole('button', { name: 'Next month' })

describe('StudyCalendar', () => {
  it('opens on the month of today, Sunday first', () => {
    renderCalendar()
    expect(month()).toBe('December 2026')
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent))
      .toEqual(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'])
    // December 1, 2026 is a Tuesday.
    const firstWeek = [...document.querySelectorAll('tbody tr')[0].children]
    expect(firstWeek.map((c) => c.querySelector('.day-number')?.textContent ?? '')).toEqual(['', '', '1', '2', '3', '4', '5'])
    expect(document.querySelectorAll('.day-tile')).toHaveLength(31)
  })

  it('labels each day, marking today, the streak and days to come', () => {
    renderCalendar()
    const today = cell('December 3: 12 questions, part of your current streak')
    expect(today).toHaveAttribute('aria-current', 'date')
    expect(today.querySelector('.streak-mark')).not.toBeNull()
    expect(tile('December 4: upcoming')).toHaveClass('future')
    expect(cell('December 4: upcoming').querySelector('.streak-mark')).toBeNull()
    expect(screen.getByText('Bar under a day: current streak')).toBeInTheDocument()
  })

  it('darkens a tile with the number of questions', () => {
    renderCalendar()
    expect(tile('December 1: 25 questions, part of your current streak')).toHaveClass('step-3')
    expect(tile('December 2: 50 questions, part of your current streak')).toHaveClass('step-4')
    fireEvent.click(previous())
    expect(tile('November 29: 9 questions, part of your current streak')).toHaveClass('step-1')
    expect(tile('November 30: 10 questions, part of your current streak')).toHaveClass('step-2')
    expect(tile('November 28: no questions').className).toBe('day-tile ')
  })

  it('counts the streak back from yesterday when nothing is answered today', () => {
    renderCalendar({ activity: ACTIVITY.slice(0, -1), streak: 2 })
    expect(cell('December 3: no questions').querySelector('.streak-mark')).toBeNull()
    expect(cell('December 2: 50 questions, part of your current streak')).toBeInTheDocument()
    expect(cell('December 1: 25 questions, part of your current streak')).toBeInTheDocument()
    fireEvent.click(previous())
    expect(cell('November 30: 10 questions')).toBeInTheDocument()
  })

  it('moves between the first month with activity and the current one', () => {
    renderCalendar()
    expect(next()).toBeDisabled()
    fireEvent.click(previous())
    fireEvent.click(previous())
    expect(month()).toBe('October 2026')
    expect(cell('October 5: 1 question')).toBeInTheDocument()
    expect(previous()).toBeDisabled()
    fireEvent.click(next())
    expect(month()).toBe('November 2026')
  })

  it('crosses a year boundary', () => {
    renderCalendar({ today: '2027-01-02', activity: [{ date: '2026-12-31', count: 2, correct: 1 }], streak: 0 })
    expect(month()).toBe('January 2027')
    fireEvent.click(previous())
    expect(month()).toBe('December 2026')
  })

  it('shows an empty month and a prompt without any activity', () => {
    renderCalendar({ activity: [], streak: 0 })
    expect(screen.getByText('Start studying to fill in your calendar.')).toBeInTheDocument()
    expect(previous()).toBeDisabled()
    expect(next()).toBeDisabled()
    expect(document.querySelectorAll('.day-tile')).toHaveLength(31)
    expect(document.querySelectorAll('td .streak-mark')).toHaveLength(0)
  })
})

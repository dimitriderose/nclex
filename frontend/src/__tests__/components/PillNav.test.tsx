import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { PillNav } from '../../components/PillNav'

describe('PillNav', () => {
  it('links to sibling pages, marking the one that is open', async () => {
    render(
      <MemoryRouter initialEntries={['/a']}>
        <PillNav label="Places" pills={[{ label: 'First', to: '/a' }, { label: 'Second', to: '/b' }]} />
        <Routes>
          <Route path="/a" element={<p>Page A</p>} />
          <Route path="/b" element={<p>Page B</p>} />
        </Routes>
      </MemoryRouter>
    )
    expect(screen.getByRole('navigation', { name: 'Places' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'First' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: 'Second' })).not.toHaveAttribute('aria-current')

    await userEvent.click(screen.getByRole('link', { name: 'Second' }))
    expect(screen.getByText('Page B')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Second' })).toHaveClass('active')
  })

  it('lets a link say for itself whether it is active', () => {
    render(
      <MemoryRouter initialEntries={['/elsewhere']}>
        <PillNav label="Places" pills={[{ label: 'First', to: '/a', active: true }]} />
      </MemoryRouter>
    )
    expect(screen.getByRole('link', { name: 'First' })).toHaveAttribute('aria-current', 'page')
  })

  it('switches between buttons, with counts', async () => {
    const onClick = vi.fn()
    render(
      <MemoryRouter>
        <PillNav
          label="Kind"
          pills={[
            { label: 'Questions', count: 3, active: true, onClick: () => {} },
            { label: 'Flashcards', count: 0, active: false, onClick },
          ]}
        />
      </MemoryRouter>
    )
    expect(screen.getByRole('group', { name: 'Kind' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Questions 3' })).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(screen.getByRole('button', { name: 'Flashcards 0' }))
    expect(onClick).toHaveBeenCalledOnce()
  })
})

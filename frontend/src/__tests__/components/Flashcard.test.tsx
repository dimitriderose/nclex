import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'

vi.mock('../../components/Flashcard.css', () => ({}))

import { Flashcard } from '../../components/Flashcard'

describe('Flashcard', () => {
  it('shows the answer under the question, once, and what follows it', () => {
    const onReveal = vi.fn()
    render(
      <Flashcard card={{ front: 'Front', back: 'Back', source: 'Saunders' }} onReveal={onReveal}>
        <p>Grades</p>
      </Flashcard>
    )
    expect(screen.getByText('Front')).toBeInTheDocument()
    expect(screen.queryByText('Back')).not.toBeInTheDocument()
    expect(screen.queryByText('Grades')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Show answer' }))

    expect(screen.getByText('Front')).toBeInTheDocument()
    expect(screen.getByText('Back')).toBeInTheDocument()
    expect(screen.getByText('Source: Saunders')).toBeInTheDocument()
    expect(screen.getByText('Grades')).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Answer shown')
    expect(screen.getByText('Back').parentElement).toHaveFocus()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(onReveal).toHaveBeenCalledTimes(1)
  })
})

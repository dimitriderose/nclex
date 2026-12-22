import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'

vi.mock('../../components/Flashcard.css', () => ({}))

import { Flashcard } from '../../components/Flashcard'

describe('Flashcard', () => {
  it('is a button that only exposes the side facing up', () => {
    const onReveal = vi.fn()
    render(<Flashcard card={{ front: 'Front', back: 'Back', source: 'Saunders' }} onReveal={onReveal} />)
    const card = screen.getByRole('button')

    expect(card).toHaveAccessibleName('Front Show answer')

    fireEvent.click(card)
    expect(card).toHaveAccessibleName('Back Source: Saunders Show question')
    expect(screen.getByRole('status')).toHaveTextContent('Answer shown')

    fireEvent.click(card)
    expect(card).toHaveAccessibleName('Front Show answer')
    expect(onReveal).toHaveBeenCalledTimes(1)
  })
})

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'

vi.mock('../../components/AddFlashcardButton.css', () => ({}))
vi.mock('../../services/api', () => ({ api: { createFlashcard: vi.fn() } }))

import { api } from '../../services/api'
import { AddFlashcardButton } from '../../components/AddFlashcardButton'

const card = {
  id: 'c1', userId: 'u1', topic: 'Cardiac', category: 'FLASHCARD' as const, notes: null,
  createdAt: '', updatedAt: '', question: { front: 'The front', back: 'The back' },
}

function renderButton(rationale = 'Because.') {
  return render(<AddFlashcardButton topic="Cardiac" rationale={rationale} stem="Why?" source="Book" />)
}

const click = () => fireEvent.click(screen.getByRole('button', { name: 'Add to flashcard +' }))

function setOnline(online: boolean) {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(online)
  act(() => { window.dispatchEvent(new Event(online ? 'online' : 'offline')) })
}

describe('AddFlashcardButton', () => {
  beforeEach(() => vi.clearAllMocks())
  afterEach(() => vi.restoreAllMocks())

  it('renders nothing for a blank rationale', () => {
    const { container } = renderButton('   ')
    expect(container).toBeEmptyDOMElement()
  })

  it('renders nothing for a question that failed to generate', () => {
    const { container } = render(<AddFlashcardButton topic="Cardiac" rationale="It failed." source="Error" />)
    expect(container).toBeEmptyDOMElement()
  })

  it('still offers a card for an offline fallback case, which may have a real rationale', () => {
    render(<AddFlashcardButton topic="Cardiac" rationale="Because." source="Offline Fallback" />)
    expect(screen.getByRole('button', { name: 'Add to flashcard +' })).toBeInTheDocument()
  })

  it('shows progress, then a preview of the new card', async () => {
    let resolve!: (value: { card: typeof card; created: boolean }) => void
    vi.mocked(api.createFlashcard).mockReturnValue(new Promise((r) => { resolve = r }))
    renderButton()

    click()
    expect(screen.getByRole('button', { name: 'Making flashcard...' })).toBeDisabled()
    expect(api.createFlashcard).toHaveBeenCalledWith({ topic: 'Cardiac', rationale: 'Because.', stem: 'Why?', source: 'Book' })

    await act(async () => resolve({ card, created: true }))
    expect(screen.getByText('The front')).toBeInTheDocument()
    expect(screen.getByText('The back')).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Added to your flashcards. First review tomorrow.')
  })

  it('says when the card already exists', async () => {
    vi.mocked(api.createFlashcard).mockResolvedValue({ card, created: false })
    renderButton()
    click()
    expect(await screen.findByText('Already in your flashcards.')).toBeInTheDocument()
  })

  it.each([
    [400, 'Server says why'],
    [429, 'Server says why'],
    [502, "Couldn't make the flashcard. Please try again."],
  ])('shows a message for status %i and allows another try', async (status, shown) => {
    vi.mocked(api.createFlashcard).mockRejectedValue(
      Object.assign(new Error('Server says why'), { status }),
    )
    renderButton()
    click()
    expect(await screen.findByRole('alert')).toHaveTextContent(shown)
    expect(screen.getByRole('button', { name: 'Add to flashcard +' })).toBeEnabled()
  })

  it('is disabled while offline', () => {
    renderButton()

    setOnline(false)
    expect(screen.getByRole('button')).toBeDisabled()
    expect(screen.getByRole('status')).toHaveTextContent('Needs an internet connection')

    setOnline(true)
    expect(screen.getByRole('button')).toBeEnabled()
  })
})

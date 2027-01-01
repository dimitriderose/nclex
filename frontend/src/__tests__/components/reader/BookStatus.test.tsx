import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { BookStatus } from '../../../components/reader/BookStatus'
import { BOOK_ERRORS, type BookProgress } from '../../../hooks/useEPUBLoader'

const at = (received: number | null, total: number | null): BookProgress => ({ phase: 'downloading', received, total })

function show(progress: BookProgress, failure: keyof typeof BOOK_ERRORS | null = null) {
  const handlers = { onClose: vi.fn(), onCancel: vi.fn(), onRetry: vi.fn() }
  const view = render(
    <BookStatus title="Nursing Skills 2e" progress={progress} failure={failure}
      error={failure && BOOK_ERRORS[failure]} {...handlers} />,
  )
  return { ...handlers, ...view, said: () => view.container.querySelector('[aria-live="polite"]')!.textContent }
}

const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))

describe('BookStatus', () => {
  it('shows how far the download is, without a percentage, and can cancel it', () => {
    const { onCancel, onClose, said, container } = show(at(45_300_000, 129_672_498))

    expect(screen.getByRole('heading')).toHaveTextContent('Downloading Nursing Skills 2e')
    expect(screen.getByText('45 of 130 MB')).toBeInTheDocument()
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuetext', '45 of 130 MB')
    expect(said()).toBe('Downloading Nursing Skills 2e, 40 of 130 MB')
    expect(container.textContent).not.toContain('%')
    click('Cancel')
    click('Textbooks')
    expect(onCancel).toHaveBeenCalledOnce()
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('counts what has come when the size is unknown', () => {
    const { said } = show(at(45_000_000, null))

    expect(screen.getByText('45 MB downloaded')).toBeInTheDocument()
    expect(screen.getByRole('progressbar')).not.toHaveAttribute('aria-valuenow')
    expect(said()).toBe('Downloading Nursing Skills 2e, 40 MB downloaded')
  })

  it('shows no count where there is none to show', () => {
    const { said } = show(at(null, 129_672_498))

    expect(screen.queryByText(/MB/)).toBeNull()
    expect(said()).toBe('Downloading Nursing Skills 2e')
  })

  it('says the book is opening, with the way out and no Cancel', () => {
    const { said } = show({ phase: 'opening', received: null, total: null })

    expect(screen.getByRole('heading')).toHaveTextContent('Opening book…')
    expect(said()).toBe('Opening book…')
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Textbooks' })).toBeInTheDocument()
  })

  it.each(['offline', 'stopped', 'other'] as const)('says why it failed (%s) and tries again', (failure) => {
    const { onRetry } = show(at(1, 2), failure)

    expect(screen.getByRole('alert')).toHaveTextContent(BOOK_ERRORS[failure])
    click('Try again')
    expect(onRetry).toHaveBeenCalledOnce()
    expect(screen.getByRole('button', { name: 'Textbooks' })).toBeInTheDocument()
  })
})

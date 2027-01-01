import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { TextbookList } from '../../components/TextbookList'

const download = () => screen.getByRole('button', { name: 'Download Nursing Skills 2e' })

describe('TextbookList', () => {
  it('reads the book picked and credits OpenRN once', async () => {
    const onRead = vi.fn()
    render(<TextbookList onRead={onRead} />)

    await userEvent.click(screen.getByRole('button', { name: 'Read Nursing Skills 2e' }))

    expect(onRead).toHaveBeenCalledWith(expect.objectContaining({ key: 'skills' }))
    expect(screen.getAllByText(/OpenRN/)).toHaveLength(1)
  })

  it('shows each book\'s size by Read, and reads it out with the button', () => {
    render(<TextbookList onRead={vi.fn()} />)

    expect(screen.getByRole('button', { name: 'Read Nursing Skills 2e' })).toHaveAccessibleDescription('130 MB')
    expect(screen.getByRole('button', { name: 'Read Nursing Pharmacology 3e' })).toHaveAccessibleDescription('122 MB')
    expect(screen.getAllByText(/^\d+ MB$/)).toHaveLength(8)
  })

  it('says which books are not for commercial use, with their licence', () => {
    render(<TextbookList onRead={vi.fn()} />)

    const marked = screen.getAllByText(/Not for commercial use/).map((note) => note.closest('.library-card')!)

    expect(marked.map((card) => card.querySelector('h2')!.textContent))
      .toEqual(['Nursing Pharmacology 3e', 'Nursing Advanced Skills 2e'])
    for (const link of screen.getAllByRole('link', { name: 'CC BY-NC-SA 4.0' })) {
      expect(link).toHaveAttribute('href', 'https://creativecommons.org/licenses/by-nc-sa/4.0/')
    }
    expect(screen.getByRole('link', { name: 'CC BY 4.0' }))
      .toHaveAttribute('href', 'https://creativecommons.org/licenses/by/4.0/')
  })

  it('opens the downloads from the keyboard, and Escape folds them away', async () => {
    render(<TextbookList onRead={vi.fn()} />)
    expect(screen.queryByRole('link', { name: 'EPUB' })).not.toBeInTheDocument()

    download().focus()
    await userEvent.keyboard('{Enter}')
    expect(download()).toHaveAttribute('aria-expanded', 'true')
    await userEvent.tab()
    expect(screen.getByRole('link', { name: 'EPUB' })).toHaveFocus()
    await userEvent.tab()
    expect(screen.getByRole('link', { name: 'PDF' })).toHaveFocus()
    await userEvent.keyboard('{Escape}')

    expect(screen.queryByRole('link', { name: 'EPUB' })).not.toBeInTheDocument()
    expect(download()).toHaveFocus()
  })

  it('folds them away when the focus moves on, or a file is picked', async () => {
    render(<TextbookList onRead={vi.fn()} />)

    await userEvent.click(download())
    await userEvent.click(screen.getByRole('button', { name: 'Read Nursing Pharmacology 3e' }))
    expect(download()).toHaveAttribute('aria-expanded', 'false')

    await userEvent.click(download())
    await userEvent.click(screen.getByRole('link', { name: 'PDF' }))
    expect(download()).toHaveAttribute('aria-expanded', 'false')
    // Escape on a closed button does nothing.
    await userEvent.keyboard('{Escape}')
    expect(download()).toHaveAttribute('aria-expanded', 'false')
  })
})

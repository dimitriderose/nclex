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
    expect(screen.getAllByText(/OpenRN \(CC-BY 4\.0\)/)).toHaveLength(1)
  })

  it('opens the downloads from the keyboard, and Escape folds them away', async () => {
    render(<TextbookList onRead={vi.fn()} />)
    expect(screen.queryByRole('link')).not.toBeInTheDocument()

    download().focus()
    await userEvent.keyboard('{Enter}')
    expect(download()).toHaveAttribute('aria-expanded', 'true')
    await userEvent.tab()
    expect(screen.getByRole('link', { name: 'EPUB' })).toHaveFocus()
    await userEvent.tab()
    expect(screen.getByRole('link', { name: 'PDF' })).toHaveFocus()
    await userEvent.keyboard('{Escape}')

    expect(screen.queryByRole('link')).not.toBeInTheDocument()
    expect(download()).toHaveFocus()
  })

  it('folds them away when the focus moves on, or a file is picked', async () => {
    render(<TextbookList onRead={vi.fn()} />)

    await userEvent.click(download())
    await userEvent.click(screen.getByRole('button', { name: 'Read Nursing Pharmacology' }))
    expect(download()).toHaveAttribute('aria-expanded', 'false')

    await userEvent.click(download())
    await userEvent.click(screen.getByRole('link', { name: 'PDF' }))
    expect(download()).toHaveAttribute('aria-expanded', 'false')
    // Escape on a closed button does nothing.
    await userEvent.keyboard('{Escape}')
    expect(download()).toHaveAttribute('aria-expanded', 'false')
  })
})

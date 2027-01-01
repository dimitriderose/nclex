import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useReadingPosition } from '../../hooks/useReadingPosition'
import { api } from '../../services/api'

vi.mock('../../reader/readerLogger', () => ({
  readerLog: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))
vi.mock('../../services/api', () => ({
  api: { getReadingPosition: vi.fn(), setReadingPosition: vi.fn() },
}))

const place = (page: number) => ({ position: { page } }) as never

describe('useReadingPosition', () => {
  const flipTo = vi.fn()
  let answer: (value: never) => void
  let fail: (err: Error) => void

  beforeEach(() => {
    vi.useFakeTimers()
    flipTo.mockReset()
    vi.mocked(api.getReadingPosition).mockReset()
      .mockImplementation(() => new Promise((resolve, reject) => { answer = resolve; fail = reject }))
    vi.mocked(api.setReadingPosition).mockReset().mockResolvedValue({} as never)
  })
  afterEach(() => vi.useRealTimers())

  const open = () => {
    const first = { ready: false, currentPage: 0, totalPages: 1 }
    const hook = renderHook((props) => useReadingPosition({ contentKey: 'k', flipTo, ...props }), { initialProps: first })
    return (next: Partial<typeof first> = {}) => {
      Object.assign(first, next)
      hook.rerender({ ...first })
    }
  }
  const wait = () => act(() => vi.advanceTimersByTimeAsync(2000))
  const saved = () => vi.mocked(api.setReadingPosition).mock.calls.map(([, position]) => position.page)

  it.each(['before', 'after'])('restores once a position that arrives %s the book is ready', async (when) => {
    const set = open()
    if (when === 'before') await act(async () => answer(place(500)))
    await wait()
    expect(flipTo).not.toHaveBeenCalled()
    expect(api.setReadingPosition).not.toHaveBeenCalled()

    set({ ready: true, totalPages: 1000 })
    if (when === 'after') await act(async () => answer(place(500)))
    expect(flipTo.mock.calls).toEqual([[500, false]])
    set({ currentPage: 500 })
    await wait()
    set({ totalPages: 900 })
    await wait()

    expect(api.getReadingPosition).toHaveBeenCalledTimes(1)
    expect(flipTo).toHaveBeenCalledTimes(1)
    expect(saved()).toEqual([500, 500])
  })

  it('saves nothing after a failed request until the student turns a page', async () => {
    const set = open()
    await act(async () => fail(new Error('offline')))
    set({ ready: true, totalPages: 1000 })
    await wait()
    expect(flipTo).not.toHaveBeenCalled()
    expect(api.setReadingPosition).not.toHaveBeenCalled()

    set({ currentPage: 1 })
    await wait()
    expect(saved()).toEqual([1])
  })

  it('saves the first page where no place was saved', async () => {
    const set = open()
    await act(async () => answer(null as never))
    set({ ready: true, totalPages: 10 })
    await wait()
    expect(saved()).toEqual([0])
  })
})

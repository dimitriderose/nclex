import { describe, it, expect, vi, afterEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useWakeLock } from '../../hooks/useWakeLock'

const show = (state: DocumentVisibilityState) => {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true })
  document.dispatchEvent(new Event('visibilitychange'))
}
const flush = () => act(async () => {})

function stubLock(request: () => Promise<unknown>) {
  Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true })
}

afterEach(() => {
  delete (navigator as unknown as Record<string, unknown>).wakeLock
  delete (document as unknown as Record<string, unknown>).visibilityState
})

const sentinel = () => {
  const s = Object.assign(new EventTarget(), {
    released: false,
    release: vi.fn(async () => { s.released = true }),
    // As the browser does when it takes the lock back.
    taken: () => {
      s.released = true
      s.dispatchEvent(new Event('release'))
    },
  })
  return s
}

describe('useWakeLock', () => {
  it('holds the screen while active, takes it again on return, and lets go on exit', async () => {
    const locks = [sentinel(), sentinel()]
    let next = 0
    const request = vi.fn(async () => locks[next++])
    stubLock(request)
    const { result, rerender } = renderHook((on: boolean) => useWakeLock(on), { initialProps: false })
    expect(request).not.toHaveBeenCalled()
    rerender(true)
    await flush()
    expect(result.current).toBe(false)
    // Still held: not asked again.
    act(() => show('visible'))
    expect(request).toHaveBeenCalledTimes(1)
    // The browser lets go of it when the page is hidden.
    locks[0].released = true
    act(() => show('hidden'))
    act(() => show('visible'))
    await flush()
    expect(request).toHaveBeenCalledTimes(2)
    rerender(false)
    expect(locks[1].release).toHaveBeenCalled()
    act(() => show('visible'))
    expect(request).toHaveBeenCalledTimes(2)
  })

  it('says so where there is none, or it is refused', async () => {
    const none = renderHook(() => useWakeLock(true))
    expect(none.result.current).toBe(true)
    none.unmount()
    stubLock(() => Promise.reject(new Error('low battery')))
    const refused = renderHook(() => useWakeLock(true))
    await flush()
    expect(refused.result.current).toBe(true)
  })

  it('asks again for a lock taken back in view, and says so when refused', async () => {
    const locks = [sentinel(), sentinel()]
    const request = vi.fn()
      .mockResolvedValueOnce(locks[0])
      .mockResolvedValueOnce(locks[1])
      .mockRejectedValue(new Error('low battery'))
    stubLock(request)
    const { result } = renderHook(() => useWakeLock(true))
    await flush()
    act(() => locks[0].taken())
    await flush()
    expect(request).toHaveBeenCalledTimes(2)
    expect(result.current).toBe(false)
    act(() => locks[1].taken())
    await flush()
    expect(result.current).toBe(true)
  })

  it('lets go of a lock that arrives after it has stopped', async () => {
    const lock = sentinel()
    stubLock(async () => lock)
    renderHook(() => useWakeLock(true)).unmount()
    await flush()
    expect(lock.release).toHaveBeenCalled()
  })
})

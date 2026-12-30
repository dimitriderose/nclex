import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { StrictMode } from 'react'
import { act, renderHook } from '@testing-library/react'
import { useLeaveGuard } from '../../hooks/useLeaveGuard'

// Both history.back() and the popstate it causes are asynchronous.
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)))
const guarded = () => !!window.history.state?.leaveGuard
const browserBack = async () => {
  window.history.back()
  await settle()
}

describe('useLeaveGuard after a reload', () => {
  // What a reload leaves behind: the page's own entry, and the guard's on top of it.
  beforeEach(async () => {
    window.history.pushState({ idx: 0, usr: 'page' }, '')
    window.history.pushState({ idx: 1, usr: 'page', leaveGuard: true }, '')
  })

  afterEach(() => vi.restoreAllMocks())

  const mount = (active: boolean, onBack = vi.fn()) =>
    renderHook(({ on }) => useLeaveGuard(on, onBack), { initialProps: { on: active }, wrapper: StrictMode })

  it('takes the extra entry away, once, without the router hearing', async () => {
    const back = vi.spyOn(window.history, 'back')
    const router = vi.fn()
    window.addEventListener('popstate', router)

    mount(false)
    await settle()

    expect(back).toHaveBeenCalledTimes(1)
    expect(window.history.state).toEqual({ idx: 0, usr: 'page' })
    expect(router).not.toHaveBeenCalled()
    window.removeEventListener('popstate', router)
  })

  it('guards again when resumed before the old entry has gone', async () => {
    const onBack = vi.fn()
    const view = mount(false, onBack)
    view.rerender({ on: true })
    await settle()
    expect(guarded()).toBe(true)
    expect(window.history.state.idx).toBe(1)

    await browserBack()

    expect(onBack).toHaveBeenCalledWith(-1)
    expect(guarded()).toBe(true)
    view.unmount()
  })

  it('keeps the entry when there is something to guard from the start', async () => {
    const back = vi.spyOn(window.history, 'back')
    const view = mount(true)
    await settle()

    expect(back).not.toHaveBeenCalled()
    expect(guarded()).toBe(true)
    view.unmount()
  })
})

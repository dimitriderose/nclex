import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

describe('beep', () => {
  beforeEach(() => vi.resetModules())
  afterEach(() => vi.unstubAllGlobals())

  it('plays a 150 ms tone on one shared context', async () => {
    const tone = { frequency: {}, connect: vi.fn(), start: vi.fn(), stop: vi.fn() }
    const resume = vi.fn(() => Promise.reject(new Error('not allowed')))
    const Context = vi.fn(() => ({
      currentTime: 1,
      destination: {},
      resume,
      createOscillator: () => tone,
      createGain: () => ({ gain: {}, connect: vi.fn() }),
    }))
    vi.stubGlobal('AudioContext', Context)
    const { beep, unlockBeep } = await import('../../services/beep')
    unlockBeep()
    beep()
    expect(resume).toHaveBeenCalled()
    expect(tone.stop).toHaveBeenCalledWith(1.15)
    expect(Context).toHaveBeenCalledTimes(1)
  })

  it('stays silent without Web Audio', async () => {
    vi.stubGlobal('AudioContext', undefined)
    const { beep, unlockBeep } = await import('../../services/beep')
    expect(() => { unlockBeep(); beep() }).not.toThrow()
  })
})

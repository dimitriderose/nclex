import { afterEach, describe, expect, it, vi } from 'vitest'
import { answersSaved, trackAnswerSave } from '../../services/answer-saves'

describe('answersSaved', () => {
  afterEach(() => vi.useRealTimers())

  it('resolves at once when nothing is being saved', async () => {
    await expect(answersSaved()).resolves.toBeUndefined()
  })

  it('waits for an answer that is still being saved', async () => {
    let finish = () => {}
    const save = trackAnswerSave(new Promise<void>((resolve) => { finish = resolve }))
    let ready = false
    const wait = answersSaved().then(() => { ready = true })
    await Promise.resolve()
    expect(ready).toBe(false)
    finish()
    await save
    await wait
    expect(ready).toBe(true)
  })

  it('does not reject when a save fails', async () => {
    const save = trackAnswerSave(Promise.reject(new Error('full')))
    await expect(answersSaved()).resolves.toBeUndefined()
    await expect(save).rejects.toThrow('full')
  })

  it('gives up waiting on a save that hangs', async () => {
    vi.useFakeTimers()
    trackAnswerSave(new Promise<void>(() => {}))
    let ready = false
    answersSaved().then(() => { ready = true })
    await vi.advanceTimersByTimeAsync(2_900)
    expect(ready).toBe(false)
    await vi.advanceTimersByTimeAsync(200)
    expect(ready).toBe(true)
  })
})

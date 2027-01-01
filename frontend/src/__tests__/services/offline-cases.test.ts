import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('../../services/session', () => ({ apiFetch: vi.fn() }))

import { offlineCases } from '../../services/offline-cases'
import { offlineSaved } from '../../services/offline-saved'
import { apiFetch } from '../../services/session'

const answer = (body: unknown, status = 200) =>
  vi.mocked(apiFetch).mockResolvedValue(new Response(JSON.stringify(body), { status }))

describe('offlineCases', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.mocked(apiFetch).mockReset()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  it('saves the built-in cases, and an empty list replaces them', async () => {
    answer([{ id: 'c1' }])
    expect(await offlineCases.refresh()).toEqual([{ id: 'c1' }])
    expect(apiFetch).toHaveBeenCalledWith('/api/ngn/built-in', { credentials: 'include' })
    expect(offlineCases.getCases()).toEqual([{ id: 'c1' }])

    answer([])
    await offlineCases.refresh()
    expect(offlineCases.getCases()).toEqual([])
  })

  it('marks a save as under way, and says when the new cases are in', async () => {
    const seen: [boolean, number][] = []
    const unsubscribe = offlineSaved.subscribe(() => seen.push([offlineSaved.isSaving(), offlineCases.getCases().length]))
    answer([{ id: 'c1' }])
    await offlineCases.refresh()
    unsubscribe()

    expect(seen).toEqual([[true, 0], [false, 1]])
  })

  it.each([
    ['an error status', () => answer([], 500)],
    ['something other than a list', () => answer({ authenticated: false })],
    ['no connection', () => vi.mocked(apiFetch).mockRejectedValue(new TypeError('offline'))],
    ['a sign-in page', () => vi.mocked(apiFetch).mockResolvedValue(new Response('<html>'))],
  ])('keeps the saved cases after %s', async (_name, arrange) => {
    localStorage.setItem('nclex:offline_cases', '[{"id":"old"}]')
    arrange()

    expect(await offlineCases.refresh()).toBeNull()

    expect(offlineCases.getCases()).toEqual([{ id: 'old' }])
  })

  it('still returns the list when it cannot be saved', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError')
    })
    answer([{ id: 'c1' }])

    expect(await offlineCases.refresh()).toEqual([{ id: 'c1' }])
    vi.restoreAllMocks()
  })

  it.each(['not json', '{}'])('reads %s as no cases', (stored) => {
    localStorage.setItem('nclex:offline_cases', stored)
    expect(offlineCases.getCases()).toEqual([])
  })
})

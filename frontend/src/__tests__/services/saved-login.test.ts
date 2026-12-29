import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { clearSavedLogin, loadSavedLogin, saveLogin } from '../../services/saved-login'
import { isStudyDataKey } from '../../services/user-study-data'
import type { AuthUser } from '../../types'

const KEY = 'nclex:saved_login'
const DAY = 24 * 60 * 60 * 1000
const user: AuthUser = { authenticated: true, userId: 'u1', email: 'a@b.com', role: 'USER' }

const store = (confirmedAt: string, extra: Record<string, unknown> = {}) =>
  localStorage.setItem(KEY, JSON.stringify({ userId: 'u1', email: 'a@b.com', role: 'USER', confirmedAt, ...extra }))
const daysAgo = (days: number) => new Date(Date.now() - days * DAY).toISOString()

describe('saved login', () => {
  beforeEach(() => localStorage.clear())
  afterEach(() => vi.restoreAllMocks())

  it('saves and loads the login, stamped with the time', () => {
    saveLogin(user)

    expect(loadSavedLogin()).toEqual(user)
    expect(Date.parse(JSON.parse(localStorage.getItem(KEY)!).confirmedAt)).toBeCloseTo(Date.now(), -4)
  })

  it('keeps the display name and question mode', () => {
    const named: AuthUser = { ...user, displayName: 'Sam', questionMode: 'NGN' }
    saveLogin(named)
    expect(loadSavedLogin()).toEqual(named)

    saveLogin({ ...named, displayName: null })
    expect(loadSavedLogin()).toHaveProperty('displayName', null)
  })

  it('loads an entry from before those, or with odd ones, without them', () => {
    store(daysAgo(0))
    expect(loadSavedLogin()).toStrictEqual(user)

    store(daysAgo(0), { displayName: 7, questionMode: 'OTHER' })
    expect(loadSavedLogin()).toStrictEqual(user)
  })

  it('is not content', () => {
    expect(isStudyDataKey(KEY)).toBe(true)
  })

  it.each([
    ['just under 7 days old', daysAgo(6.9), true],
    ['over 7 days old', daysAgo(7.1), false],
    ['slightly in the future', daysAgo(-0.5), true],
    ['over a day in the future', daysAgo(-1.1), false],
    ['not a date', 'soon', false],
  ])('counts an entry %s: %s', (_name, confirmedAt, counts) => {
    store(confirmedAt)

    expect(loadSavedLogin() !== null).toBe(counts)
  })

  it.each(['not json{', 'null', '5', '[]', '{"userId":"u1"}'])('ignores junk: %s', (raw) => {
    localStorage.setItem(KEY, raw)

    expect(loadSavedLogin()).toBeNull()
  })

  it('ignores a field of the wrong type', () => {
    store(daysAgo(0), { email: 7 })

    expect(loadSavedLogin()).toBeNull()
  })

  it('is not restored while a logout is pending', () => {
    saveLogin(user)
    localStorage.setItem('nclex:logout_pending', '1')

    expect(loadSavedLogin()).toBeNull()
  })

  it('removes the login, or only the named student\'s', () => {
    saveLogin(user)
    clearSavedLogin('u2')
    expect(loadSavedLogin()).toEqual(user)

    clearSavedLogin('u1')
    expect(localStorage.getItem(KEY)).toBeNull()

    saveLogin(user)
    clearSavedLogin()
    expect(localStorage.getItem(KEY)).toBeNull()
  })

  it('never throws when storage is blocked', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    for (const method of ['getItem', 'setItem', 'removeItem'] as const) {
      vi.spyOn(Storage.prototype, method).mockImplementation(() => { throw new Error('blocked') })
    }

    expect(() => saveLogin(user)).not.toThrow()
    expect(loadSavedLogin()).toBeNull()
    expect(() => clearSavedLogin()).not.toThrow()
  })
})

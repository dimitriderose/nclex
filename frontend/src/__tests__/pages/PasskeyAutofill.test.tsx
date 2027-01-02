import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { StrictMode } from 'react'
import { act, render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { LoginPage } from '../../pages/LoginPage'
import { assertion, browserError, fakePasskeySupport } from '../../test/mocks/passkeys'

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const student = { authenticated: true, userId: 'u1', email: 'a@b.com', role: 'USER' }
const OPTIONS = '/api/auth/passkey/options'
const MINUTE = 60_000

let requests: string[]
// Replies that differ from success, by path.
let failures: Record<string, () => Response | Promise<Response>>
let browser: ReturnType<typeof fakePasskeySupport>
// The signals of the autofill requests made, and the last one's answer.
let offered: AbortSignal[]
let pick: () => void
// How many get() calls are open, and the most there have been at once.
let open: number
let mostOpen: number
const onLogin = vi.fn()

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
  onLogin.mockReset()
  requests = []
  failures = {}
  offered = []
  open = 0
  mostOpen = 0
  browser = fakePasskeySupport()
  browser.publicKeyCredential.isConditionalMediationAvailable = vi.fn().mockResolvedValue(true)
  browser.get.mockImplementation(({ mediation, signal }: CredentialRequestOptions) => {
    mostOpen = Math.max(mostOpen, ++open)
    const answer = mediation !== 'conditional'
      ? Promise.resolve(assertion)
      : new Promise((resolve, reject) => {
        offered.push(signal!)
        pick = () => resolve(assertion)
        signal!.addEventListener('abort', () => reject(browserError('AbortError')))
      })
    return answer.finally(() => { open-- })
  })
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    // The sign-in page's question about sign-up links, not counted here.
    if (url === '/api/auth/signup') return reply({ linkRequired: false })
    requests.push(url)
    if (failures[url]) return failures[url]()
    if (url === '/api/auth/me') return reply(student)
    return reply({ ceremonyId: `c${requests.length}`, publicKey: { challenge: 'AQID', rpId: 'localhost' } })
  }))
})

afterEach(() => {
  browser.remove()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

const wait = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

async function openLogin() {
  const view = render(
    <StrictMode><MemoryRouter><LoginPage onLogin={onLogin} sessionEnded={false} /></MemoryRouter></StrictMode>,
  )
  await wait()
  return view
}

const click = async (name: string) => {
  fireEvent.click(screen.getByRole('button', { name }))
  await wait()
}
const select = async () => {
  await act(async () => pick())
  await wait()
}
const optionsAsked = () => requests.filter((url) => url === OPTIONS).length
const live = () => offered.filter((signal) => !signal.aborted).length
const quiet = () => {
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  expect(screen.queryByRole('status')).not.toBeInTheDocument()
}

describe('passkey autofill', () => {
  it('offers passkeys under the email box, once', async () => {
    await openLogin()

    expect(screen.getByLabelText('Email')).toHaveAttribute('autocomplete', 'username webauthn')
    expect(screen.getByLabelText('Email')).toHaveAttribute('type', 'email')
    expect(screen.getByLabelText('Password')).toHaveAttribute('autocomplete', 'current-password')
    expect(optionsAsked()).toBe(1)
    expect(browser.get).toHaveBeenCalledTimes(1)
    expect(browser.get.mock.calls[0][0]).toMatchObject({ mediation: 'conditional' })
    expect(live()).toBe(1)
  })

  it.each([
    ['says no', () => browser.publicKeyCredential.isConditionalMediationAvailable!.mockResolvedValue(false)],
    ['fails', () => browser.publicKeyCredential.isConditionalMediationAvailable!.mockRejectedValue(new Error('no'))],
    ['is missing', () => delete browser.publicKeyCredential.isConditionalMediationAvailable],
  ])('is left out where the browser check %s', async (_, arrange) => {
    arrange()
    await openLogin()
    expect(requests).toEqual([])
    quiet()
  })

  it('signs in with the one picked, without an offer', async () => {
    await openLogin()

    await select()

    expect(onLogin).toHaveBeenCalledTimes(1)
    expect(onLogin).toHaveBeenCalledWith(student)
    expect(requests).toEqual([OPTIONS, '/api/auth/passkey/login', '/api/auth/me'])
    expect(localStorage.getItem('passkeys:used_here')).toBe('1')
  })

  it.each([
    [reply({ message: 'x' }, 401), 'Could not sign in with that passkey.', 0],
    [reply({ error: 'RateLimitException', message: 'Try again later.' }, 429), 'Try again later.', 0],
    [reply({ error: 'UnknownPasskeyException', message: 'That passkey is gone.' }, 401), 'That passkey is gone.', 1],
  ])('reports a refusal of the one picked, then offers again (%#)', async (response, message, signals) => {
    const signal = (browser.publicKeyCredential.signalUnknownCredential = vi.fn().mockResolvedValue(undefined))
    failures['/api/auth/passkey/login'] = () => response
    await openLogin()

    await select()

    expect(screen.getByRole('alert')).toHaveTextContent(message)
    expect(signal).toHaveBeenCalledTimes(signals)
    expect(onLogin).not.toHaveBeenCalled()
    expect(optionsAsked()).toBe(2)
    expect(live()).toBe(1)
  })

  it.each([
    ['the options are refused', () => { failures[OPTIONS] = () => reply({ message: 'Too many.' }, 429) }],
    ['the options cannot be fetched', () => { failures[OPTIONS] = () => Promise.reject(new TypeError('offline')) }],
    ['the browser refuses', () => browser.get.mockRejectedValue(browserError('NotAllowedError'))],
  ])('says nothing when %s', async (_, arrange) => {
    arrange()
    await openLogin()
    quiet()
    expect(screen.getByRole('button', { name: 'Sign in with a passkey' })).toBeEnabled()
  })

  it('takes a fresh challenge every twenty-five minutes, ahead of the server’s thirty', async () => {
    await openLogin()

    await wait(25 * MINUTE - 1000)
    expect(optionsAsked()).toBe(1)
    await wait(1000)

    expect(optionsAsked()).toBe(2)
    expect(offered).toHaveLength(2)
    expect(live()).toBe(1)
    expect(mostOpen).toBe(1)
  })

  it('waits while the page is hidden, and catches up when it is seen again', async () => {
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
    const show = async (state: DocumentVisibilityState) => {
      visibility.mockReturnValue(state)
      fireEvent(document, new Event('visibilitychange'))
      await wait()
    }
    await openLogin()

    await show('hidden')
    await show('visible')
    expect(optionsAsked()).toBe(1)

    await show('hidden')
    await wait(40 * MINUTE)
    expect(optionsAsked()).toBe(1)
    expect(live()).toBe(0)

    await show('visible')
    expect(optionsAsked()).toBe(2)
    expect(live()).toBe(1)
  })

  it('starts once back online', async () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    await openLogin()
    expect(requests).toEqual([])

    online.mockReturnValue(true)
    fireEvent(window, new Event('online'))
    await wait()

    expect(optionsAsked()).toBe(1)
  })

  it('makes way for the button, and comes back after a cancelled prompt', async () => {
    const answer = browser.get.getMockImplementation()!
    await openLogin()
    browser.get.mockImplementation((request: CredentialRequestOptions) => {
      if (request.mediation === 'conditional') return answer(request)
      expect(open).toBe(0)
      return Promise.reject(browserError('NotAllowedError'))
    })

    await click('Sign in with a passkey')

    expect(offered[0].aborted).toBe(true)
    expect(screen.getByRole('status')).toHaveTextContent('No passkey was used.')
    expect(offered).toHaveLength(2)
    expect(live()).toBe(1)
  })

  it('signs in from the button with nothing left open', async () => {
    await openLogin()

    await click('Sign in with a passkey')

    expect(onLogin).toHaveBeenCalledWith(student)
    expect(mostOpen).toBe(1)
  })

  it('stops for a password sign-in, and comes back if that fails', async () => {
    let refuse: () => void = () => {}
    failures['/api/auth/login'] = () => new Promise((resolve) => { refuse = () => resolve(reply({}, 401)) })
    await openLogin()
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'a@b.com' } })
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'password123' } })

    await click('Sign in')
    expect(live()).toBe(0)
    await wait(10 * MINUTE)
    expect(optionsAsked()).toBe(1)

    await act(async () => refuse())
    await wait()
    expect(screen.getByRole('alert')).toHaveTextContent('Incorrect email or password.')
    expect(live()).toBe(1)
  })

  it('is off while creating an account', async () => {
    await openLogin()

    await click('Create an account')

    expect(live()).toBe(0)
    expect(screen.getByLabelText('Email')).toHaveAttribute('autocomplete', 'username')
    expect(screen.getByLabelText('Password')).toHaveAttribute('autocomplete', 'new-password')
    await wait(10 * MINUTE)
    expect(optionsAsked()).toBe(1)

    await click('Sign in')
    expect(live()).toBe(1)
  })

  it('ends with the page', async () => {
    const view = await openLogin()

    view.unmount()
    await wait(10 * MINUTE)

    expect(live()).toBe(0)
    expect(optionsAsked()).toBe(1)
  })

  it.each(['from autofill', 'from the button'])('signs the app in after the page has gone, %s', async (way) => {
    let finish: () => void = () => {}
    failures['/api/auth/passkey/login'] = () => new Promise((resolve) => { finish = () => resolve(reply({})) })
    const view = await openLogin()
    if (way === 'from autofill') await select()
    else await click('Sign in with a passkey')

    view.unmount()
    await act(async () => finish())
    await wait()

    expect(onLogin).toHaveBeenCalledWith(student)
    await wait(30 * MINUTE)
    expect(live()).toBe(0)
  })

  it.each(['the options', 'the passkey'])('sends no sign-in if the page goes while waiting for %s', async (awaited) => {
    let answer: () => void = () => {}
    const view = await openLogin()
    if (awaited === 'the options') {
      failures[OPTIONS] = () => new Promise((resolve) => {
        answer = () => resolve(reply({ ceremonyId: 'c', publicKey: { challenge: 'AQID' } }))
      })
    } else {
      browser.get.mockImplementation(() => new Promise((resolve) => { answer = () => resolve(assertion) }))
    }
    await click('Sign in with a passkey')
    const prompts = browser.get.mock.calls.length

    view.unmount()
    await act(async () => answer())
    await wait()

    expect(browser.get.mock.calls.length).toBe(prompts)
    expect(requests).not.toContain('/api/auth/passkey/login')
    expect(onLogin).not.toHaveBeenCalled()
  })

  // As some password manager extensions do, which answer get() themselves.
  const ignoreAborts = () => browser.get.mockImplementation(({ mediation }: CredentialRequestOptions) =>
    mediation === 'conditional' ? new Promise(() => {}) : Promise.resolve(assertion))

  it('does not wait long for an aborted request, from the button', async () => {
    ignoreAborts()
    await openLogin()

    await click('Sign in with a passkey')
    await wait(500)

    expect(onLogin).toHaveBeenCalledWith(student)
  })

  it('does not wait long for an aborted request, before offering again', async () => {
    ignoreAborts()
    await openLogin()

    await wait(25 * MINUTE)
    await wait(500)

    expect(browser.get).toHaveBeenCalledTimes(2)
  })

  const typeLogin = () => {
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'a@b.com' } })
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'password123' } })
  }

  it.each(['/api/auth/login', '/api/account/cancel-deletion'])(
    'holds both buttons while %s is in flight', async (slow) => {
      let refuse: () => void = () => {}
      const held = () => new Promise<Response>((resolve) => { refuse = () => resolve(reply({ message: 'No.' }, 400)) })
      await openLogin()
      typeLogin()
      const passkey = screen.getByRole('button', { name: 'Sign in with a passkey' })
      const submit = screen.getByRole('button', { name: 'Sign in' })
      if (slow === '/api/auth/login') {
        failures[slow] = held
      } else {
        failures['/api/auth/login'] = () => reply({ error: 'AccountPendingDeletionException', message: 'Scheduled.' }, 403)
        failures[slow] = held
        await click('Sign in')
      }

      await click(slow === '/api/auth/login' ? 'Sign in' : 'Cancel deletion')

      expect(passkey).toBeDisabled()
      expect(submit).toBeDisabled()
      await act(async () => refuse())
      await wait()
      expect(passkey).toBeEnabled()
      expect(submit).toBeEnabled()
    })

  it('does not offer again beside the button prompt, even if a password sign-in fails meanwhile', async () => {
    failures['/api/auth/login'] = () => reply({}, 401)
    await openLogin()
    typeLogin()
    browser.get.mockImplementation(() => new Promise(() => {}))
    await click('Sign in with a passkey')
    const asked = optionsAsked()

    // As a password manager may, despite the disabled button.
    fireEvent.submit(screen.getByLabelText('Email').closest('form')!)
    await wait()

    expect(screen.getByRole('alert')).toHaveTextContent('Incorrect email or password.')
    expect(optionsAsked()).toBe(asked)
  })
})

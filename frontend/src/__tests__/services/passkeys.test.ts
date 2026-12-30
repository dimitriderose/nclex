import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  canOfferPasskey,
  createCredential,
  createPasskey,
  createPasskeyProblem,
  forgetPasskeyOnDevice,
  forgetPasskeyUse,
  newPasskeyLabel,
  unusedLabel,
  deviceLabel,
  dismissPasskeyPrompt,
  fromBase64url,
  getCredential,
  hasUsedPasskey,
  isPasskeyCancelled,
  isPasskeySupported,
  shouldOfferPasskey,
  signInWithPasskey,
  toBase64url,
} from '../../services/passkeys'
import { api, ApiError } from '../../services/api'
import { isLogoutPending, setLogoutPending, watchForLoginChange } from '../../services/session'
import { browserError, creationOptions, fakeExtension, fakePasskeySupport } from '../../test/mocks/passkeys'

const fetchMock = vi.fn()
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
let browser: ReturnType<typeof fakePasskeySupport>

beforeEach(() => {
  localStorage.clear()
  fetchMock.mockReset()
  browser = fakePasskeySupport()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => browser.remove())

const calls = () => fetchMock.mock.calls.map(([url, init]) => `${init?.method ?? 'GET'} ${url}`)
const sent = (index: number) => JSON.parse(fetchMock.mock.calls[index][1].body)

describe('passkey support and flags', () => {
  it('needs PublicKeyCredential and navigator.credentials', () => {
    expect(isPasskeySupported()).toBe(true)
    browser.remove()
    expect(isPasskeySupported()).toBe(false)
    expect(shouldOfferPasskey()).toBe(false)
  })

  it('stops offering once dismissed', () => {
    expect(shouldOfferPasskey()).toBe(true)
    dismissPasskeyPrompt()
    expect(shouldOfferPasskey()).toBe(false)
    expect(hasUsedPasskey()).toBe(false)
  })

  it('copes with blocked storage', () => {
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked') })
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked') })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    expect(hasUsedPasskey()).toBe(false)
    expect(() => dismissPasskeyPrompt()).not.toThrow()

    get.mockRestore()
    set.mockRestore()
    warn.mockRestore()
  })
})

describe('the offer', () => {
  it('needs a device that can hold a passkey itself', async () => {
    const check = browser.publicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable!
    await expect(canOfferPasskey()).resolves.toBe(true)
    check.mockResolvedValue(false)
    await expect(canOfferPasskey()).resolves.toBe(false)
    check.mockRejectedValue(new Error('no'))
    await expect(canOfferPasskey()).resolves.toBe(false)
    delete browser.publicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable
    await expect(canOfferPasskey()).resolves.toBe(false)
  })

  it('does not hold up sign-in for a browser that never answers', async () => {
    vi.useFakeTimers()
    browser.publicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable!.mockReturnValue(new Promise(() => {}))
    const answer = canOfferPasskey()
    await vi.advanceTimersByTimeAsync(1000)
    await expect(answer).resolves.toBe(false)
    vi.useRealTimers()
  })

  it('can come back once the flag for a used passkey is cleared', () => {
    localStorage.setItem('passkeys:used_here', '1')
    expect(shouldOfferPasskey()).toBe(false)
    forgetPasskeyUse()
    expect(shouldOfferPasskey()).toBe(true)

    const remove = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => { throw new Error('blocked') })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(() => forgetPasskeyUse()).not.toThrow()
    remove.mockRestore()
    warn.mockRestore()
  })
})

describe('telling the device a passkey is gone', () => {
  it('names the site and the passkey', () => {
    const signal = (browser.publicKeyCredential.signalUnknownCredential = vi.fn().mockResolvedValue(undefined))
    forgetPasskeyOnDevice('-_8')
    expect(signal).toHaveBeenCalledWith({ rpId: window.location.hostname, credentialId: '-_8' })
  })

  it('never throws, with or without the browser being able to', async () => {
    expect(() => forgetPasskeyOnDevice('-_8')).not.toThrow()
    browser.publicKeyCredential.signalUnknownCredential = vi.fn().mockRejectedValue(new Error('no'))
    expect(() => forgetPasskeyOnDevice('-_8')).not.toThrow()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    browser.publicKeyCredential.signalUnknownCredential = vi.fn(() => { throw new Error('no') })
    expect(() => forgetPasskeyOnDevice('-_8')).not.toThrow()
    warn.mockRestore()
  })

  it.each([
    ['UnknownPasskeyException', 'That passkey is gone.', 1],
    ['UnauthorizedException', 'Authentication required', 0],
  ])('is done on sign-in only for that refusal (%s)', async (error, message, times) => {
    const signal = (browser.publicKeyCredential.signalUnknownCredential = vi.fn().mockResolvedValue(undefined))
    fetchMock
      .mockResolvedValueOnce(reply({ ceremonyId: 'c1', publicKey: { challenge: 'AQID', rpId: 'nclex.test' } }))
      .mockResolvedValueOnce(reply({ error, message: 'That passkey is gone.' }, 401))

    await expect(signInWithPasskey()).rejects.toMatchObject({ status: 401, message })

    expect(signal).toHaveBeenCalledTimes(times)
    if (times) expect(signal).toHaveBeenCalledWith({ rpId: 'nclex.test', credentialId: '-_8' })
  })
})

describe('names for new passkeys', () => {
  const named = (...labels: string[]) => labels.map((label) => ({ label }))

  it('numbers a name the account already has, whatever its case', () => {
    expect(unusedLabel(named('Mac'), 'Windows PC')).toBe('Windows PC')
    expect(unusedLabel(named('windows pc'), 'Windows PC')).toBe('Windows PC 2')
    expect(unusedLabel(named('Windows PC', 'WINDOWS PC 2'), 'Windows PC')).toBe('Windows PC 3')
  })

  it('looks at the account, and settles for the device name if it cannot', async () => {
    fetchMock.mockResolvedValueOnce(reply(named(deviceLabel())))
    await expect(newPasskeyLabel()).resolves.toBe(`${deviceLabel()} 2`)
    fetchMock.mockResolvedValue(reply({ message: 'no' }, 429))
    await expect(newPasskeyLabel()).resolves.toBe(deviceLabel())
  })
})

describe('a slow list of passkeys', () => {
  it('is not waited for longer than a second', async () => {
    vi.useFakeTimers()
    try {
      fetchMock.mockReturnValueOnce(new Promise(() => {}))
      const label = vi.fn()
      newPasskeyLabel().then(label)

      await vi.advanceTimersByTimeAsync(999)
      expect(label).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1)

      expect(label).toHaveBeenCalledWith(deviceLabel())
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('deviceLabel', () => {
  it.each([
    ['iPhone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)', 5],
    ['iPad', 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)', 5],
    ['iPad', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5],
    ['Mac', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 0],
    ['Android phone', 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile Safari', 5],
    ['Android tablet', 'Mozilla/5.0 (Linux; Android 14; SM-X700) Safari', 5],
    ['Windows PC', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 0],
    ['Chromebook', 'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0)', 0],
    ['Linux PC', 'Mozilla/5.0 (X11; Linux x86_64)', 0],
    ['Passkey', 'SomethingElse/1.0', 0],
  ])('names it %s', (label, userAgent, touchPoints) => {
    expect(deviceLabel(userAgent, touchPoints)).toBe(label)
  })

  it('reads the browser it runs in', () => {
    expect(deviceLabel()).toBeTruthy()
  })
})

describe('conversion', () => {
  it('goes to base64url and back without padding', () => {
    expect(toBase64url(new Uint8Array([251, 255]).buffer)).toBe('-_8')
    for (const length of [0, 1, 2, 3, 32]) {
      const data = Uint8Array.from({ length }, (_, i) => 255 - i)
      expect(new Uint8Array(fromBase64url(toBase64url(data.buffer)))).toEqual(data)
    }
  })

  it('gives create() binary values and returns text', async () => {
    const result = await createCredential({
      ...creationOptions,
      excludeCredentials: [{ type: 'public-key', id: '-_8' }],
    })

    const { publicKey } = browser.create.mock.calls[0][0]
    expect(new Uint8Array(publicKey.challenge)).toEqual(new Uint8Array([1, 2, 3]))
    expect(new Uint8Array(publicKey.user.id)).toEqual(new Uint8Array([4, 5, 6]))
    expect(new Uint8Array(publicKey.excludeCredentials[0].id)).toEqual(new Uint8Array([251, 255]))
    expect(result).toEqual({
      id: '-_8',
      rawId: '-_8',
      type: 'public-key',
      response: { clientDataJSON: 'AQ', attestationObject: 'Ag' },
      clientExtensionResults: {},
    })
  })

  it('does the same for get(), with or without a user handle', async () => {
    const result = await getCredential({ challenge: 'AQID', allowCredentials: [{ type: 'public-key', id: '-_8' }] })

    expect(new Uint8Array(browser.get.mock.calls[0][0].publicKey.allowCredentials[0].id)).toEqual(new Uint8Array([251, 255]))
    expect(result.response).toEqual({ clientDataJSON: 'AQ', authenticatorData: 'Ag', signature: 'Aw', userHandle: 'BA' })

    const empty = new ArrayBuffer(0)
    browser.get.mockResolvedValue({
      type: 'public-key',
      rawId: empty,
      response: { clientDataJSON: empty, authenticatorData: empty, signature: empty, userHandle: null },
    })
    expect((await getCredential({ challenge: 'AQID' })).response.userHandle).toBeNull()
  })
})

describe('errors', () => {
  it('counts a closed or timed-out sheet as cancelled, not as a problem', () => {
    for (const name of ['NotAllowedError', 'AbortError']) {
      expect(isPasskeyCancelled(browserError(name))).toBe(true)
      expect(createPasskeyProblem(browserError(name))).toBe('')
    }
    expect(isPasskeyCancelled(null)).toBe(false)
  })

  describe('explaining the others', () => {
    const general = "Couldn't create a passkey. Please try again or use your password."
    const wrongAddress = "Passkeys don't work at this address. Open the app at its usual address and try again."
    let logged: ReturnType<typeof vi.spyOn>

    beforeEach(() => {
      logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    })
    afterEach(() => vi.restoreAllMocks())

    it('keeps the answers it has for a passkey already here and for the server', () => {
      expect(createPasskeyProblem(browserError('InvalidStateError'))).toBe('This device already has a passkey for your account.')
      expect(createPasskeyProblem(new ApiError('Current password is incorrect', 400))).toBe('Current password is incorrect')
      expect(logged).not.toHaveBeenCalled()
    })

    it('says when the address is wrong', () => {
      expect(createPasskeyProblem(browserError('SecurityError'))).toBe(wrongAddress)
    })

    it('blames a password manager for a plain Error, which no browser throws', () => {
      expect(createPasskeyProblem(new Error('Something went wrong.'))).toMatch(/^A password manager extension, such as Bitwarden, stopped the passkey\./)
      expect(logged).toHaveBeenCalledWith('Passkey creation failed:', 'Error', 'Something went wrong.')
    })

    it('names the error and says what to check', () => {
      expect(createPasskeyProblem(new DOMException('The authenticator failed', 'NotReadableError'))).toBe(
        "Your browser or password manager couldn't create a passkey (NotReadableError). Check that this device has a PIN or screen lock, then try again."
      )
      expect(logged).toHaveBeenCalledWith('Passkey creation failed:', 'NotReadableError', 'The authenticator failed')
    })

    it.each([
      [new TypeError('Failed to fetch'), ' (TypeError: Failed to fetch)'],
      [new SyntaxError('Unexpected token <'), ' (SyntaxError: Unexpected token <)'],
      [null, ''],
    ])('blames no device for %s, but shows it', (err, detail) => {
      expect(createPasskeyProblem(err)).toBe(general + detail)
      expect(logged).toHaveBeenCalledTimes(1)
    })
  })
})

describe('creating and signing in', () => {
  const ceremony = { ceremonyId: 'c1', publicKey: creationOptions }

  it('asks for options with the password, then saves what the device made', async () => {
    fetchMock.mockResolvedValueOnce(reply(ceremony)).mockResolvedValueOnce(reply({ id: 'p1', label: 'Mac' }))

    await expect(createPasskey('password123', 'Mac')).resolves.toMatchObject({ id: 'p1' })

    expect(calls()).toEqual(['POST /api/account/passkeys/options', 'POST /api/account/passkeys'])
    expect(sent(0)).toEqual({ currentPassword: 'password123', label: 'Mac' })
    expect(sent(1)).toMatchObject({ ceremonyId: 'c1', label: 'Mac', credential: { id: '-_8' } })
    expect(hasUsedPasskey()).toBe(true)
  })

  it.each([[true, 'platform'], [false, undefined]])('for this device only (%s) asks for attachment %s', async (thisDeviceOnly, attachment) => {
    fetchMock
      .mockResolvedValueOnce(reply({ ceremonyId: 'c1', publicKey: { ...creationOptions, authenticatorSelection: { residentKey: 'required' } } }))
      .mockResolvedValueOnce(reply({ id: 'p1' }))

    await createPasskey('password123', 'Mac', { thisDeviceOnly })

    const { authenticatorSelection } = browser.create.mock.calls[0][0].publicKey
    expect(authenticatorSelection).toEqual({ residentKey: 'required', ...(attachment && { authenticatorAttachment: attachment }) })
  })

  it.each([['InvalidStateError', true], ['NotAllowedError', false]])('after %s remembers a passkey: %s', async (name, used) => {
    fetchMock.mockResolvedValueOnce(reply(ceremony))
    browser.create.mockRejectedValue(browserError(name))

    await expect(createPasskey('password123', 'Mac')).rejects.toMatchObject({ name })

    expect(calls()).toHaveLength(1)
    expect(hasUsedPasskey()).toBe(used)
  })

  it('signs in as a change of login, which settles an earlier logout', async () => {
    fetchMock.mockResolvedValueOnce(reply(ceremony)).mockResolvedValueOnce(reply({ message: 'ok' }))
    setLogoutPending(true)
    const changed = watchForLoginChange()

    await signInWithPasskey()

    expect(calls()).toEqual(['POST /api/auth/passkey/options', 'POST /api/auth/passkey/login'])
    expect(sent(1).ceremonyId).toBe('c1')
    expect(changed()).toBe(true)
    expect(isLogoutPending()).toBe(false)
    expect(hasUsedPasskey()).toBe(true)
  })

  it('does not renew or repeat a refused sign-in', async () => {
    fetchMock.mockResolvedValueOnce(reply(ceremony)).mockResolvedValue(reply({ message: 'no' }, 401))

    await expect(signInWithPasskey()).rejects.toMatchObject({ status: 401 })

    expect(calls()).toHaveLength(2)
    expect(hasUsedPasskey()).toBe(false)
  })

  it.each<[string, () => Promise<unknown>]>([
    ['login options', () => api.passkeyLoginOptions()],
    ['login', () => api.passkeyLogin('c', {} as never)],
    ['registration options', () => api.passkeyRegistrationOptions('p', 'x')],
    ['registration', () => api.registerPasskey('c', {} as never, 'x')],
    ['rename', () => api.renamePasskey('p1', 'x')],
    ['removal', () => api.removePasskey('p1')],
  ])('does not retry %s after a server error', async (_, request) => {
    fetchMock.mockResolvedValue(reply({ message: 'boom' }, 500))

    await expect(request()).rejects.toMatchObject({ status: 500 })

    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

describe('a password manager in the place of the browser', () => {
  const SHORT = 'The operation either timed out or was not allowed.'
  const refusal = (message: string) => new DOMException(message, 'NotAllowedError')
  const methods = {
    create: () => createCredential(creationOptions),
    get: () => getCredential({ challenge: 'AQID' }),
  }
  let extension: ReturnType<typeof fakeExtension>
  let warned: ReturnType<typeof vi.spyOn>
  let focus: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    extension = fakeExtension(browser)
    warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
    focus = vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  })

  afterEach(() => {
    warned.mockRestore()
    focus.mockRestore()
    vi.useRealTimers()
  })

  describe.each(['create', 'get'] as const)('on %s', (method) => {
    const ask = methods[method]

    it('keeps its turn: what it answers is used', async () => {
      extension[method].mockResolvedValue(await browser[method]())
      browser[method].mockClear()

      await expect(ask()).resolves.toMatchObject({ id: '-_8' })

      expect(extension[method]).toHaveBeenCalledTimes(1)
      expect(browser[method]).not.toHaveBeenCalled()
    })

    it.each([
      ['a plain Error', new Error('Something went wrong.')],
      ['a plain Error for a cancel', new Error(SHORT)],
      ['its own refusal', refusal(SHORT)],
      ['a refusal in words of its own', refusal('User dismissed the request')],
      ['an abort nobody asked for', browserError('AbortError')],
      ['finding one in its own vault', browserError('InvalidStateError')],
      ['a TypeError of its own', new TypeError('Cannot read properties of undefined')],
      ['nothing', null],
    ])('gives way to the browser after %s', async (_, outcome) => {
      if (outcome) extension[method].mockRejectedValue(outcome)
      else extension[method].mockResolvedValue(null)

      await expect(ask()).resolves.toMatchObject({ id: '-_8' })

      expect(browser[method]).toHaveBeenCalledTimes(1)
      expect(browser[method].mock.contexts[0]).toBe(navigator.credentials)
      expect(browser[method].mock.calls[0][0]).toBe(extension[method].mock.calls[0][0])
      expect(warned).toHaveBeenCalledTimes(1)
    })

    it.each([
      ['Chromium', refusal(`${SHORT} See: https://www.w3.org/TR/webauthn-2/#sctn-privacy-considerations-client.`)],
      ['Safari', refusal('This request has been cancelled by the user.')],
      ['Firefox', refusal('The request is not allowed by the user agent or the platform in the current context.')],
      ['Chromium, for a passkey already here', new DOMException('The user attempted to register an authenticator that contains one of the credentials already registered with the relying party.', 'InvalidStateError')],
    ])('is not followed by a second prompt when the first was one of its own (%s)', async (_, err) => {
      extension[method].mockRejectedValue(err)

      await expect(ask()).rejects.toBe(err)

      expect(browser[method]).not.toHaveBeenCalled()
    })

    it('reports how the second request failed', async () => {
      const err = browserError('NotAllowedError')
      browser[method].mockRejectedValue(err)
      await expect(ask()).rejects.toBe(err)
      expect(browser[method]).toHaveBeenCalledTimes(1)

      browser[method].mockResolvedValue(null)
      await expect(ask()).rejects.toMatchObject({ name: 'UnknownError' })
    })

    it('waits for the page to have focus again', async () => {
      focus.mockReturnValue(false)
      const result = ask()
      await new Promise((resolve) => setTimeout(resolve))
      expect(browser[method]).not.toHaveBeenCalled()

      window.dispatchEvent(new Event('focus'))

      await expect(result).resolves.toMatchObject({ id: '-_8' })
      expect(browser[method]).toHaveBeenCalledTimes(1)
    })

    it('goes on without focus after ten seconds', async () => {
      vi.useFakeTimers()
      focus.mockReturnValue(false)
      const result = ask()

      await vi.advanceTimersByTimeAsync(9999)
      expect(browser[method]).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1)

      await expect(result).resolves.toMatchObject({ id: '-_8' })
    })

    it('fails as it did where the browser function cannot be told apart', async () => {
      const err = new Error('Something went wrong.')
      vi.stubGlobal('CredentialsContainer', undefined)
      extension[method].mockRejectedValue(err)
      await expect(ask()).rejects.toBe(err)

      extension[method].mockResolvedValue(null)
      await expect(ask()).rejects.toMatchObject({ name: 'UnknownError', message: 'No passkey was returned' })
      expect(browser[method]).not.toHaveBeenCalled()
    })
  })

  it('hands autofill to the browser with the same signal, without waiting for focus', async () => {
    focus.mockReturnValue(false)
    extension.get.mockResolvedValue(null)
    const { signal } = new AbortController()

    await getCredential({ challenge: 'AQID' }, { mediation: 'conditional', signal })

    expect(browser.get).toHaveBeenCalledTimes(1)
    expect(browser.get.mock.calls[0][0]).toMatchObject({ mediation: 'conditional', signal })
  })

  it.each([false, true])('asks nothing more once abandoned (while waiting for focus: %s)', async (whileWaiting) => {
    focus.mockReturnValue(false)
    const request = new AbortController()
    if (!whileWaiting) request.abort()
    const result = getCredential({ challenge: 'AQID' }, { signal: request.signal })
    const refused = expect(result).rejects.toMatchObject({ name: 'AbortError' })
    if (whileWaiting) {
      await new Promise((resolve) => setTimeout(resolve))
      request.abort()
      window.dispatchEvent(new Event('focus'))
    }

    await refused
    expect(browser.get).not.toHaveBeenCalled()
  })
})

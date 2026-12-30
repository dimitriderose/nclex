/**
 * Passkeys (WebAuthn) in the browser. The conversions are written out here, as older Safari
 * lacks PublicKeyCredential.parseCreationOptionsFromJSON and toJSON.
 */

import { api, UNKNOWN_PASSKEY } from './api'
import type { Passkey, PasskeyCeremony, PasskeyCreationOptions, PasskeyCredentialJson, PasskeyRequestOptions } from '../types'

// Not "nclex:", which a content reset clears. Neither says who the student is.
const USED_KEY = 'passkeys:used_here'
const DISMISSED_KEY = 'passkeys:prompt_dismissed'

export const PASSKEY_INTRO = 'Sign in with your face, fingerprint or device PIN instead of your password.'
export const PASSKEY_NOT_CREATED = 'No passkey was created. Try again, or create one later in Settings.'
export const PASSKEY_ALREADY_HERE = 'This device already has a passkey for your account.'
const CREATE_FAILED = "Couldn't create a passkey. Please try again or use your password."
export const PASSKEY_WRONG_ADDRESS = "Passkeys don't work at this address. Open the app at its usual address and try again."
export const PASSKEY_BLOCKED_BY_EXTENSION =
  'A password manager extension, such as Bitwarden, stopped the passkey. Turn the extension off or restart your browser, reload this page, then try again.'
// How long sign-in waits to hear whether this device can hold a passkey.
const DEVICE_CHECK_MS = 1000
// Short: Safari opens its passkey sheet only shortly after the tap, which waits for the name.
const NAMES_WAIT_MS = 1000
// How long the browser's prompt waits for focus to come back from an extension's window.
const FOCUS_WAIT_MS = 10_000
// How Chromium, Safari and Firefox word a prompt of their own that was closed, or a passkey
// already on the device. Extensions use the same error names but words of their own.
const BROWSER_ANSWERED =
  /w3\.org\/TR\/webauthn|page does not have focus|cancelled by the user|not allowed by the user agent|already registered|matches an entry of the excludeCredentials/i

/** The promise's answer, or `late` if none has come after `ms`. */
export function answerWithin<T>(ms: number, promise: Promise<T>, late: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const tooLate = new Promise<T>((resolve) => { timer = setTimeout(resolve, ms, late) })
  return Promise.race([promise, tooLate]).finally(() => clearTimeout(timer))
}

export function isPasskeySupported(): boolean {
  return typeof window.PublicKeyCredential === 'function' && !!navigator.credentials
}

function readFlag(key: string): boolean {
  try {
    return localStorage.getItem(key) !== null
  } catch {
    return false
  }
}

function setFlag(key: string): void {
  try {
    localStorage.setItem(key, '1')
  } catch (e) {
    console.warn('Could not save the passkey setting:', e)
  }
}

/** Whether this browser has created or used a passkey here. */
export const hasUsedPasskey = () => readFlag(USED_KEY)

/** After the last passkey is deleted, so that one can be offered again. */
export function forgetPasskeyUse(): void {
  try {
    localStorage.removeItem(USED_KEY)
  } catch (e) {
    console.warn('Could not save the passkey setting:', e)
  }
}

export const dismissPasskeyPrompt = () => setFlag(DISMISSED_KEY)

export const shouldOfferPasskey = () => isPasskeySupported() && !hasUsedPasskey() && !readFlag(DISMISSED_KEY)

/** Whether to offer a passkey: only where this device itself can hold one. */
export async function canOfferPasskey(): Promise<boolean> {
  if (!shouldOfferPasskey()) return false
  try {
    const check = window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()
    return await answerWithin(DEVICE_CHECK_MS, check, false)
  } catch {
    return false
  }
}

/** Tells the device to stop offering a passkey the server no longer has, where the browser can. */
export function forgetPasskeyOnDevice(credentialId: string, rpId: string = window.location.hostname): void {
  try {
    const browser = window.PublicKeyCredential as unknown as {
      signalUnknownCredential?: (passkey: { rpId: string; credentialId: string }) => Promise<void>
    } | undefined
    // Best effort, so nothing waits for it.
    browser?.signalUnknownCredential?.({ rpId, credentialId }).catch(() => {})
  } catch (e) {
    console.warn('Could not tell the device about a deleted passkey:', e)
  }
}

/** What this device's passkey is called; the student can rename it. */
export function deviceLabel(userAgent = navigator.userAgent, touchPoints = navigator.maxTouchPoints): string {
  if (/iPhone/.test(userAgent)) return 'iPhone'
  // iPadOS calls itself a Mac, but Macs have no touch screen.
  if (/iPad/.test(userAgent) || (/Macintosh/.test(userAgent) && touchPoints > 1)) return 'iPad'
  if (/Android/.test(userAgent)) return /Mobile/.test(userAgent) ? 'Android phone' : 'Android tablet'
  if (/Macintosh/.test(userAgent)) return 'Mac'
  if (/Windows/.test(userAgent)) return 'Windows PC'
  if (/CrOS/.test(userAgent)) return 'Chromebook'
  if (/Linux/.test(userAgent)) return 'Linux PC'
  return 'Passkey'
}

/** The device's name, numbered if the account already has a passkey called that. */
export function unusedLabel(taken: Pick<Passkey, 'label'>[], base = deviceLabel()): string {
  const names = new Set(taken.map((passkey) => passkey.label.toLowerCase()))
  let label = base
  for (let n = 2; names.has(label.toLowerCase()); n++) label = `${base} ${n}`
  return label
}

/** Never rejects, nor waits long: a repeated name is better than no passkey. */
export async function newPasskeyLabel(): Promise<string> {
  try {
    return await answerWithin(NAMES_WAIT_MS, api.listPasskeys().then((taken) => unusedLabel(taken)), deviceLabel())
  } catch {
    return deviceLabel()
  }
}

export function toBase64url(buffer: ArrayBuffer): string {
  let binary = ''
  for (const byte of new Uint8Array(buffer)) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function fromBase64url(value: string): ArrayBuffer {
  // atob needs no padding.
  const binary = atob(value.replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(binary, (char) => char.charCodeAt(0)).buffer
}

const withBinaryId = <T extends { id: string }>(descriptor: T) => ({ ...descriptor, id: fromBase64url(descriptor.id) })

function credentialJson(credential: PublicKeyCredential, response: Record<string, string | null>): PasskeyCredentialJson {
  const id = toBase64url(credential.rawId)
  return { id, rawId: id, type: credential.type, response, clientExtensionResults: {} }
}

/** The browser refuses a passkey prompt to a page without focus. */
function pageFocused(): Promise<void> {
  if (document.hasFocus()) return Promise.resolve()
  let onFocus = () => {}
  const focused = new Promise<void>((resolve) => {
    onFocus = () => resolve()
    window.addEventListener('focus', onFocus)
  })
  return answerWithin(FOCUS_WAIT_MS, focused, undefined).finally(() => window.removeEventListener('focus', onFocus))
}

type AskForCredential = (options: CredentialCreationOptions | CredentialRequestOptions) => Promise<Credential | null>

/**
 * Asks whatever stands at navigator.credentials, so a password manager keeps its turn. If one is
 * there and is cancelled or fails, the browser's own function is asked next, so that students
 * can keep a passkey in the extension or on this device.
 */
async function askForCredential(
  method: 'create' | 'get',
  options: Pick<CredentialRequestOptions, 'mediation' | 'signal'> & { publicKey: object }
): Promise<PublicKeyCredential> {
  const current = navigator.credentials[method] as AskForCredential
  // An extension puts its functions on the object itself; the browser's stay on the prototype.
  const browserOwn = window.CredentialsContainer?.prototype[method] as AskForCredential | undefined
  const stopIfAborted = () => {
    if (options.signal?.aborted) throw new DOMException('Passkey request abandoned', 'AbortError')
  }
  stopIfAborted()
  let failure: unknown
  try {
    const credential = await current.call(navigator.credentials, options as CredentialRequestOptions)
    if (credential) return credential as PublicKeyCredential
    failure = new DOMException('No passkey was returned', 'UnknownError')
  } catch (err) {
    // Extensions may open the browser's prompt themselves, and it is not opened twice.
    if (BROWSER_ANSWERED.test((err as Error | null)?.message ?? '')) throw err
    failure = err
  }
  if (!browserOwn || current === browserOwn) throw failure

  stopIfAborted()
  console.warn('An extension did not finish the passkey, so the browser is asked:', errorName(failure), (failure as Error | null)?.message)
  // Autofill shows no prompt, so it needs no focus.
  if (options.mediation !== 'conditional') {
    await pageFocused()
    stopIfAborted()
  }
  const credential = await browserOwn.call(navigator.credentials, options as CredentialRequestOptions)
  if (!credential) throw new DOMException('No passkey was returned', 'UnknownError')
  return credential as PublicKeyCredential
}

export async function createCredential(options: PasskeyCreationOptions, signal?: AbortSignal): Promise<PasskeyCredentialJson> {
  const credential = await askForCredential('create', {
    signal,
    publicKey: {
      ...options,
      challenge: fromBase64url(options.challenge),
      user: withBinaryId(options.user),
      excludeCredentials: options.excludeCredentials?.map(withBinaryId),
    },
  })
  const response = credential.response as AuthenticatorAttestationResponse
  return credentialJson(credential, {
    clientDataJSON: toBase64url(response.clientDataJSON),
    attestationObject: toBase64url(response.attestationObject),
  })
}

export async function getCredential(
  options: PasskeyRequestOptions,
  request?: Pick<CredentialRequestOptions, 'mediation' | 'signal'>
): Promise<PasskeyCredentialJson> {
  const credential = await askForCredential('get', {
    ...request,
    publicKey: {
      ...options,
      challenge: fromBase64url(options.challenge),
      allowCredentials: options.allowCredentials?.map(withBinaryId),
    },
  })
  const response = credential.response as AuthenticatorAssertionResponse
  return credentialJson(credential, {
    clientDataJSON: toBase64url(response.clientDataJSON),
    authenticatorData: toBase64url(response.authenticatorData),
    signature: toBase64url(response.signature),
    userHandle: response.userHandle ? toBase64url(response.userHandle) : null,
  })
}

const errorName = (err: unknown) => (err as { name?: string } | null)?.name

/** The student closed the browser's passkey sheet, or let it time out. */
export function isPasskeyCancelled(err: unknown): boolean {
  return errorName(err) === 'NotAllowedError' || errorName(err) === 'AbortError'
}

/** The browser's name for what went wrong; nothing for a dropped connection or our own bug. */
export function passkeyErrorName(err: unknown): string | undefined {
  const name = errorName(err)
  // A SyntaxError of JavaScript's own is a reply from the server that could not be read.
  if (!name || name === 'Error' || name === 'TypeError' || err instanceof SyntaxError) return undefined
  return name
}

/**
 * Password managers put themselves in place of the browser's passkey functions. The browser fails
 * with a DOMException or a TypeError, so a plain Error is an extension's own: Bitwarden's says
 * "Something went wrong." when its background process does not answer.
 */
export const isExtensionFailure = (err: unknown) => err instanceof Error && errorName(err) === 'Error'

/** So that support can see why. Never the credential or the options. */
export function logPasskeyError(what: string, err: unknown): void {
  console.error(`${what}:`, errorName(err), (err as Error | null)?.message)
}

/** What to tell a student whose passkey was not created; nothing if they cancelled. */
export function createPasskeyProblem(err: unknown): string {
  if (isPasskeyCancelled(err)) return ''
  if (errorName(err) === 'InvalidStateError') return PASSKEY_ALREADY_HERE
  // The server's own words, such as a wrong password.
  if (errorName(err) === 'ApiError') return (err as Error).message
  logPasskeyError('Passkey creation failed', err)
  if (isExtensionFailure(err)) return PASSKEY_BLOCKED_BY_EXTENSION
  const name = passkeyErrorName(err)
  if (!name) return `${CREATE_FAILED}${errorName(err) ? ` (${errorName(err)}: ${(err as Error).message.slice(0, 120)})` : ''}`
  if (name === 'SecurityError') return PASSKEY_WRONG_ADDRESS
  return `Your browser or password manager couldn't create a passkey (${name}). Check that this device has a PIN or screen lock, then try again.`
}

/**
 * With `thisDeviceOnly`, the browser goes straight to this device, not to a phone or security key.
 * `signal` closes the prompt, for a student who has moved on. A passkey already made is still saved.
 */
export async function createPasskey(
  password: string,
  label: string,
  { thisDeviceOnly = false, signal }: { thisDeviceOnly?: boolean; signal?: AbortSignal } = {}
): Promise<Passkey> {
  const { ceremonyId, publicKey } = await api.passkeyRegistrationOptions(password, label)
  const options: PasskeyCreationOptions = thisDeviceOnly
    ? { ...publicKey, authenticatorSelection: { ...publicKey.authenticatorSelection, authenticatorAttachment: 'platform' } }
    : publicKey
  let credential: PasskeyCredentialJson
  try {
    credential = await createCredential(options, signal)
  } catch (err) {
    // The device holds one already, so there is no need to offer it again.
    if (errorName(err) === 'InvalidStateError') setFlag(USED_KEY)
    throw err
  }
  const passkey = await api.registerPasskey(ceremonyId, credential, label)
  setFlag(USED_KEY)
  return passkey
}

/** Sends what the device signed. */
export async function finishPasskeySignIn(
  { ceremonyId, publicKey }: PasskeyCeremony<PasskeyRequestOptions>,
  credential: PasskeyCredentialJson
): Promise<void> {
  try {
    await api.passkeyLogin(ceremonyId, credential)
  } catch (err) {
    // Only for this code: any other refusal may be of a passkey that still works.
    if ((err as { code?: string }).code === UNKNOWN_PASSKEY) forgetPasskeyOnDevice(credential.id, publicKey.rpId)
    throw err
  }
  setFlag(USED_KEY)
}

/** Once `signal` is aborted, as when the student has left the page, nothing more is asked or sent. */
export async function signInWithPasskey(signal?: AbortSignal): Promise<void> {
  const ceremony = await api.passkeyLoginOptions()
  const credential = await getCredential(ceremony.publicKey, { signal })
  if (signal?.aborted) throw new DOMException('Passkey sign-in abandoned', 'AbortError')
  await finishPasskeySignIn(ceremony, credential)
}

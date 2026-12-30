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
export const PASSKEY_ALREADY_THERE = 'That device or password manager already has a passkey for your account.'
const CREATE_FAILED = "Couldn't create a passkey. Please try again or use your password."
export const PASSKEY_WRONG_ADDRESS = "Passkeys don't work at this address. Open the app at its usual address and try again."
export const PASSKEY_BLOCKED_BY_EXTENSION =
  'A password manager extension, such as Bitwarden, stopped the passkey. Turn the extension off or restart your browser, reload this page, then try again.'
// How long sign-in waits to hear whether this device can hold a passkey.
const DEVICE_CHECK_MS = 1000
// How long saving a new passkey waits to hear which names are taken.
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

type TakenNames = Pick<Passkey, 'label'>[]

/** The account's passkeys, for their names. Never rejects: a repeated name is better than no passkey. */
export const takenNames = (): Promise<TakenNames> => api.listPasskeys().catch(() => [])

// Password managers, by the AAGUID they put in a new passkey. From the community list at
// github.com/passkeydeveloper/passkey-authenticator-aaguids.
const PASSWORD_MANAGERS: Record<string, string> = {
  'd548826e-79b4-db40-a3d8-11116f7e8349': 'Bitwarden',
  'bada5566-a7aa-401f-bd96-45619a55120d': '1Password',
  '531126d6-e717-415c-9320-3d9aa6981239': 'Dashlane',
  'b78a0a55-6ef8-d246-a042-ba0f6d55050c': 'LastPass',
  'b84e4048-15dc-4dd0-8640-f4f60813c8af': 'NordPass',
  '0ea242b4-43c4-4a1b-8b17-dd6d0b6baec6': 'Keeper',
  '50726f74-6f6e-5061-7373-50726f746f6e': 'Proton Pass',
  'f3809540-7f14-49c1-a8b3-8f813b225541': 'Enpass',
  'fdb141b2-5d84-443e-8a35-4698c205a502': 'KeePassXC',
  'd3452668-01fd-4c12-926c-83a4204853aa': 'Microsoft Password Manager',
}
// Built into phones, so these name the phone when the passkey was saved on another device.
const PHONES: Record<string, string> = {
  'fbfc3007-154e-4ecc-8c0b-6e020557d7bd': 'iPhone or iPad',
  'dd4ec289-e01d-41c9-bb89-70fa845d4bf2': 'iPhone or iPad',
  'ea9b8d66-4d01-1d21-3ce4-b6b48cb575d4': 'Android phone',
  '53414d53-554e-4700-0000-000000000000': 'Samsung phone',
}

/** What the browser says about where a passkey is. Older browsers and extensions may say little. */
export interface PasskeyOrigin {
  attachment?: string | null
  byExtension?: boolean
  transports?: string[]
  aaguid?: string
}

/** The name for a new passkey, saying where it lives. `device` is this one. */
export function passkeyName({ attachment, transports, aaguid = '' }: PasskeyOrigin, device = deviceLabel()): string {
  if (PASSWORD_MANAGERS[aaguid]) return PASSWORD_MANAGERS[aaguid]
  if (attachment !== 'cross-platform') return device
  return PHONES[aaguid] ?? (transports?.includes('hybrid') ? 'Phone' : 'Security key')
}

// A name is not worth losing a passkey over, so what cannot be read is left out.
function attempt<T>(read: () => T): T | undefined {
  try {
    return read()
  } catch {
    return undefined
  }
}

/** The AAGUID follows the 37 bytes of site hash, flags and counter in the authenticator data. */
function aaguidOf(data: ArrayBuffer): string | undefined {
  const bytes = new Uint8Array(data).subarray(37, 53)
  if (bytes.length < 16) return undefined
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-')
}

const attachmentOf = (credential: PublicKeyCredential) => attempt(() => credential.authenticatorAttachment)

function originOf(credential: PublicKeyCredential): PasskeyOrigin {
  const response = credential.response as Partial<AuthenticatorAttestationResponse>
  return {
    attachment: attachmentOf(credential),
    transports: attempt(() => response.getTransports?.()),
    aaguid: attempt(() => aaguidOf(response.getAuthenticatorData!())),
  }
}

/**
 * Not on a phone or security key used from here. Browsers that do not say are taken to mean here,
 * and so is a password manager in this browser, whatever it says of itself.
 */
const isOnThisDevice = ({ attachment, byExtension }: PasskeyOrigin) => byExtension || attachment !== 'cross-platform'

/** The server's copy of what the browser answered, and where the passkey is, which stays here. */
export interface PasskeyAnswer {
  json: PasskeyCredentialJson
  origin: PasskeyOrigin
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
 * can keep a passkey in the extension or on this device. With `skipExtension`, only the
 * browser's own is asked, where it can be found.
 */
async function askForCredential(
  method: 'create' | 'get',
  options: Pick<CredentialRequestOptions, 'mediation' | 'signal'> & { publicKey: object },
  skipExtension = false
): Promise<{ credential: PublicKeyCredential; byExtension: boolean }> {
  // An extension puts its functions on the object itself; the browser's stay on the prototype.
  const browserOwn = window.CredentialsContainer?.prototype[method] as AskForCredential | undefined
  const current = (skipExtension && browserOwn) || (navigator.credentials[method] as AskForCredential)
  const stopIfAborted = () => {
    if (options.signal?.aborted) throw new DOMException('Passkey request abandoned', 'AbortError')
  }
  stopIfAborted()
  let failure: unknown
  try {
    const credential = await current.call(navigator.credentials, options as CredentialRequestOptions)
    if (credential) return { credential: credential as PublicKeyCredential, byExtension: !!browserOwn && current !== browserOwn }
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
  return { credential: credential as PublicKeyCredential, byExtension: false }
}

export async function createCredential(
  options: PasskeyCreationOptions,
  { signal, skipExtension }: { signal?: AbortSignal; skipExtension?: boolean } = {}
): Promise<PasskeyAnswer> {
  const { credential, byExtension } = await askForCredential('create', {
    signal,
    publicKey: {
      ...options,
      challenge: fromBase64url(options.challenge),
      user: withBinaryId(options.user),
      excludeCredentials: options.excludeCredentials?.map(withBinaryId),
    },
  }, skipExtension)
  const response = credential.response as AuthenticatorAttestationResponse
  const json = credentialJson(credential, {
    clientDataJSON: toBase64url(response.clientDataJSON),
    attestationObject: toBase64url(response.attestationObject),
  })
  return { json, origin: { ...originOf(credential), byExtension } }
}

export async function getCredential(
  options: PasskeyRequestOptions,
  request?: Pick<CredentialRequestOptions, 'mediation' | 'signal'>
): Promise<PasskeyAnswer> {
  const { credential, byExtension } = await askForCredential('get', {
    ...request,
    publicKey: {
      ...options,
      challenge: fromBase64url(options.challenge),
      allowCredentials: options.allowCredentials?.map(withBinaryId),
    },
  })
  const response = credential.response as AuthenticatorAssertionResponse
  const json = credentialJson(credential, {
    clientDataJSON: toBase64url(response.clientDataJSON),
    authenticatorData: toBase64url(response.authenticatorData),
    signature: toBase64url(response.signature),
    userHandle: response.userHandle ? toBase64url(response.userHandle) : null,
  })
  return { json, origin: { attachment: attachmentOf(credential), byExtension } }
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
  if (errorName(err) === 'InvalidStateError') return PASSKEY_ALREADY_THERE
  // The server's own words, such as a wrong password.
  if (errorName(err) === 'ApiError') return (err as Error).message
  logPasskeyError('Passkey creation failed', err)
  if (isExtensionFailure(err)) return PASSKEY_BLOCKED_BY_EXTENSION
  const name = passkeyErrorName(err)
  if (!name) return `${CREATE_FAILED}${errorName(err) ? ` (${errorName(err)}: ${(err as Error).message.slice(0, 120)})` : ''}`
  if (name === 'SecurityError') return PASSKEY_WRONG_ADDRESS
  return `Your browser or password manager couldn't create a passkey (${name}). Check that the device has a PIN or screen lock, then try again.`
}

/** Where a new passkey is to be saved, as asked of the browser. */
function savedAt(options: PasskeyCreationOptions, thisDeviceOnly: boolean, onPhone: boolean): PasskeyCreationOptions {
  if (!thisDeviceOnly && !onPhone) return options
  const authenticatorAttachment = onPhone ? 'cross-platform' : 'platform'
  return {
    ...options,
    authenticatorSelection: { ...options.authenticatorSelection, authenticatorAttachment },
    // Has the browser go straight to its QR code.
    ...(onPhone && { hints: ['hybrid'] }),
  }
}

/**
 * With `thisDeviceOnly`, the browser goes straight to this device, not to a phone or security key.
 * With `onPhone`, it saves to a phone or tablet instead. The passkey is named once it is made,
 * apart from the `taken` names. `signal` closes the prompt, for a student who has moved on.
 * A passkey already made is still saved.
 */
export async function createPasskey(
  password: string,
  taken: TakenNames | Promise<TakenNames>,
  { thisDeviceOnly = false, onPhone = false, signal }: { thisDeviceOnly?: boolean; onPhone?: boolean; signal?: AbortSignal } = {}
): Promise<Passkey> {
  // The server wants a name with the request too; the one saved is chosen below.
  const { ceremonyId, publicKey } = await api.passkeyRegistrationOptions(password, deviceLabel())
  let answer: PasskeyAnswer
  try {
    // A password manager would keep a passkey meant for a phone.
    answer = await createCredential(savedAt(publicKey, thisDeviceOnly, onPhone), { signal, skipExtension: onPhone })
  } catch (err) {
    // This device holds one already, so there is no need to offer it again.
    if (thisDeviceOnly && errorName(err) === 'InvalidStateError') setFlag(USED_KEY)
    throw err
  }
  const name = passkeyName(answer.origin)
  // Never rejects, nor waits long: a repeated name is better than a lost passkey.
  const numbered = Promise.resolve(taken).then((names) => unusedLabel(names, name))
  const label = await answerWithin(NAMES_WAIT_MS, numbered, name).catch(() => name)
  const passkey = await api.registerPasskey(ceremonyId, answer.json, label)
  if (isOnThisDevice(answer.origin)) setFlag(USED_KEY)
  return passkey
}

/** Sends what the device signed. */
export async function finishPasskeySignIn(
  { ceremonyId, publicKey }: PasskeyCeremony<PasskeyRequestOptions>,
  { json, origin }: PasskeyAnswer
): Promise<void> {
  try {
    await api.passkeyLogin(ceremonyId, json)
  } catch (err) {
    // Only for this code: any other refusal may be of a passkey that still works.
    if ((err as { code?: string }).code === UNKNOWN_PASSKEY) forgetPasskeyOnDevice(json.id, publicKey.rpId)
    throw err
  }
  // Signed in through a phone, this device can still be offered a passkey of its own.
  if (isOnThisDevice(origin)) setFlag(USED_KEY)
}

/** Once `signal` is aborted, as when the student has left the page, nothing more is asked or sent. */
export async function signInWithPasskey(signal?: AbortSignal): Promise<void> {
  const ceremony = await api.passkeyLoginOptions()
  const answer = await getCredential(ceremony.publicKey, { signal })
  if (signal?.aborted) throw new DOMException('Passkey sign-in abandoned', 'AbortError')
  await finishPasskeySignIn(ceremony, answer)
}

/**
 * Passkeys (WebAuthn) in the browser. The conversions are written out here, as older Safari
 * lacks PublicKeyCredential.parseCreationOptionsFromJSON and toJSON.
 */

import { api } from './api'
import type { Passkey, PasskeyCreationOptions, PasskeyCredentialJson, PasskeyRequestOptions } from '../types'

// Not "nclex:", which a content reset clears. Neither says who the student is.
const USED_KEY = 'passkeys:used_here'
const DISMISSED_KEY = 'passkeys:prompt_dismissed'

const ALREADY_ADDED = 'This device already has a passkey for your account.'
const ADD_FAILED = "Couldn't add passkey. Please try again or use your password."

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

/** Whether this browser has added or used a passkey here. */
export const hasUsedPasskey = () => readFlag(USED_KEY)

export const dismissPasskeyPrompt = () => setFlag(DISMISSED_KEY)

export const shouldOfferPasskey = () => isPasskeySupported() && !hasUsedPasskey() && !readFlag(DISMISSED_KEY)

/** A first guess at what to call this device's passkey; the student can change it. */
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

export async function createCredential(options: PasskeyCreationOptions): Promise<PasskeyCredentialJson> {
  const credential = (await navigator.credentials.create({
    publicKey: {
      ...options,
      challenge: fromBase64url(options.challenge),
      user: withBinaryId(options.user),
      excludeCredentials: options.excludeCredentials?.map(withBinaryId),
    },
  })) as PublicKeyCredential
  const response = credential.response as AuthenticatorAttestationResponse
  return credentialJson(credential, {
    clientDataJSON: toBase64url(response.clientDataJSON),
    attestationObject: toBase64url(response.attestationObject),
  })
}

export async function getCredential(options: PasskeyRequestOptions): Promise<PasskeyCredentialJson> {
  const credential = (await navigator.credentials.get({
    publicKey: {
      ...options,
      challenge: fromBase64url(options.challenge),
      allowCredentials: options.allowCredentials?.map(withBinaryId),
    },
  })) as PublicKeyCredential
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

/** What to tell a student whose passkey was not added; nothing if they cancelled. */
export function addPasskeyProblem(err: unknown): string {
  if (isPasskeyCancelled(err)) return ''
  if (errorName(err) === 'InvalidStateError') return ALREADY_ADDED
  // The server's own words, such as a wrong password.
  return errorName(err) === 'ApiError' ? (err as Error).message : ADD_FAILED
}

export async function addPasskey(password: string, label: string): Promise<Passkey> {
  const { ceremonyId, publicKey } = await api.passkeyRegistrationOptions(password, label)
  let credential: PasskeyCredentialJson
  try {
    credential = await createCredential(publicKey)
  } catch (err) {
    // The device holds one already, so there is no need to offer it again.
    if (errorName(err) === 'InvalidStateError') setFlag(USED_KEY)
    throw err
  }
  const passkey = await api.registerPasskey(ceremonyId, credential, label)
  setFlag(USED_KEY)
  return passkey
}

export async function signInWithPasskey(): Promise<void> {
  const { ceremonyId, publicKey } = await api.passkeyLoginOptions()
  await api.passkeyLogin(ceremonyId, await getCredential(publicKey))
  setFlag(USED_KEY)
}

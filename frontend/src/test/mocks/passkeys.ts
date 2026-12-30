import { vi } from 'vitest'

const bytes = (...values: number[]) => new Uint8Array(values).buffer

/** What the browser hands back from navigator.credentials.create and .get. */
export const attestation = {
  type: 'public-key',
  rawId: bytes(251, 255),
  response: { clientDataJSON: bytes(1), attestationObject: bytes(2) },
}

/** A new passkey that says where it was saved, as far as the browser tells. */
export function attestationFrom({ attachment, transports, aaguid }: { attachment?: string; transports?: string[]; aaguid?: string }) {
  const data = new Uint8Array(aaguid ? 55 : 37)
  aaguid?.replace(/-/g, '').match(/../g)!.forEach((pair, i) => { data[37 + i] = parseInt(pair, 16) })
  return {
    ...attestation,
    authenticatorAttachment: attachment,
    response: { ...attestation.response, getTransports: () => transports ?? [], getAuthenticatorData: () => data.buffer },
  }
}

export const assertion = {
  type: 'public-key',
  rawId: bytes(251, 255),
  response: { clientDataJSON: bytes(1), authenticatorData: bytes(2), signature: bytes(3), userHandle: bytes(4) },
}

export const creationOptions = {
  challenge: 'AQID',
  rp: { id: 'localhost', name: 'NCLEX Trainer' },
  user: { id: 'BAUG', name: 'a@b.com', displayName: 'a@b.com' },
  pubKeyCredParams: [{ type: 'public-key' as const, alg: -7 }],
}

interface FakePublicKeyCredential {
  (): void
  isUserVerifyingPlatformAuthenticatorAvailable?: ReturnType<typeof vi.fn>
  isConditionalMediationAvailable?: ReturnType<typeof vi.fn>
  signalUnknownCredential?: ReturnType<typeof vi.fn>
}

/** Gives the browser passkey support; call the returned function to take it away. */
export function fakePasskeySupport() {
  const create = vi.fn().mockResolvedValue(attestation)
  const get = vi.fn().mockResolvedValue(assertion)
  Object.defineProperty(navigator, 'credentials', { value: { create, get }, configurable: true })
  // Autofill and the deletion signal are left out, as in an older browser; a test adds them.
  const publicKeyCredential: FakePublicKeyCredential = Object.assign(function PublicKeyCredential() {}, {
    isUserVerifyingPlatformAuthenticatorAvailable: vi.fn().mockResolvedValue(true),
  })
  vi.stubGlobal('PublicKeyCredential', publicKeyCredential)
  return {
    create,
    get,
    publicKeyCredential,
    remove() {
      Reflect.deleteProperty(navigator, 'credentials')
      vi.unstubAllGlobals()
    },
  }
}

/**
 * A password manager in the browser's place, as Bitwarden does it: its functions go on
 * navigator.credentials, and the browser's own (those of `browser`) stay on the prototype.
 * `browser.remove()` takes it away too.
 */
export function fakeExtension(browser: ReturnType<typeof fakePasskeySupport>) {
  function CredentialsContainer() {}
  Object.assign(CredentialsContainer.prototype, { create: browser.create, get: browser.get })
  vi.stubGlobal('CredentialsContainer', CredentialsContainer)
  const create = vi.fn().mockRejectedValue(new Error('Something went wrong.'))
  const get = vi.fn().mockRejectedValue(new Error('Something went wrong.'))
  Object.assign(navigator.credentials, { create, get })
  return { create, get }
}

export const browserError = (name: string) => Object.assign(new Error(name), { name })

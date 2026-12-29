import { vi } from 'vitest'

const bytes = (...values: number[]) => new Uint8Array(values).buffer

/** What the browser hands back from navigator.credentials.create and .get. */
export const attestation = {
  type: 'public-key',
  rawId: bytes(251, 255),
  response: { clientDataJSON: bytes(1), attestationObject: bytes(2) },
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

/** Gives the browser passkey support; call the returned function to take it away. */
export function fakePasskeySupport() {
  const create = vi.fn().mockResolvedValue(attestation)
  const get = vi.fn().mockResolvedValue(assertion)
  Object.defineProperty(navigator, 'credentials', { value: { create, get }, configurable: true })
  vi.stubGlobal('PublicKeyCredential', function PublicKeyCredential() {})
  return {
    create,
    get,
    remove() {
      Reflect.deleteProperty(navigator, 'credentials')
      vi.unstubAllGlobals()
    },
  }
}

export const browserError = (name: string) => Object.assign(new Error(name), { name })

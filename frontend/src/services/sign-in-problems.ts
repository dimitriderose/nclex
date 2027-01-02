/** What the sign-in screens say when something goes wrong. */

import { ApiError, UNKNOWN_PASSKEY } from './api'
import {
  isExtensionFailure, logPasskeyError, passkeyErrorName, PASSKEY_BLOCKED_BY_EXTENSION, PASSKEY_WRONG_ADDRESS,
} from './passkeys'
import { hasNoAnswer, SERVER_UNREACHABLE } from './unreachable'

export const PASSKEY_OFFLINE = 'Passkey login requires internet. Please connect to sign in.'
const PASSKEY_FAILED = 'Could not sign in with that passkey.'

export function messageOf(err: unknown): string {
  if (hasNoAnswer(err)) return SERVER_UNREACHABLE
  return err instanceof Error ? err.message : 'An error occurred'
}

export function passkeyProblem(err: unknown): string {
  // A browser error or a lost connection; the server's answers are ApiErrors.
  if (!(err instanceof ApiError)) logPasskeyError('Passkey sign-in failed', err)
  if (!navigator.onLine) return PASSKEY_OFFLINE
  if (!(err instanceof ApiError)) {
    if (isExtensionFailure(err)) return PASSKEY_BLOCKED_BY_EXTENSION
    const name = passkeyErrorName(err)
    if (name === 'SecurityError') return PASSKEY_WRONG_ADDRESS
    const failed = name ? `Could not sign in with that passkey (${name}).` : PASSKEY_FAILED
    return `${failed} Please try again or use your password.`
  }
  if (err.status === 401) return err.code === UNKNOWN_PASSKEY ? err.message : PASSKEY_FAILED
  // The "Cancel deletion" button needs a typed email and password, so it is not offered here.
  if (err.code === 'AccountPendingDeletionException') {
    return `${err.message} To cancel the deletion, sign in with your email and password.`
  }
  return err.message
}

export const SERVER_UNREACHABLE = "Can't reach the server right now. Please wait a moment and try again."

/** What to say when a gateway answers in the server's place, with nothing readable. */
export const gatewayMessage = (status: number) =>
  status === 502 || status === 503 || status === 504 ? SERVER_UNREACHABLE : undefined

export function isUnreachable(err: unknown): boolean {
  const { name, status = 0 } = (err ?? {}) as { name?: string; status?: number }
  // Not JSON: a Wi-Fi sign-in page answered instead of the server.
  return err instanceof TypeError || err instanceof SyntaxError || name === 'AbortError' || status >= 500
}

/** Unreachable, with no message of the server's own to show. */
export function hasNoAnswer(err: unknown): boolean {
  return isUnreachable(err) && !(err as { fromServer?: boolean }).fromServer
}

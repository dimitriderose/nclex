export function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback
}

// Checked here instead of with maxLength, which silently cuts off a pasted password.
export function newPasswordProblem(password: string, confirmation: string): string {
  if (password.length < 8) return 'Password must be at least 8 characters.'
  if (password.length > 72) return 'Password must be 72 characters or fewer.'
  if (password !== confirmation) return 'The new passwords do not match.'
  return ''
}

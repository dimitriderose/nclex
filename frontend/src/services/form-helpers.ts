export function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback
}

// Checked here instead of with maxLength, which silently cuts off a pasted password.
export function newPasswordProblem(password: string, confirmation: string): string {
  if (password.length < 8) return 'Password must be at least 8 characters.'
  if (password.length > 72) return 'Password must be 72 characters or fewer.'
  // The server's limit is in bytes: bcrypt ignores everything past the 72nd.
  if (new TextEncoder().encode(password).length > 72) {
    return 'Password is too long. Use fewer accented or special characters.'
  }
  if (password !== confirmation) return 'The new passwords do not match.'
  return ''
}

/** What a student without a display name is called. */
export function emailPrefix(email: string): string {
  return email.split('@')[0]
}

/** The question type Practice opens with. From a link it is always multiple choice. */
export function initialPracticeType(questionMode: string | undefined, fromLink: boolean): 'mc' | 'mixed' {
  return !fromLink && questionMode === 'MIXED' ? 'mixed' : 'mc'
}

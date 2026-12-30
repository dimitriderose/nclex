/** What went wrong on a signed-out screen, above the fields. */
export function AuthError({ message }: { message: string }) {
  return (
    <p className="auth-error" role="alert">
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true">
        <path d="M6 6l12 12M18 6L6 18" />
      </svg>
      {message}
    </p>
  )
}
